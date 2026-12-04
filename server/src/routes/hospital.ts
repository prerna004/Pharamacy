import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';
import { decryptPII } from '../security/crypto.js';

const router = Router();

router.get('/wards', requireAuth, requirePermission('hospital:read'), (req, res) => {
  const db = getDb();
  const wards = db
    .prepare(`SELECT * FROM hospital_wards WHERE store_id = ? ORDER BY name ASC`)
    .all(req.auth!.storeId);
  res.json({ wards });
});

router.get('/admissions', requireAuth, requirePermission('hospital:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT a.*, w.name AS ward_name, w.ward_type, p.uhid, p.full_name_enc, d.full_name AS doctor_name
       FROM hospital_admissions a
       JOIN hospital_wards w ON w.id = a.ward_id
       JOIN patients p ON p.id = a.patient_id
       JOIN doctors d ON d.id = a.attending_doctor_id
       WHERE a.store_id = ? AND a.organization_id = ?
       ORDER BY a.admitted_at DESC`
    )
    .all(req.auth!.storeId, req.auth!.organizationId) as Array<Record<string, unknown>>;

  const admissions = rows.map((r) => ({
    ...r,
    patientName: decryptPII(String(r.full_name_enc)),
  }));
  res.json({ admissions });
});

router.post('/admissions/:id/discharge', requireAuth, requirePermission('hospital:order', 'hospital:dispense'), (req, res) => {
  const db = getDb();
  const upd = db
    .prepare(
      `UPDATE hospital_admissions SET status = 'DISCHARGED', discharged_at = datetime('now')
       WHERE id = ? AND store_id = ? AND status = 'ADMITTED'`
    )
    .run(String(req.params.id), req.auth!.storeId);
  if (upd.changes === 0) {
    res.status(404).json({ error: 'ADMISSION_NOT_ACTIVE', message: 'Active admission not found.' });
    return;
  }
  res.json({ id: String(req.params.id), status: 'DISCHARGED' });
});

router.get('/orders', requireAuth, requirePermission('hospital:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT o.*, m.brand_name, m.salt_composition, m.strength, m.barcode AS medicine_barcode,
              a.admission_no, a.bed_no, a.status AS admission_status, w.name AS ward_name,
              p.uhid, p.full_name_enc, d.full_name AS doctor_name
       FROM medication_orders o
       JOIN medicines m ON m.id = o.medicine_id
       JOIN hospital_admissions a ON a.id = o.admission_id
       JOIN hospital_wards w ON w.id = a.ward_id
       JOIN patients p ON p.id = o.patient_id
       JOIN doctors d ON d.id = o.doctor_id
       WHERE o.store_id = ? AND o.organization_id = ?
       ORDER BY o.is_urgent DESC, o.created_at DESC LIMIT 80`
    )
    .all(req.auth!.storeId, req.auth!.organizationId) as Array<Record<string, unknown>>;

  const orders = rows.map((r) => ({
    ...r,
    patientName: decryptPII(String(r.full_name_enc)),
  }));
  res.json({ orders });
});

const createOrderSchema = z.object({
  admissionId: z.string().min(1),
  medicineId: z.string().min(1),
  doseText: z.string().min(1),
  route: z.string().default('IV'),
  frequency: z.string().min(1),
  totalBaseUnits: z.number().int().positive(),
  isUrgent: z.boolean().default(false),
});

router.post('/orders', requireAuth, requirePermission('hospital:order'), (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const db = getDb();

  const adm = db
    .prepare(`SELECT id, patient_id, attending_doctor_id, status FROM hospital_admissions WHERE id = ? AND store_id = ?`)
    .get(d.admissionId, req.auth!.storeId) as
    | { id: string; patient_id: string; attending_doctor_id: string; status: string }
    | undefined;

  if (!adm || adm.status !== 'ADMITTED') {
    res.status(422).json({ error: 'PATIENT_NOT_ADMITTED', message: 'Cannot create inpatient order for discharged/missing admission.' });
    return;
  }

  const orderId = `ord-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO medication_orders (id, organization_id, store_id, admission_id, patient_id, doctor_id, medicine_id, dose_text, route, frequency, total_base_units, is_urgent, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PRESCRIBED')`
  ).run(
    orderId,
    req.auth!.organizationId,
    req.auth!.storeId,
    adm.id,
    adm.patient_id,
    adm.attending_doctor_id,
    d.medicineId,
    d.doseText,
    d.route,
    d.frequency,
    d.totalBaseUnits,
    d.isUrgent ? 1 : 0
  );

  res.status(201).json({ id: orderId, status: 'PRESCRIBED' });
});

