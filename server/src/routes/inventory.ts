import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { emitModule5Telemetry } from '../integrations/adapters.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';

const router = Router();

router.get('/batches', requireAuth, requirePermission('inventory:read'), (req, res) => {
  const db = getDb();
  const filter = String(req.query.filter ?? 'all');

  let whereExtra = '';
  if (filter === 'near-expiry') {
    whereExtra = `AND b.status = 'ACTIVE' AND b.available_base_units > 0 AND julianday(b.expiry_date) - julianday('now') BETWEEN 0 AND 120`;
  } else if (filter === 'expired') {
    whereExtra = `AND (b.status = 'EXPIRED' OR b.expiry_date <= date('now'))`;
  } else if (filter === 'recalled') {
    whereExtra = `AND b.status IN ('RECALLED', 'QUARANTINED')`;
  }

  const rows = db
    .prepare(
      `SELECT b.*, m.brand_name, m.salt_composition, m.strength, m.dosage_form, m.schedule_class,
              m.strips_per_box, m.units_per_strip, m.base_unit_name, m.is_cold_chain, m.storage_temp,
              d.name AS distributor_name,
              CAST(julianday(b.expiry_date) - julianday('now') AS INTEGER) AS days_to_expiry
       FROM batches b
       JOIN medicines m ON m.id = b.medicine_id
       LEFT JOIN distributors d ON d.id = b.distributor_id
       WHERE b.store_id = ? AND b.organization_id = ? ${whereExtra}
       ORDER BY b.expiry_date ASC`
    )
    .all(req.auth!.storeId, req.auth!.organizationId);

  res.json({ batches: rows });
});

const adjustSchema = z.object({
  batchId: z.string().min(1),
  movementType: z.enum(['ADJUSTMENT', 'DAMAGE', 'EXPIRY_WRITE_OFF', 'RECALL_QUARANTINE']),
  deltaBaseUnits: z.number().int(),
  reason: z.string().min(3),
  coldChainBreach: z.boolean().optional(),
});

