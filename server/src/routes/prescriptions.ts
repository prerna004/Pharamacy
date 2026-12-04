import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { buildMultilingualLabels, processPrescriptionOcr } from '../ai/ocrEngine.js';
import { getDb } from '../db/connection.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';
import { decryptPII, encryptPII } from '../security/crypto.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${file.mimetype}. Upload PNG, JPEG, WebP, or PDF.`));
    }
  },
});

router.get('/', requireAuth, requirePermission('rx:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.*, u.full_name AS verified_by_name
       FROM prescriptions p
       LEFT JOIN users u ON u.id = p.verified_by
       WHERE p.store_id = ? AND p.organization_id = ?
       ORDER BY p.created_at DESC LIMIT 60`
    )
    .all(req.auth!.storeId, req.auth!.organizationId) as Array<Record<string, unknown>>;

  const prescriptions = rows.map((r) => ({
    id: r.id,
    patientId: r.patient_id,
    doctorId: r.doctor_id,
    doctorName: r.doctor_name_snapshot,
    doctorRegNo: r.doctor_reg_snapshot,
    patientName: r.patient_name_snapshot_enc ? decryptPII(String(r.patient_name_snapshot_enc)) : 'Walk-in Patient',
    rxDate: r.rx_date,
    imagePreviewDataUrl:
      r.image_data_enc && r.image_mime
        ? `data:${r.image_mime};base64,${decryptPII(String(r.image_data_enc))}`
        : null,
    items: JSON.parse(String(r.extracted_items_json ?? '[]')),
    overallConfidence: r.overall_confidence,
    status: r.status,
    verifiedByName: r.verified_by_name,
    verifiedAt: r.verified_at,
    counselingNotes: r.counseling_notes,
    createdAt: r.created_at,
  }));

  res.json({ prescriptions });
});

router.post('/ocr', requireAuth, requirePermission('rx:upload'), upload.single('file'), async (req, res) => {
  const rawTextHint = String(req.body?.rawTextHint ?? '');
  const patientId = req.body?.patientId ? String(req.body.patientId) : null;

  // Validate magic bytes when binary file is uploaded
  if (req.file) {
    const buf = req.file.buffer;
    const isPng = buf.slice(0, 4).toString('hex') === '89504e47';
    const isJpg = buf.slice(0, 2).toString('hex') === 'ffd8';
    const isPdf = buf.slice(0, 4).toString('utf8') === '%PDF';
    const isWebp = buf.slice(0, 4).toString('utf8') === 'RIFF';
    const isTxt = req.file.mimetype === 'text/plain';
    if (!isPng && !isJpg && !isPdf && !isWebp && !isTxt) {
      res.status(400).json({
        error: 'MALICIOUS_OR_CORRUPT_FILE',
        message: 'Uploaded file header does not match an allowed image or PDF format.',
      });
      return;
    }
  }

  const db = getDb();
  const ocrResult = await processPrescriptionOcr(db, req.auth!.organizationId, {
    rawTextHint,
    fileName: req.file?.originalname,
    mimeType: req.file?.mimetype,
  });

  const rxId = `rx-${crypto.randomUUID().slice(0, 10)}`;
  const encImage = req.file ? encryptPII(req.file.buffer.toString('base64')) : null;

  db.prepare(
    `INSERT INTO prescriptions (id, organization_id, store_id, patient_id, doctor_name_snapshot, doctor_reg_snapshot, patient_name_snapshot_enc, rx_date, image_data_enc, image_mime, ocr_raw_json, extracted_items_json, overall_confidence, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_REVIEW')`
  ).run(
    rxId,
    req.auth!.organizationId,
    req.auth!.storeId,
    patientId,
    ocrResult.doctorName || 'Pending Verification',
    ocrResult.doctorRegNo || 'PENDING',
    encryptPII(ocrResult.patientName || 'Patient'),
    ocrResult.rxDate,
    encImage,
    req.file?.mimetype ?? null,
    JSON.stringify({ warnings: ocrResult.warnings, providerMode: ocrResult.providerMode }),
    JSON.stringify(ocrResult.items),
    ocrResult.overallConfidence
  );

  writeAuditLog(db, {
    organizationId: req.auth!.organizationId,
    storeId: req.auth!.storeId,
    userId: req.auth!.userId,
    userRole: req.auth!.role,
    action: 'RX_OCR_EXTRACTED',
    entityType: 'PRESCRIPTION',
    entityId: rxId,
    details: { itemCount: ocrResult.items.length, confidence: ocrResult.overallConfidence },
  });

  res.status(201).json({
    id: rxId,
    status: 'PENDING_REVIEW',
    ...ocrResult,
  });
});

