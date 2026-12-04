import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';
import { decryptPII, encryptPII } from '../security/crypto.js';

const router = Router();

function hashPhone(phone: string): string {
  return crypto.createHash('sha256').update(phone.replace(/[^\d]/g, '')).digest('hex');
}

function presentPatient(row: Record<string, unknown>) {
  return {
    id: row.id,
    uhid: row.uhid,
    fullName: decryptPII(String(row.full_name_enc)),
    phone: decryptPII(String(row.phone_enc)),
    address: row.address_enc ? decryptPII(String(row.address_enc)) : '',
    idProof: row.id_proof_enc ? decryptPII(String(row.id_proof_enc)) : '',
    ageYears: row.age_years,
    weightKg: row.weight_kg,
    sex: row.sex,
    isPregnant: Boolean(row.is_pregnant),
    egfr: row.egfr,
    allergies: JSON.parse(String(row.allergies_json ?? '[]')) as string[],
    chronicConditions: JSON.parse(String(row.chronic_conditions_json ?? '[]')) as string[],
    khataBalancePaise: row.khata_balance_paise,
    whatsappOptIn: Boolean(row.whatsapp_opt_in),
    refillConsent: Boolean(row.refill_consent),
  };
}

router.get('/', requireAuth, requirePermission('patients:read'), (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase();
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM patients WHERE organization_id = ? ORDER BY created_at DESC LIMIT 100`)
    .all(req.auth!.organizationId) as Array<Record<string, unknown>>;

  let patients = rows.map(presentPatient);
  if (q) {
    patients = patients.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        String(p.uhid).toLowerCase().includes(q) ||
        p.phone.includes(q)
    );
  }
  res.json({ patients });
});

router.get('/portal/me', requireAuth, requirePermission('patient:portal'), (req, res) => {
  const db = getDb();
  if (!req.auth!.patientId) {
    res.status(404).json({ error: 'NO_PATIENT_PROFILE', message: 'No patient profile linked to this account.' });
    return;
  }
  const p = db
    .prepare(`SELECT * FROM patients WHERE id = ? AND organization_id = ?`)
    .get(req.auth!.patientId, req.auth!.organizationId) as Record<string, unknown> | undefined;
  if (!p) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Patient profile not found.' });
    return;
  }

  const purchases = db
    .prepare(
      `SELECT s.id, s.invoice_no, s.total_paise, s.created_at,
              GROUP_CONCAT(m.brand_name || ' (' || si.base_units_deducted || ')', ', ') AS items_summary
       FROM sales s
       JOIN sale_items si ON si.sale_id = s.id
       JOIN medicines m ON m.id = si.medicine_id
       WHERE s.patient_id = ?
       GROUP BY s.id
       ORDER BY s.created_at DESC LIMIT 20`
    )
    .all(req.auth!.patientId);

  const deliveries = db
    .prepare(`SELECT id, status, eta_minutes, otp_code, updated_at FROM deliveries WHERE patient_id = ? ORDER BY created_at DESC`)
    .all(req.auth!.patientId);

  res.json({ patient: presentPatient(p), purchases, deliveries });
});

const createPatientSchema = z.object({
  fullName: z.string().min(2),
  phone: z.string().min(8),
  address: z.string().optional(),
  idProof: z.string().optional(),
  ageYears: z.number().int().min(0).max(125).optional(),
  weightKg: z.number().positive().max(300).optional(),
  sex: z.enum(['M', 'F', 'O']).optional(),
  isPregnant: z.boolean().default(false),
  egfr: z.number().min(5).max(150).default(90),
  allergies: z.array(z.string()).default([]),
  chronicConditions: z.array(z.string()).default([]),
  whatsappOptIn: z.boolean().default(false),
  refillConsent: z.boolean().default(false),
});

router.post('/', requireAuth, requirePermission('patients:write'), (req, res) => {
  const parsed = createPatientSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const d = parsed.data;
  const db = getDb();
  const id = `pat-${crypto.randomUUID().slice(0, 8)}`;
  const uhid = `UHID-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;

  db.prepare(
    `INSERT INTO patients (id, organization_id, uhid, full_name_enc, phone_enc, phone_hash, address_enc, id_proof_enc, age_years, weight_kg, sex, is_pregnant, egfr, allergies_json, chronic_conditions_json, whatsapp_opt_in, refill_consent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.auth!.organizationId,
    uhid,
    encryptPII(d.fullName),
    encryptPII(d.phone),
    hashPhone(d.phone),
    d.address ? encryptPII(d.address) : null,
    d.idProof ? encryptPII(d.idProof) : null,
    d.ageYears ?? null,
    d.weightKg ?? null,
    d.sex ?? null,
    d.isPregnant ? 1 : 0,
    d.egfr,
    JSON.stringify(d.allergies),
    JSON.stringify(d.chronicConditions),
    d.whatsappOptIn ? 1 : 0,
    d.refillConsent ? 1 : 0
  );

  writeAuditLog(db, {
    organizationId: req.auth!.organizationId,
    storeId: req.auth!.storeId,
    userId: req.auth!.userId,
    userRole: req.auth!.role,
    action: 'PATIENT_CREATED',
    entityType: 'PATIENT',
    entityId: id,
    details: { uhid },
  });

  const row = db.prepare(`SELECT * FROM patients WHERE id = ?`).get(id) as Record<string, unknown>;
  res.status(201).json({ patient: presentPatient(row) });
});

router.patch('/:id/consent', requireAuth, requirePermission('patients:write', 'patient:portal'), (req, res) => {
  const whatsappOptIn = Boolean(req.body?.whatsappOptIn);
  const refillConsent = Boolean(req.body?.refillConsent);
  const db = getDb();

  if (req.auth!.role === 'PATIENT' && req.auth!.patientId !== String(req.params.id)) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'You can only update your own consent preferences.' });
    return;
  }

  db.prepare(
    `UPDATE patients SET whatsapp_opt_in = ?, refill_consent = ? WHERE id = ? AND organization_id = ?`
  ).run(whatsappOptIn ? 1 : 0, refillConsent ? 1 : 0, String(req.params.id), req.auth!.organizationId);

  res.json({ id: String(req.params.id), whatsappOptIn, refillConsent });
});

// Delivery personnel workflow
router.get('/deliveries', requireAuth, requirePermission('delivery:read', 'patients:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT d.*, p.uhid, p.full_name_enc, p.phone_enc, s.invoice_no, s.total_paise
       FROM deliveries d
       LEFT JOIN patients p ON p.id = d.patient_id
       LEFT JOIN sales s ON s.id = d.sale_id
       WHERE d.organization_id = ? AND d.store_id = ?
       ORDER BY d.created_at DESC`
    )
    .all(req.auth!.organizationId, req.auth!.storeId) as Array<Record<string, unknown>>;

  const deliveries = rows.map((r) => ({
    id: r.id,
    invoiceNo: r.invoice_no,
    totalPaise: r.total_paise,
    uhid: r.uhid,
    patientName: r.full_name_enc ? decryptPII(String(r.full_name_enc)) : 'Customer',
    phone: r.phone_enc ? decryptPII(String(r.phone_enc)) : '',
    address: decryptPII(String(r.address_enc)),
    status: r.status,
    etaMinutes: r.eta_minutes,
    otpCode: r.otp_code,
    updatedAt: r.updated_at,
  }));

  res.json({ deliveries });
});

router.patch('/deliveries/:id', requireAuth, requirePermission('delivery:update'), (req, res) => {
  const status = String(req.body?.status ?? '');
  const otp = String(req.body?.otpCode ?? '');
  if (!['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED'].includes(status)) {
    res.status(400).json({ error: 'INVALID_STATUS', message: 'Invalid delivery status.' });
    return;
  }
  const db = getDb();
  const row = db
    .prepare(`SELECT otp_code FROM deliveries WHERE id = ? AND organization_id = ?`)
    .get(String(req.params.id), req.auth!.organizationId) as { otp_code: string | null } | undefined;
  if (!row) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Delivery not found.' });
    return;
  }
  if (status === 'DELIVERED' && row.otp_code && otp !== row.otp_code) {
    res.status(422).json({ error: 'OTP_MISMATCH', message: 'Customer delivery OTP does not match.' });
    return;
  }
  db.prepare(`UPDATE deliveries SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, String(req.params.id));
  res.json({ id: String(req.params.id), status });
});

export default router;