router.post('/adjust', requireAuth, requirePermission('inventory:adjust'), (req, res) => {
  const parsed = adjustSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const db = getDb();

  try {
    const result = withTransaction(db, () => {
      const batch = db
        .prepare(`SELECT * FROM batches WHERE id = ? AND store_id = ? AND organization_id = ?`)
        .get(d.batchId, req.auth!.storeId, req.auth!.organizationId) as Record<string, unknown> | undefined;

      if (!batch) {
        throw Object.assign(new Error('Batch not found'), { code: 404 });
      }

      const currentAvail = Number(batch.available_base_units);
      const nextAvail = currentAvail + d.deltaBaseUnits;
      if (nextAvail < 0) {
        throw Object.assign(
          new Error(`Adjustment would cause negative stock (current ${currentAvail}, delta ${d.deltaBaseUnits}).`),
          { code: 422 }
        );
      }

      let nextStatus = String(batch.status);
      let extraQuarantine = 0;
      let extraDamage = 0;
      if (d.movementType === 'DAMAGE' && d.deltaBaseUnits < 0) {
        extraDamage = Math.abs(d.deltaBaseUnits);
      }
      if (d.movementType === 'RECALL_QUARANTINE') {
        nextStatus = 'QUARANTINED';
        if (d.deltaBaseUnits < 0) extraQuarantine = Math.abs(d.deltaBaseUnits);
      } else if (d.movementType === 'EXPIRY_WRITE_OFF' && nextAvail === 0) {
        nextStatus = 'EXPIRED';
      }

      db.prepare(
        `UPDATE batches
         SET available_base_units = ?,
             damaged_base_units = damaged_base_units + ?,
             quarantined_base_units = quarantined_base_units + ?,
             status = ?,
             cold_chain_breach = CASE WHEN ? = 1 THEN 1 ELSE cold_chain_breach END
         WHERE id = ?`
      ).run(nextAvail, extraDamage, extraQuarantine, nextStatus, d.coldChainBreach ? 1 : 0, d.batchId);

      db.prepare(
        `INSERT INTO stock_ledger (id, organization_id, store_id, medicine_id, batch_id, movement_type, delta_base_units, balance_after_base_units, reference_type, reference_id, reason, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL_ADJUSTMENT', ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        req.auth!.organizationId,
        req.auth!.storeId,
        String(batch.medicine_id),
        d.batchId,
        d.movementType,
        d.deltaBaseUnits,
        nextAvail,
        d.batchId,
        d.reason,
        req.auth!.userId
      );

      writeAuditLog(db, {
        organizationId: req.auth!.organizationId,
        storeId: req.auth!.storeId,
        userId: req.auth!.userId,
        userRole: req.auth!.role,
        action: `INVENTORY_${d.movementType}`,
        entityType: 'BATCH',
        entityId: d.batchId,
        details: { deltaBaseUnits: d.deltaBaseUnits, reason: d.reason, coldChainBreach: Boolean(d.coldChainBreach) },
      });

      return { batchId: d.batchId, availableBaseUnits: nextAvail, status: nextStatus };
    });

    res.json(result);
  } catch (err) {
    const code = (err as { code?: number }).code ?? 500;
    res.status(code).json({ error: 'ADJUSTMENT_FAILED', message: err instanceof Error ? err.message : String(err) });
  }
});

const recallSchema = z.object({
  batchNo: z.string().min(2),
  reason: z.string().min(3),
});

router.post('/recall', requireAuth, requirePermission('inventory:recall'), async (req, res) => {
  const parsed = recallSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const started = performance.now();
  const db = getDb();
  const affected = withTransaction(db, () => {
    const rows = db
      .prepare(`SELECT id, store_id, medicine_id, available_base_units FROM batches WHERE organization_id = ? AND batch_no = ?`)
      .all(req.auth!.organizationId, parsed.data.batchNo) as Array<{
      id: string;
      store_id: string;
      medicine_id: string;
      available_base_units: number;
    }>;

    for (const b of rows) {
      db.prepare(
        `UPDATE batches
         SET status = 'RECALLED',
             vrs_status = 'RECALLED',
             recall_reason = ?,
             quarantined_base_units = quarantined_base_units + available_base_units,
             available_base_units = 0
         WHERE id = ?`
      ).run(parsed.data.reason, b.id);

      if (b.available_base_units > 0) {
        db.prepare(
          `INSERT INTO stock_ledger (id, organization_id, store_id, medicine_id, batch_id, movement_type, delta_base_units, balance_after_base_units, reference_type, reference_id, reason, created_by)
           VALUES (?, ?, ?, ?, ?, 'RECALL_QUARANTINE', ?, 0, 'RECALL', ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          req.auth!.organizationId,
          b.store_id,
          b.medicine_id,
          b.id,
          -b.available_base_units,
          parsed.data.batchNo,
          parsed.data.reason,
          req.auth!.userId
        );
      }
    }

    writeAuditLog(db, {
      organizationId: req.auth!.organizationId,
      storeId: req.auth!.storeId,
      userId: req.auth!.userId,
      userRole: req.auth!.role,
      action: 'BATCH_RECALL_LOCKOUT',
      entityType: 'BATCH_NO',
      entityId: parsed.data.batchNo,
      details: { affectedBatches: rows.length, reason: parsed.data.reason },
    });

    return rows;
  });

  await emitModule5Telemetry(db, req.auth!.organizationId, req.auth!.storeId, {
    eventType: 'RECALL_ACK',
    city: 'Pune',
    batchNo: parsed.data.batchNo,
    items: [],
  });

  const elapsedMs = Number((performance.now() - started).toFixed(2));
  res.json({
    batchNo: parsed.data.batchNo,
    lockedBatches: affected.length,
    elapsedMs,
    message: `Recall lockout applied across ${affected.length} batch record(s) in ${elapsedMs}ms.`,
  });
});

const transferSchema = z.object({
  toStoreId: z.string().min(1),
  batchId: z.string().min(1),
  quantityBaseUnits: z.number().int().positive(),
});

