import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { parseGs1DataMatrix } from '../domain/statutory.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';

const router = Router();

/**
 * High-velocity (<150ms) barcode, GS1 DataMatrix, brand, generic, and salt search.
 * Returns FEFO-ordered active batches + count of bioequivalent substitutes.
 */
router.get('/search', requireAuth, requirePermission('catalog:read'), (req, res) => {
  const started = performance.now();
  const q = String(req.query.q ?? '').trim();
  const barcode = String(req.query.barcode ?? '').trim();
  const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 20)));

  const db = getDb();
  const orgId = req.auth!.organizationId;
  const storeId = req.auth!.storeId;

  let meds: Array<Record<string, unknown>> = [];
  let parsedGs1 = null;

  if (barcode) {
    parsedGs1 = parseGs1DataMatrix(barcode);
    const searchBarcode = parsedGs1.gtin ? parsedGs1.gtin.replace(/^0/, '') : barcode;
    meds = db
      .prepare(
        `SELECT * FROM medicines
         WHERE organization_id = ? AND is_active = 1 AND (barcode = ? OR barcode = ?)
         LIMIT ?`
      )
      .all(orgId, barcode, searchBarcode, limit) as Array<Record<string, unknown>>;
  } else if (q.length >= 1) {
    // Sanitize FTS query tokens for prefix search
    const tokens = q
      .replace(/[^\w\s+.-]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => `"${t}"*`);

    if (tokens.length > 0) {
      const ftsQuery = tokens.join(' AND ');
      meds = db
        .prepare(
          `SELECT m.*
           FROM medicines_fts f
           JOIN medicines m ON m.id = f.medicine_id
           WHERE f.organization_id = ? AND m.is_active = 1 AND medicines_fts MATCH ?
           LIMIT ?`
        )
        .all(orgId, ftsQuery, limit) as Array<Record<string, unknown>>;
    }
  } else {
    meds = db
      .prepare(`SELECT * FROM medicines WHERE organization_id = ? AND is_active = 1 ORDER BY brand_name ASC LIMIT ?`)
      .all(orgId, limit) as Array<Record<string, unknown>>;
  }

  const batchStmt = db.prepare(
    `SELECT id, batch_no, gtin, serial_no, mfg_date, expiry_date, mrp_paise, ptr_paise, pts_paise, gst_bps,
            available_base_units, reserved_base_units, quarantined_base_units, status, vrs_status, recall_reason
     FROM batches
     WHERE store_id = ? AND medicine_id = ?
     ORDER BY
       CASE WHEN status = 'ACTIVE' AND expiry_date > date('now') THEN 0 ELSE 1 END ASC,
       expiry_date ASC`
  );

  const subCountStmt = db.prepare(
    `SELECT COUNT(*) AS cnt FROM medicines
     WHERE organization_id = ? AND id != ? AND lower(salt_composition) = lower(?) AND lower(strength) = lower(?) AND lower(dosage_form) = lower(?) AND is_active = 1`
  );

  const results = meds.map((m) => {
    const batches = batchStmt.all(storeId, String(m.id)) as Array<Record<string, unknown>>;
    const activeBatches = batches.filter(
      (b) => b.status === 'ACTIVE' && String(b.expiry_date) > new Date().toISOString().slice(0, 10) && Number(b.available_base_units) > 0
    );
    const totalAvailableUnits = activeBatches.reduce((sum, b) => sum + Number(b.available_base_units), 0);
    const subRow = subCountStmt.get(
      orgId,
      String(m.id),
      String(m.salt_composition),
      String(m.strength),
      String(m.dosage_form)
    ) as { cnt: number };

    return {
      ...m,
      allow_loose_sale: Boolean(m.allow_loose_sale),
      is_jan_aushadhi: Boolean(m.is_jan_aushadhi),
      is_narcotic: Boolean(m.is_narcotic),
      is_cold_chain: Boolean(m.is_cold_chain),
      renal_caution: Boolean(m.renal_caution),
      totalAvailableUnits,
      fefoBatch: activeBatches[0] ?? null,
      batches,
      substituteCount: subRow?.cnt ?? 0,
    };
  });

  const elapsedMs = Number((performance.now() - started).toFixed(2));
  res.json({ items: results, parsedGs1, elapsedMs });
});

