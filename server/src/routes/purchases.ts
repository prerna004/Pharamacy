import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';

const router = Router();

router.get('/distributors', requireAuth, requirePermission('purchases:read'), (req, res) => {
  const db = getDb();
  const distributors = db
    .prepare(`SELECT * FROM distributors WHERE organization_id = ? ORDER BY name ASC`)
    .all(req.auth!.organizationId);
  res.json({ distributors });
});

router.get('/orders', requireAuth, requirePermission('purchases:read'), (req, res) => {
  const db = getDb();
  const orders = db
    .prepare(
      `SELECT po.*, d.name AS distributor_name
       FROM purchase_orders po
       JOIN distributors d ON d.id = po.distributor_id
       WHERE po.store_id = ? AND po.organization_id = ?
       ORDER BY po.created_at DESC`
    )
    .all(req.auth!.storeId, req.auth!.organizationId);
  res.json({ orders });
});

const createPoSchema = z.object({
  distributorId: z.string().min(1),
  rationale: z.string().optional(),
  items: z
    .array(
      z.object({
        medicineId: z.string().min(1),
        brandName: z.string().min(1),
        orderStrips: z.number().int().positive(),
        freeStrips: z.number().int().nonnegative().default(0),
        ptsPaise: z.number().int().positive(),
      })
    )
    .min(1),
});

router.post('/orders', requireAuth, requirePermission('purchases:create_po'), (req, res) => {
  const parsed = createPoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const db = getDb();
  const dist = db
    .prepare(`SELECT * FROM distributors WHERE id = ? AND organization_id = ? AND is_verified = 1`)
    .get(parsed.data.distributorId, req.auth!.organizationId) as Record<string, unknown> | undefined;

  if (!dist) {
    res.status(404).json({ error: 'DISTRIBUTOR_NOT_FOUND', message: 'Verified distributor not found.' });
    return;
  }

  const totalPaise = parsed.data.items.reduce((s, i) => s + i.orderStrips * i.ptsPaise, 0);
  const availableCredit = Number(dist.credit_limit_paise) - Number(dist.credit_used_paise);
  if (totalPaise > availableCredit) {
    res.status(422).json({
      error: 'CREDIT_LIMIT_EXCEEDED',
      message: `PO total ₹${(totalPaise / 100).toFixed(2)} exceeds distributor open credit ₹${(availableCredit / 100).toFixed(2)}.`,
    });
    return;
  }

  const poId = `po-${crypto.randomUUID().slice(0, 10)}`;
  const poNumber = `PO-${Date.now().toString().slice(-6)}`;
  const status = totalPaise > 2500000 ? 'PENDING_APPROVAL' : 'APPROVED';

  db.prepare(
    `INSERT INTO purchase_orders (id, organization_id, store_id, distributor_id, po_number, status, source, total_paise, items_json, rationale, created_by, approved_by)
     VALUES (?, ?, ?, ?, ?, ?, 'MANUAL', ?, ?, ?, ?, ?)`
  ).run(
    poId,
    req.auth!.organizationId,
    req.auth!.storeId,
    parsed.data.distributorId,
    poNumber,
    status,
    totalPaise,
    JSON.stringify(parsed.data.items),
    parsed.data.rationale ?? 'Manual purchase order',
    req.auth!.userId,
    status === 'APPROVED' ? req.auth!.userId : null
  );

  res.status(201).json({ id: poId, poNumber, status, totalPaise });
});

router.post('/orders/:id/approve', requireAuth, requirePermission('purchases:approve_po'), (req, res) => {
  const db = getDb();
  const upd = db
    .prepare(
      `UPDATE purchase_orders SET status = 'APPROVED', approved_by = ?
       WHERE id = ? AND store_id = ? AND organization_id = ? AND status IN ('DRAFT', 'PENDING_APPROVAL')`
    )
    .run(req.auth!.userId, String(req.params.id), req.auth!.storeId, req.auth!.organizationId);

  if (upd.changes === 0) {
    res.status(404).json({ error: 'PO_NOT_ELIGIBLE', message: 'Purchase order not found or already approved.' });
    return;
  }
  res.json({ id: String(req.params.id), status: 'APPROVED' });
});