router.post('/transfer', requireAuth, requirePermission('inventory:transfer'), (req, res) => {
  const parsed = transferSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  if (d.toStoreId === req.auth!.storeId) {
    res.status(400).json({ error: 'SAME_STORE', message: 'Source and destination stores must differ.' });
    return;
  }

  const db = getDb();
  try {
    const transferId = withTransaction(db, () => {
      const targetStore = db
        .prepare(`SELECT id FROM stores WHERE id = ? AND organization_id = ? AND is_active = 1`)
        .get(d.toStoreId, req.auth!.organizationId);
      if (!targetStore) throw Object.assign(new Error('Destination store not found'), { code: 404 });

      const src = db
        .prepare(`SELECT * FROM batches WHERE id = ? AND store_id = ? AND status = 'ACTIVE'`)
        .get(d.batchId, req.auth!.storeId) as Record<string, unknown> | undefined;
      if (!src) throw Object.assign(new Error('Active source batch not found'), { code: 404 });

      const avail = Number(src.available_base_units);
      if (avail < d.quantityBaseUnits) {
        throw Object.assign(new Error(`Insufficient available units (${avail}) for transfer.`), { code: 422 });
      }

      const nextSrcAvail = avail - d.quantityBaseUnits;
      db.prepare(`UPDATE batches SET available_base_units = ? WHERE id = ?`).run(nextSrcAvail, d.batchId);

      const tId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO stock_ledger (id, organization_id, store_id, medicine_id, batch_id, movement_type, delta_base_units, balance_after_base_units, reference_type, reference_id, reason, created_by)
         VALUES (?, ?, ?, ?, ?, 'TRANSFER_OUT', ?, ?, 'TRANSFER', ?, ?, ?)`
      ).run(
        crypto.randomUUID(), req.auth!.organizationId, req.auth!.storeId, String(src.medicine_id), d.batchId,
        -d.quantityBaseUnits, nextSrcAvail, tId, `Inter-store transfer to ${d.toStoreId}`, req.auth!.userId
      );

      // Upsert batch in destination store
      const destBatch = db
        .prepare(`SELECT id, available_base_units FROM batches WHERE store_id = ? AND medicine_id = ? AND batch_no = ?`)
        .get(d.toStoreId, String(src.medicine_id), String(src.batch_no)) as { id: string; available_base_units: number } | undefined;

      let destBatchId = destBatch?.id;
      let destBalance = d.quantityBaseUnits;
      if (destBatch) {
        destBalance = destBatch.available_base_units + d.quantityBaseUnits;
        db.prepare(`UPDATE batches SET available_base_units = ? WHERE id = ?`).run(destBalance, destBatch.id);
      } else {
        destBatchId = `bat-${crypto.randomUUID().slice(0, 8)}`;
        db.prepare(
          `INSERT INTO batches (id, organization_id, store_id, medicine_id, distributor_id, batch_no, gtin, serial_no, mfg_date, expiry_date, mrp_paise, ptr_paise, pts_paise, gst_bps, available_base_units, status, vrs_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
        ).run(
          destBatchId, req.auth!.organizationId, d.toStoreId, String(src.medicine_id), src.distributor_id ? String(src.distributor_id) : null,
          String(src.batch_no), src.gtin ? String(src.gtin) : null, src.serial_no ? String(src.serial_no) : null, String(src.mfg_date), String(src.expiry_date),
          Number(src.mrp_paise), Number(src.ptr_paise), Number(src.pts_paise), Number(src.gst_bps), d.quantityBaseUnits, String(src.vrs_status)
        );
      }

      db.prepare(
        `INSERT INTO stock_ledger (id, organization_id, store_id, medicine_id, batch_id, movement_type, delta_base_units, balance_after_base_units, reference_type, reference_id, reason, created_by)
         VALUES (?, ?, ?, ?, ?, 'TRANSFER_IN', ?, ?, 'TRANSFER', ?, ?, ?)`
      ).run(
        crypto.randomUUID(), req.auth!.organizationId, d.toStoreId, String(src.medicine_id), destBatchId!,
        d.quantityBaseUnits, destBalance, tId, `Inter-store transfer from ${req.auth!.storeId}`, req.auth!.userId
      );

      db.prepare(
        `INSERT INTO stock_transfers (id, organization_id, from_store_id, to_store_id, medicine_id, batch_id, quantity_base_units, status, initiated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?)`
      ).run(tId, req.auth!.organizationId, req.auth!.storeId, d.toStoreId, String(src.medicine_id), d.batchId, d.quantityBaseUnits, req.auth!.userId);

      return tId;
    });

    res.status(201).json({ transferId, status: 'COMPLETED' });
  } catch (err) {
    const code = (err as { code?: number }).code ?? 500;
    res.status(code).json({ error: 'TRANSFER_FAILED', message: err instanceof Error ? err.message : String(err) });
  }
});

router.get('/ledger', requireAuth, requirePermission('inventory:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT l.*, m.brand_name, b.batch_no
       FROM stock_ledger l
       JOIN medicines m ON m.id = l.medicine_id
       JOIN batches b ON b.id = l.batch_id
       WHERE l.store_id = ? AND l.organization_id = ?
       ORDER BY l.created_at DESC LIMIT 150`
    )
    .all(req.auth!.storeId, req.auth!.organizationId);
  res.json({ entries: rows });
});

export default router;