router.post('/orders/:id/dispense', requireAuth, requirePermission('hospital:dispense'), (req, res) => {
  const units = Number(req.body?.units ?? 0);
  const db = getDb();

  try {
    const result = withTransaction(db, () => {
      const order = db
        .prepare(
          `SELECT o.*, a.status AS admission_status, m.brand_name
           FROM medication_orders o
           JOIN hospital_admissions a ON a.id = o.admission_id
           JOIN medicines m ON m.id = o.medicine_id
           WHERE o.id = ? AND o.store_id = ? AND o.organization_id = ?`
        )
        .get(String(req.params.id), req.auth!.storeId, req.auth!.organizationId) as Record<string, unknown> | undefined;

      if (!order) throw Object.assign(new Error('Medication order not found.'), { status: 404 });
      if (order.admission_status !== 'ADMITTED') {
        throw Object.assign(new Error('Patient was discharged; ward indent dispensing blocked. Issue a discharge prescription instead.'), {
          status: 422,
        });
      }
      if (order.status === 'CANCELLED' || order.status === 'ADMINISTERED') {
        throw Object.assign(new Error(`Order is ${order.status} and cannot be dispensed.`), { status: 422 });
      }

      const remaining = Number(order.total_base_units) - Number(order.dispensed_base_units);
      const dispenseQty = units > 0 ? Math.min(units, remaining) : remaining;
      if (dispenseQty <= 0) {
        throw Object.assign(new Error('Order is already fully dispensed.'), { status: 422 });
      }

      const batch = db
        .prepare(
          `SELECT id, batch_no, available_base_units
           FROM batches
           WHERE store_id = ? AND medicine_id = ? AND status = 'ACTIVE' AND expiry_date > date('now') AND available_base_units >= ?
           ORDER BY expiry_date ASC LIMIT 1`
        )
        .get(req.auth!.storeId, String(order.medicine_id), dispenseQty) as
        | { id: string; batch_no: string; available_base_units: number }
        | undefined;

      if (!batch) {
        throw Object.assign(new Error(`Insufficient active hospital stock for ${order.brand_name}.`), { status: 422 });
      }

      const nextAvail = batch.available_base_units - dispenseQty;
      db.prepare(`UPDATE batches SET available_base_units = ? WHERE id = ?`).run(nextAvail, batch.id);

      db.prepare(
        `INSERT INTO stock_ledger (id, organization_id, store_id, medicine_id, batch_id, movement_type, delta_base_units, balance_after_base_units, reference_type, reference_id, reason, created_by)
         VALUES (?, ?, ?, ?, ?, 'WARD_DISPENSE', ?, ?, 'MEDICATION_ORDER', ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        req.auth!.organizationId,
        req.auth!.storeId,
        String(order.medicine_id),
        batch.id,
        -dispenseQty,
        nextAvail,
        String(req.params.id),
        `Unit-dose ward dispense [${batch.batch_no}]`,
        req.auth!.userId
      );

      const newDispensed = Number(order.dispensed_base_units) + dispenseQty;
      const nextStatus = newDispensed >= Number(order.total_base_units) ? 'DISPENSED' : 'PARTIAL';

      // Note: Dispensing NEVER automatically marks ADMINISTERED
      db.prepare(`UPDATE medication_orders SET dispensed_base_units = ?, status = ?, verified_by = ? WHERE id = ?`).run(
        newDispensed,
        nextStatus,
        req.auth!.userId,
        String(req.params.id)
      );

      writeAuditLog(db, {
        organizationId: req.auth!.organizationId,
        storeId: req.auth!.storeId,
        userId: req.auth!.userId,
        userRole: req.auth!.role,
        action: 'HOSPITAL_UNIT_DOSE_DISPENSED',
        entityType: 'MEDICATION_ORDER',
        entityId: String(req.params.id),
        details: { dispenseQty, batchNo: batch.batch_no, status: nextStatus },
      });

      return { orderId: String(req.params.id), dispensedUnits: dispenseQty, status: nextStatus, batchNo: batch.batch_no };
    });

    res.json(result);
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500;
    res.status(status).json({ error: 'DISPENSE_FAILED', message: err instanceof Error ? err.message : String(err) });
  }
});

const emarSchema = z.object({
  orderId: z.string().min(1),
  scannedPatientWristband: z.string().min(3),
  scannedUnitBarcode: z.string().min(3),
  administeredUnits: z.number().int().positive(),
  notes: z.string().optional(),
});

router.post('/emar/administer', requireAuth, requirePermission('hospital:emar'), (req, res) => {
  const parsed = emarSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const db = getDb();

  const order = db
    .prepare(
      `SELECT o.*, p.uhid, m.barcode AS medicine_barcode, m.brand_name
       FROM medication_orders o
       JOIN patients p ON p.id = o.patient_id
       JOIN medicines m ON m.id = o.medicine_id
       WHERE o.id = ? AND o.store_id = ?`
    )
    .get(d.orderId, req.auth!.storeId) as Record<string, unknown> | undefined;

  if (!order) {
    res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Medication order not found.' });
    return;
  }

  // Five Rights Bedside Barcode Verification
  if (d.scannedPatientWristband.trim() !== String(order.uhid)) {
    res.status(422).json({
      error: 'WRONG_PATIENT_BARCODE',
      message: `Safety Stop: Wristband "${d.scannedPatientWristband}" does not match ordered patient UHID "${order.uhid}".`,
    });
    return;
  }
  if (order.medicine_barcode && d.scannedUnitBarcode.trim() !== String(order.medicine_barcode)) {
    res.status(422).json({
      error: 'WRONG_MEDICATION_BARCODE',
      message: `Safety Stop: Scanned pack "${d.scannedUnitBarcode}" does not match ${order.brand_name} (${order.medicine_barcode}).`,
    });
    return;
  }
  if (order.status !== 'DISPENSED' && order.status !== 'PARTIAL') {
    res.status(422).json({
      error: 'NOT_DISPENSED',
      message: `Order must be dispensed by hospital pharmacy before bedside administration (current status: ${order.status}).`,
    });
    return;
  }

  const emarId = `emar-${crypto.randomUUID().slice(0, 8)}`;
  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO emar_administrations (id, order_id, admission_id, patient_id, nurse_id, scanned_patient_wristband, scanned_unit_barcode, administered_units, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ADMINISTERED', ?)`
    ).run(
      emarId,
      d.orderId,
      String(order.admission_id),
      String(order.patient_id),
      req.auth!.userId,
      d.scannedPatientWristband,
      d.scannedUnitBarcode,
      d.administeredUnits,
      d.notes ?? null
    );

    db.prepare(`UPDATE medication_orders SET status = 'ADMINISTERED' WHERE id = ?`).run(d.orderId);
  });

  res.status(201).json({ id: emarId, orderId: d.orderId, status: 'ADMINISTERED' });
});

router.post('/orders/:id/return', requireAuth, requirePermission('hospital:dispense', 'hospital:emar'), (req, res) => {
  const returnUnits = Number(req.body?.units ?? 0);
  const isDamaged = Boolean(req.body?.isDamaged);
  if (!Number.isInteger(returnUnits) || returnUnits <= 0) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Provide a positive whole number of units to return.' });
    return;
  }
  const db = getDb();
  const order = db
    .prepare(`SELECT * FROM medication_orders WHERE id = ? AND store_id = ?`)
    .get(String(req.params.id), req.auth!.storeId) as Record<string, unknown> | undefined;

  if (!order) {
    res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' });
    return;
  }

  const maxReturnable = Number(order.dispensed_base_units) - Number(order.returned_base_units);
  if (returnUnits > maxReturnable) {
    res.status(422).json({
      error: 'EXCESS_NURSE_RETURN',
      message: `Cannot return ${returnUnits} units; max returnable is ${maxReturnable}.`,
    });
    return;
  }

  withTransaction(db, () => {
    db.prepare(`UPDATE medication_orders SET returned_base_units = returned_base_units + ?, status = 'RETURNED' WHERE id = ?`).run(
      returnUnits,
      String(req.params.id)
    );
    const batch = db
      .prepare(`SELECT id, available_base_units FROM batches WHERE store_id = ? AND medicine_id = ? ORDER BY expiry_date ASC LIMIT 1`)
      .get(req.auth!.storeId, String(order.medicine_id)) as { id: string; available_base_units: number } | undefined;

    if (batch) {
      if (isDamaged) {
        db.prepare(`UPDATE batches SET damaged_base_units = damaged_base_units + ? WHERE id = ?`).run(returnUnits, batch.id);
      } else {
        db.prepare(`UPDATE batches SET available_base_units = available_base_units + ? WHERE id = ?`).run(returnUnits, batch.id);
      }
      db.prepare(
        `INSERT INTO stock_ledger (id, organization_id, store_id, medicine_id, batch_id, movement_type, delta_base_units, balance_after_base_units, reference_type, reference_id, reason, created_by)
         VALUES (?, ?, ?, ?, ?, 'NURSE_RETURN', ?, ?, 'MEDICATION_ORDER', ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        req.auth!.organizationId,
        req.auth!.storeId,
        String(order.medicine_id),
        batch.id,
        isDamaged ? 0 : returnUnits,
        isDamaged ? batch.available_base_units : batch.available_base_units + returnUnits,
        String(req.params.id),
        isDamaged ? 'Nurse return (damaged - quarantined)' : 'Nurse ward return to stock',
        req.auth!.userId
      );
    }
  });

  res.json({ orderId: String(req.params.id), returnedUnits: returnUnits, damaged: isDamaged });
});

router.get('/crash-carts', requireAuth, requirePermission('hospital:read'), (req, res) => {
  const db = getDb();
  const carts = db
    .prepare(
      `SELECT c.*, w.name AS ward_name FROM crash_carts c
       JOIN hospital_wards w ON w.id = c.ward_id
       WHERE c.store_id = ?`
    )
    .all(req.auth!.storeId);
  res.json({ crashCarts: carts });
});

router.get('/narcotics', requireAuth, requirePermission('hospital:narcotic', 'hospital:read'), (req, res) => {
  const db = getDb();
  const logs = db
    .prepare(
      `SELECT n.*, m.brand_name, b.batch_no
       FROM narcotic_logs n
       JOIN medicines m ON m.id = n.medicine_id
       JOIN batches b ON b.id = n.batch_id
       WHERE n.store_id = ? AND n.organization_id = ?
       ORDER BY n.created_at DESC LIMIT 100`
    )
    .all(req.auth!.storeId, req.auth!.organizationId);
  res.json({ logs });
});

router.post('/narcotics', requireAuth, requirePermission('hospital:narcotic'), (req, res) => {
  const { medicineId, batchId, action, quantityBaseUnits, witnessedBy, notes, wardId } = req.body ?? {};
  if (!medicineId || !batchId || !witnessedBy || !Number.isInteger(quantityBaseUnits) || quantityBaseUnits <= 0) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'medicineId, batchId, quantityBaseUnits, and witnessedBy are required.' });
    return;
  }
  const db = getDb();
  const id = `narc-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO narcotic_logs (id, organization_id, store_id, ward_id, medicine_id, batch_id, action, quantity_base_units, witnessed_by, recorded_by, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.auth!.organizationId,
    req.auth!.storeId,
    wardId ?? null,
    medicineId,
    batchId,
    ['ISSUE', 'ADMINISTER', 'WASTE', 'RETURN'].includes(action) ? action : 'ISSUE',
    quantityBaseUnits,
    String(witnessedBy),
    req.auth!.fullName,
    notes ? String(notes) : null
  );
  res.status(201).json({ id });
});

export default router;