/**
 * Bioequivalent generic & salt-based substitute finder (including Jan Aushadhi).
 * Requires exact salt composition, strength, dosage form, and route match.
 * Never ranks solely by margin or near-expiry.
 */
router.get('/:id/substitutes', requireAuth, requirePermission('catalog:read'), (req, res) => {
  const db = getDb();
  const med = db
    .prepare(`SELECT * FROM medicines WHERE id = ? AND organization_id = ?`)
    .get(String(req.params.id), req.auth!.organizationId) as Record<string, unknown> | undefined;

  if (!med) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Medicine not found.' });
    return;
  }

  const subs = db
    .prepare(
      `SELECT m.*,
              COALESCE((SELECT SUM(b.available_base_units) FROM batches b
                        WHERE b.store_id = ? AND b.medicine_id = m.id AND b.status = 'ACTIVE' AND b.expiry_date > date('now')), 0) AS available_units,
              (SELECT b.id FROM batches b
               WHERE b.store_id = ? AND b.medicine_id = m.id AND b.status = 'ACTIVE' AND b.expiry_date > date('now') AND b.available_base_units > 0
               ORDER BY b.expiry_date ASC LIMIT 1) AS fefo_batch_id,
              (SELECT b.mrp_paise FROM batches b
               WHERE b.store_id = ? AND b.medicine_id = m.id AND b.status = 'ACTIVE' AND b.expiry_date > date('now') AND b.available_base_units > 0
               ORDER BY b.expiry_date ASC LIMIT 1) AS fefo_mrp_paise,
              (SELECT b.ptr_paise FROM batches b
               WHERE b.store_id = ? AND b.medicine_id = m.id AND b.status = 'ACTIVE' AND b.expiry_date > date('now') AND b.available_base_units > 0
               ORDER BY b.expiry_date ASC LIMIT 1) AS fefo_ptr_paise
       FROM medicines m
       WHERE m.organization_id = ?
         AND m.id != ?
         AND lower(m.salt_composition) = lower(?)
         AND lower(m.strength) = lower(?)
         AND lower(m.dosage_form) = lower(?)
         AND lower(m.route) = lower(?)
         AND lower(m.release_mechanism) = lower(?)
         AND m.is_active = 1
       ORDER BY available_units DESC, m.is_jan_aushadhi DESC, fefo_mrp_paise ASC`
    )
    .all(
      req.auth!.storeId,
      req.auth!.storeId,
      req.auth!.storeId,
      req.auth!.storeId,
      req.auth!.organizationId,
      String(med.id),
      String(med.salt_composition),
      String(med.strength),
      String(med.dosage_form),
      String(med.route),
      String(med.release_mechanism)
    );

  res.json({
    original: med,
    equivalenceCriteria: ['salt_composition', 'strength', 'dosage_form', 'route', 'release_mechanism'],
    substitutes: subs,
  });
});

const createMedSchema = z.object({
  skuCode: z.string().min(2),
  brandName: z.string().min(2),
  genericName: z.string().min(2),
  saltComposition: z.string().min(2),
  strength: z.string().min(1),
  dosageForm: z.string().min(2),
  route: z.string().default('ORAL'),
  manufacturer: z.string().min(2),
  barcode: z.string().optional(),
  stripsPerBox: z.number().int().positive().default(10),
  unitsPerStrip: z.number().int().positive().default(10),
  baseUnitName: z.string().default('TABLET'),
  allowLooseSale: z.boolean().default(true),
  hsnCode: z.string().default('30049099'),
  gstBps: z.number().int().min(0).max(2800).default(1200),
  scheduleClass: z.enum(['OTC', 'H', 'H1', 'X', 'NDPS', 'H2']).default('OTC'),
  isJanAushadhi: z.boolean().default(false),
  isColdChain: z.boolean().default(false),
  nppaCeilingPaise: z.number().int().positive().nullable().optional(),
  minStockBaseUnits: z.number().int().nonnegative().default(100),
});