const inwardSchema = z.object({
  distributorId: z.string().min(1),
  supplierInvoiceNo: z.string().min(2),
  invoiceDate: z.string().min(8),
  inwardMode: z.enum(['QR_ASN', 'API_BRIDGE', 'MANUAL']).default('QR_ASN'),
  lines: z
    .array(
      z.object({
        skuOrBarcode: z.string().min(1),
        batchNo: z.string().min(2),
        mfgDate: z.string().optional(),
        expiryDate: z.string().min(8),
        billedStrips: z.number().int().positive(),
        freeSchemeStrips: z.number().int().nonnegative().default(0),
        mrpPaise: z.number().int().positive(),
        ptrPaise: z.number().int().positive(),
        ptsPaise: z.number().int().positive(),
        gstBps: z.number().int().min(0).max(2800).default(1200),
      })
    )
    .min(1)
    .max(500),
});

/**
 * High-speed QR/ASN Purchase Invoice Inwarding (<30 seconds for 100-line distributor invoice).
 */
router.post('/inward-qr-asn', requireAuth, requirePermission('purchases:inward'), (req, res) => {
  const started = performance.now();
  const parsed = inwardSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const d = parsed.data;
  const db = getDb();

  try {
    const summary = withTransaction(db, () => {
      const dupInv = db
        .prepare(`SELECT id FROM purchase_invoices WHERE store_id = ? AND distributor_id = ? AND supplier_invoice_no = ?`)
        .get(req.auth!.storeId, d.distributorId, d.supplierInvoiceNo);
      if (dupInv) {
        throw Object.assign(new Error(`Invoice ${d.supplierInvoiceNo} from this distributor is already inwarded.`), {
          status: 409,
        });
      }

      const findMed = db.prepare(
        `SELECT id, brand_name, units_per_strip FROM medicines
         WHERE organization_id = ? AND (sku_code = ? OR barcode = ? OR id = ?) LIMIT 1`
      );
      const findBatch = db.prepare(
        `SELECT id, available_base_units FROM batches WHERE store_id = ? AND medicine_id = ? AND batch_no = ?`
      );
      const updateBatch = db.prepare(
        `UPDATE batches SET available_base_units = available_base_units + ?, mrp_paise = ?, ptr_paise = ?, pts_paise = ?, status = 'ACTIVE' WHERE id = ?`
      );
      const insertBatch = db.prepare(
        `INSERT INTO batches (id, organization_id, store_id, medicine_id, distributor_id, batch_no, mfg_date, expiry_date, mrp_paise, ptr_paise, pts_paise, gst_bps, available_base_units, status, vrs_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 'UNVERIFIED')`
      );
      const insertLedger = db.prepare(
        `INSERT INTO stock_ledger (id, organization_id, store_id, medicine_id, batch_id, movement_type, delta_base_units, balance_after_base_units, reference_type, reference_id, reason, created_by)
         VALUES (?, ?, ?, ?, ?, 'INWARD', ?, ?, 'PURCHASE_INVOICE', ?, ?, ?)`
      );

      const invId = `pinv-${crypto.randomUUID().slice(0, 10)}`;
      let totalPaise = 0;
      let totalBaseUnitsAdded = 0;
      const skipped: string[] = [];

      for (const line of d.lines) {
        const med = findMed.get(
          req.auth!.organizationId,
          line.skuOrBarcode,
          line.skuOrBarcode,
          line.skuOrBarcode
        ) as { id: string; brand_name: string; units_per_strip: number } | undefined;

        if (!med) {
          skipped.push(line.skuOrBarcode);
          continue;
        }

        const totalStrips = line.billedStrips + line.freeSchemeStrips;
        const addedBaseUnits = totalStrips * med.units_per_strip;
        totalBaseUnitsAdded += addedBaseUnits;
        totalPaise += line.billedStrips * line.ptsPaise;

        const existingBatch = findBatch.get(req.auth!.storeId, med.id, line.batchNo) as
          | { id: string; available_base_units: number }
          | undefined;

        let batchId: string;
        let balanceAfter: number;
        if (existingBatch) {
          batchId = existingBatch.id;
          balanceAfter = existingBatch.available_base_units + addedBaseUnits;
          updateBatch.run(addedBaseUnits, line.mrpPaise, line.ptrPaise, line.ptsPaise, batchId);
        } else {
          batchId = `bat-${crypto.randomUUID().slice(0, 10)}`;
          balanceAfter = addedBaseUnits;
          insertBatch.run(
            batchId,
            req.auth!.organizationId,
            req.auth!.storeId,
            med.id,
            d.distributorId,
            line.batchNo,
            line.mfgDate ?? new Date().toISOString().slice(0, 10),
            line.expiryDate,
            line.mrpPaise,
            line.ptrPaise,
            line.ptsPaise,
            line.gstBps,
            addedBaseUnits
          );
        }

        insertLedger.run(
          crypto.randomUUID(),
          req.auth!.organizationId,
          req.auth!.storeId,
          med.id,
          batchId,
          addedBaseUnits,
          balanceAfter,
          invId,
          `${d.inwardMode} Invoice ${d.supplierInvoiceNo} (${line.billedStrips}+${line.freeSchemeStrips} scheme)`,
          req.auth!.userId
        );
      }

      db.prepare(
        `INSERT INTO purchase_invoices (id, organization_id, store_id, distributor_id, supplier_invoice_no, invoice_date, inward_mode, line_count, total_paise, inwarded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        invId,
        req.auth!.organizationId,
        req.auth!.storeId,
        d.distributorId,
        d.supplierInvoiceNo,
        d.invoiceDate,
        d.inwardMode,
        d.lines.length - skipped.length,
        totalPaise,
        req.auth!.userId
      );

      writeAuditLog(db, {
        organizationId: req.auth!.organizationId,
        storeId: req.auth!.storeId,
        userId: req.auth!.userId,
        userRole: req.auth!.role,
        action: 'PURCHASE_INVOICE_INWARDED',
        entityType: 'PURCHASE_INVOICE',
        entityId: invId,
        details: { supplierInvoiceNo: d.supplierInvoiceNo, linesInwarded: d.lines.length - skipped.length, totalPaise },
      });

      return {
        invoiceId: invId,
        linesInwarded: d.lines.length - skipped.length,
        skippedSkus: skipped,
        totalBaseUnitsAdded,
        totalPaise,
      };
    });

    const elapsedMs = Number((performance.now() - started).toFixed(2));
    res.status(201).json({ ...summary, elapsedMs });
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500;
    res.status(status).json({ error: 'INWARD_FAILED', message: err instanceof Error ? err.message : String(err) });
  }
});

router.get('/invoices', requireAuth, requirePermission('purchases:read'), (req, res) => {
  const db = getDb();
  const invoices = db
    .prepare(
      `SELECT pi.*, d.name AS distributor_name
       FROM purchase_invoices pi
       JOIN distributors d ON d.id = pi.distributor_id
       WHERE pi.store_id = ? AND pi.organization_id = ?
       ORDER BY pi.created_at DESC LIMIT 50`
    )
    .all(req.auth!.storeId, req.auth!.organizationId);
  res.json({ invoices });
});

router.get('/debit-notes', requireAuth, requirePermission('purchases:read'), (req, res) => {
  const db = getDb();
  const debitNotes = db
    .prepare(
      `SELECT dn.*, d.name AS distributor_name
       FROM debit_notes dn
       JOIN distributors d ON d.id = dn.distributor_id
       WHERE dn.store_id = ? AND dn.organization_id = ?
       ORDER BY dn.created_at DESC`
    )
    .all(req.auth!.storeId, req.auth!.organizationId);
  res.json({ debitNotes });
});

export default router;
