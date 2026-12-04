import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { parseGs1DataMatrix } from '../domain/statutory.js';
import { verifyScheduleH2Vrs } from '../integrations/adapters.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';
import { decryptPII } from '../security/crypto.js';

const router = Router();

router.get('/registers', requireAuth, requirePermission('compliance:read'), (req, res) => {
  const schedule = String(req.query.schedule ?? 'ALL');
  const db = getDb();

  const whereSched = ['H', 'H1', 'X', 'NDPS'].includes(schedule) ? `AND schedule_class = '${schedule}'` : '';
  const rows = db
    .prepare(
      `SELECT * FROM statutory_registers
       WHERE store_id = ? AND organization_id = ? ${whereSched}
       ORDER BY dispensed_at DESC LIMIT 200`
    )
    .all(req.auth!.storeId, req.auth!.organizationId) as Array<Record<string, unknown>>;

  const entries = rows.map((r) => ({
    id: r.id,
    saleId: r.sale_id,
    scheduleClass: r.schedule_class,
    medicineName: r.medicine_name,
    batchNo: r.batch_no,
    quantityBaseUnits: r.quantity_base_units,
    doctorName: r.doctor_name,
    doctorRegNo: r.doctor_reg_no,
    patientName: decryptPII(String(r.patient_name_enc)),
    patientAddress: decryptPII(String(r.patient_address_enc)),
    patientIdProof: decryptPII(String(r.patient_id_proof_enc)),
    prescriptionId: r.prescription_id,
    dispensedBy: r.dispensed_by,
    dispensedAt: r.dispensed_at,
    amendmentNote: r.amendment_note,
    amendedBy: r.amended_by,
    amendedAt: r.amended_at,
  }));

  res.json({ entries });
});

router.post('/registers/:id/amend', requireAuth, requirePermission('compliance:amend'), (req, res) => {
  const note = String(req.body?.amendmentNote ?? '').trim();
  if (note.length < 5) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Amendment note must be at least 5 characters.' });
    return;
  }

  const db = getDb();
  const existing = db
    .prepare(`SELECT id FROM statutory_registers WHERE id = ? AND store_id = ? AND organization_id = ?`)
    .get(String(req.params.id), req.auth!.storeId, req.auth!.organizationId);

  if (!existing) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Statutory register entry not found.' });
    return;
  }

  db.prepare(
    `UPDATE statutory_registers
     SET amendment_note = ?, amended_by = ?, amended_at = datetime('now')
     WHERE id = ?`
  ).run(note, req.auth!.fullName, String(req.params.id));

  writeAuditLog(db, {
    organizationId: req.auth!.organizationId,
    storeId: req.auth!.storeId,
    userId: req.auth!.userId,
    userRole: req.auth!.role,
    action: 'STATUTORY_REGISTER_AMENDED',
    entityType: 'STATUTORY_REGISTER',
    entityId: String(req.params.id),
    details: { amendmentNote: note },
  });

  res.json({ id: String(req.params.id), amendmentNote: note });
});

const vrsSchema = z.object({
  qrPayload: z.string().min(6),
});

router.post('/vrs/verify', requireAuth, requirePermission('catalog:read'), async (req, res) => {
  const parsed = vrsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Provide a valid 2D DataMatrix QR string.' });
    return;
  }

  const parsedGs1 = parseGs1DataMatrix(parsed.data.qrPayload);
  if (!parsedGs1.isValidGs1 || !parsedGs1.gtin || !parsedGs1.batchNo) {
    res.status(422).json({
      error: 'INVALID_GS1_DATAMATRIX',
      message: 'Could not extract GTIN (01) and Batch (10) from scanned 2D DataMatrix payload.',
      parsedGs1,
    });
    return;
  }

  const db = getDb();
  const verification = await verifyScheduleH2Vrs(db, req.auth!.organizationId, req.auth!.storeId, {
    gtin: parsedGs1.gtin,
    batchNo: parsedGs1.batchNo,
    serialNo: parsedGs1.serialNo,
  });

  res.json({ parsedGs1, verification });
});

router.get('/dpco-check', requireAuth, requirePermission('compliance:read'), (req, res) => {
  const db = getDb();
  const breaches = db
    .prepare(
      `SELECT b.id AS batch_id, b.batch_no, b.mrp_paise, m.brand_name, m.nppa_ceiling_paise
       FROM batches b
       JOIN medicines m ON m.id = b.medicine_id
       WHERE b.store_id = ? AND m.nppa_ceiling_paise IS NOT NULL AND b.mrp_paise > m.nppa_ceiling_paise`
    )
    .all(req.auth!.storeId);
  res.json({ breaches });
});

export default router;