router.post('/', requireAuth, requirePermission('catalog:write'), (req, res) => {
  const parsed = createMedSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const id = `med-${crypto.randomUUID().slice(0, 8)}`;

  try {
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO medicines (id, organization_id, sku_code, brand_name, generic_name, salt_composition, strength, dosage_form, route, manufacturer, barcode, strips_per_box, units_per_strip, base_unit_name, allow_loose_sale, hsn_code, gst_bps, schedule_class, is_jan_aushadhi, is_cold_chain, nppa_ceiling_paise, min_stock_base_units)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id, req.auth!.organizationId, d.skuCode.trim(), d.brandName.trim(), d.genericName.trim(),
        d.saltComposition.trim(), d.strength.trim(), d.dosageForm.trim(), d.route, d.manufacturer.trim(),
        d.barcode?.trim() ?? null, d.stripsPerBox, d.unitsPerStrip, d.baseUnitName,
        d.allowLooseSale ? 1 : 0, d.hsnCode, d.gstBps, d.scheduleClass,
        d.isJanAushadhi ? 1 : 0, d.isColdChain ? 1 : 0, d.nppaCeilingPaise ?? null, d.minStockBaseUnits
      );

      db.prepare(
        `INSERT INTO medicines_fts (medicine_id, organization_id, brand_name, generic_name, salt_composition, strength, manufacturer, barcode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, req.auth!.organizationId, d.brandName, d.genericName, d.saltComposition, d.strength, d.manufacturer, d.barcode ?? '');

      writeAuditLog(db, {
        organizationId: req.auth!.organizationId,
        storeId: req.auth!.storeId,
        userId: req.auth!.userId,
        userRole: req.auth!.role,
        action: 'MEDICINE_CREATED',
        entityType: 'MEDICINE',
        entityId: id,
        details: { skuCode: d.skuCode, brandName: d.brandName },
      });
    });
  } catch {
    res.status(409).json({ error: 'DUPLICATE_SKU', message: 'A medicine with this SKU code already exists.' });
    return;
  }

  res.status(201).json({ id, skuCode: d.skuCode, brandName: d.brandName });
});

router.post('/import-csv', requireAuth, requirePermission('catalog:write'), (req, res) => {
  const csvText = String(req.body?.csvText ?? '');
  if (!csvText.trim()) {
    res.status(400).json({ error: 'EMPTY_CSV', message: 'Provide CSV content with headers.' });
    return;
  }

  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    res.status(400).json({ error: 'INVALID_CSV', message: 'CSV must contain a header row and at least one item row.' });
    return;
  }

  const db = getDb();
  let imported = 0;
  let skippedDuplicates = 0;
  const errors: string[] = [];

  withTransaction(db, () => {
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim());
      const [skuCode, brandName, saltComposition, strength, dosageForm, manufacturer, barcode, scheduleClass] = cols;
      if (!skuCode || !brandName || !saltComposition || !strength) {
        errors.push(`Row ${i + 1}: Missing required fields (skuCode, brandName, saltComposition, strength).`);
        continue;
      }

      const dup = db
        .prepare(`SELECT id FROM medicines WHERE organization_id = ? AND (sku_code = ? OR (barcode IS NOT NULL AND barcode = ?))`)
        .get(req.auth!.organizationId, skuCode, barcode || '__NONE__');
      if (dup) {
        skippedDuplicates++;
        continue;
      }

      const id = `med-${crypto.randomUUID().slice(0, 8)}`;
      const sched = ['OTC', 'H', 'H1', 'X', 'NDPS', 'H2'].includes(scheduleClass ?? '') ? scheduleClass : 'OTC';
      db.prepare(
        `INSERT INTO medicines (id, organization_id, sku_code, brand_name, generic_name, salt_composition, strength, dosage_form, manufacturer, barcode, schedule_class)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, req.auth!.organizationId, skuCode, brandName, saltComposition, saltComposition, strength, dosageForm || 'Tablet', manufacturer || 'Generic', barcode || null, sched);
      db.prepare(
        `INSERT INTO medicines_fts (medicine_id, organization_id, brand_name, generic_name, salt_composition, strength, manufacturer, barcode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, req.auth!.organizationId, brandName, saltComposition, saltComposition, strength, manufacturer || 'Generic', barcode || '');
      imported++;
    }
  });

  res.json({ imported, skippedDuplicates, errors });
});

export default router;