const manualRxSchema = z.object({
  patientId: z.string().nullable().optional(),
  patientName: z.string().min(2),
  doctorName: z.string().min(2),
  doctorRegNo: z.string().min(3),
  rxDate: z.string().min(8),
  items: z
    .array(
      z.object({
        matchedMedicineId: z.string().nullable().optional(),
        medicineName: z.string().min(2),
        strength: z.string().min(1),
        frequency: z.string().default('OD'),
        durationDays: z.number().int().positive().default(5),
        suggestedBaseUnits: z.number().int().positive(),
      })
    )
    .min(1),
});

router.post('/manual', requireAuth, requirePermission('rx:upload'), (req, res) => {
  const parsed = manualRxSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const d = parsed.data;
  const db = getDb();
  const rxId = `rx-${crypto.randomUUID().slice(0, 10)}`;
  const items = d.items.map((i) => ({
    rawText: `${i.medicineName} ${i.strength} ${i.frequency} x ${i.durationDays}d`,
    matchedMedicineId: i.matchedMedicineId ?? null,
    medicineName: i.medicineName,
    strength: i.strength,
    frequency: i.frequency,
    durationDays: i.durationDays,
    suggestedBaseUnits: i.suggestedBaseUnits,
    confidence: 1.0,
    uncertainFields: [],
    multilingualLabels: buildMultilingualLabels(i.medicineName, i.frequency, i.durationDays),
  }));

  db.prepare(
    `INSERT INTO prescriptions (id, organization_id, store_id, patient_id, doctor_name_snapshot, doctor_reg_snapshot, patient_name_snapshot_enc, rx_date, extracted_items_json, overall_confidence, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1.0, 'PENDING_REVIEW')`
  ).run(
    rxId,
    req.auth!.organizationId,
    req.auth!.storeId,
    d.patientId ?? null,
    d.doctorName,
    d.doctorRegNo,
    encryptPII(d.patientName),
    d.rxDate,
    JSON.stringify(items)
  );

  res.status(201).json({ id: rxId, status: 'PENDING_REVIEW', items });
});

const verifyRxSchema = z.object({
  decision: z.enum(['VERIFIED', 'REJECTED']),
  doctorName: z.string().min(2),
  doctorRegNo: z.string().min(3),
  patientName: z.string().min(2),
  counselingNotes: z.string().optional(),
  items: z.array(
    z.object({
      matchedMedicineId: z.string().nullable().optional(),
      medicineName: z.string().min(1),
      strength: z.string().min(1),
      frequency: z.string().min(1),
      durationDays: z.number().int().positive(),
      suggestedBaseUnits: z.number().int().positive(),
    })
  ),
});

router.post('/:id/verify', requireAuth, requirePermission('rx:verify'), (req, res) => {
  const parsed = verifyRxSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const d = parsed.data;
  const db = getDb();
  const rx = db
    .prepare(`SELECT id FROM prescriptions WHERE id = ? AND store_id = ? AND organization_id = ?`)
    .get(String(req.params.id), req.auth!.storeId, req.auth!.organizationId);

  if (!rx) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Prescription not found.' });
    return;
  }

  const updatedItems = d.items.map((i) => ({
    ...i,
    confidence: 1.0,
    uncertainFields: [],
    multilingualLabels: buildMultilingualLabels(i.medicineName, i.frequency, i.durationDays),
  }));

  db.prepare(
    `UPDATE prescriptions
     SET status = ?,
         doctor_name_snapshot = ?,
         doctor_reg_snapshot = ?,
         patient_name_snapshot_enc = ?,
         extracted_items_json = ?,
         overall_confidence = 1.0,
         verified_by = ?,
         verified_at = datetime('now'),
         counseling_notes = ?
     WHERE id = ?`
  ).run(
    d.decision,
    d.doctorName,
    d.doctorRegNo,
    encryptPII(d.patientName),
    JSON.stringify(updatedItems),
    req.auth!.userId,
    d.counselingNotes ?? null,
    String(req.params.id)
  );

  writeAuditLog(db, {
    organizationId: req.auth!.organizationId,
    storeId: req.auth!.storeId,
    userId: req.auth!.userId,
    userRole: req.auth!.role,
    action: `RX_${d.decision}`,
    entityType: 'PRESCRIPTION',
    entityId: String(req.params.id),
    details: { doctorRegNo: d.doctorRegNo, itemCount: updatedItems.length },
  });

  res.json({ id: String(req.params.id), status: d.decision, items: updatedItems });
});

export default router;
