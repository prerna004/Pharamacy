import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';
import { decryptPII } from '../security/crypto.js';

const router = Router();

router.get('/policies', requireAuth, requirePermission('insurance:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT ip.*, p.uhid, p.full_name_enc
       FROM insurance_policies ip
       JOIN patients p ON p.id = ip.patient_id
       WHERE ip.organization_id = ?
       ORDER BY ip.valid_to DESC`
    )
    .all(req.auth!.organizationId) as Array<Record<string, unknown>>;

  const today = new Date().toISOString().slice(0, 10);
  const policies = rows.map((r) => ({
    ...r,
    patientName: decryptPII(String(r.full_name_enc)),
    isExpired: String(r.valid_to) < today,
  }));
  res.json({ policies });
});

router.get('/claims', requireAuth, requirePermission('insurance:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.*, ip.insurer_name, ip.policy_no, ip.member_id, p.uhid, p.full_name_enc
       FROM insurance_claims c
       JOIN insurance_policies ip ON ip.id = c.policy_id
       JOIN patients p ON p.id = c.patient_id
       WHERE c.store_id = ? AND c.organization_id = ?
       ORDER BY c.updated_at DESC`
    )
    .all(req.auth!.storeId, req.auth!.organizationId) as Array<Record<string, unknown>>;

  const claims = rows.map((r) => ({
    ...r,
    patientName: decryptPII(String(r.full_name_enc)),
    documents: JSON.parse(String(r.documents_json ?? '[]')),
  }));
  res.json({ claims });
});

const createClaimSchema = z.object({
  policyId: z.string().min(1),
  claimedPaise: z.number().int().positive(),
  admissionId: z.string().optional(),
  saleId: z.string().optional(),
  preauthNo: z.string().optional(),
  documents: z.array(z.string()).default([]),
});

router.post('/claims', requireAuth, requirePermission('insurance:manage'), (req, res) => {
  const parsed = createClaimSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const d = parsed.data;
  const db = getDb();
  const policy = db
    .prepare(`SELECT * FROM insurance_policies WHERE id = ? AND organization_id = ?`)
    .get(d.policyId, req.auth!.organizationId) as Record<string, unknown> | undefined;

  if (!policy) {
    res.status(404).json({ error: 'POLICY_NOT_FOUND', message: 'Insurance policy not found.' });
    return;
  }

  const today = new Date().toISOString().slice(0, 10);
  if (policy.status !== 'ACTIVE' || String(policy.valid_to) < today) {
    res.status(422).json({
      error: 'POLICY_EXPIRED',
      message: `Policy ${policy.policy_no} expired on ${policy.valid_to} or is suspended.`,
    });
    return;
  }

  const copayBps = Number(policy.copay_bps ?? 0);
  const patientPayablePaise = Math.round((d.claimedPaise * copayBps) / 10000);
  const insurerPayablePaise = d.claimedPaise - patientPayablePaise;

  const id = `clm-${crypto.randomUUID().slice(0, 8)}`;
  const claimNo = `CLM-${policy.scheme_type}-${Date.now().toString().slice(-5)}`;
  const status = d.preauthNo ? 'SUBMITTED' : 'PREAUTH_PENDING';

  db.prepare(
    `INSERT INTO insurance_claims (id, organization_id, store_id, policy_id, patient_id, sale_id, admission_id, claim_no, scheme_type, preauth_no, claimed_paise, approved_paise, patient_payable_paise, insurer_payable_paise, status, documents_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
  ).run(
    id,
    req.auth!.organizationId,
    req.auth!.storeId,
    d.policyId,
    String(policy.patient_id),
    d.saleId ?? null,
    d.admissionId ?? null,
    claimNo,
    String(policy.scheme_type),
    d.preauthNo ?? null,
    d.claimedPaise,
    patientPayablePaise,
    insurerPayablePaise,
    status,
    JSON.stringify(d.documents)
  );

  writeAuditLog(db, {
    organizationId: req.auth!.organizationId,
    storeId: req.auth!.storeId,
    userId: req.auth!.userId,
    userRole: req.auth!.role,
    action: 'INSURANCE_CLAIM_CREATED',
    entityType: 'INSURANCE_CLAIM',
    entityId: id,
    details: { claimNo, scheme: policy.scheme_type, claimedPaise: d.claimedPaise },
  });

  res.status(201).json({ id, claimNo, status, patientPayablePaise, insurerPayablePaise });
});

router.post('/claims/:id/transition', requireAuth, requirePermission('insurance:manage'), (req, res) => {
  const { status, approvedPaise, rejectionReason, preauthNo } = req.body ?? {};
  const allowed = ['PREAUTH_PENDING', 'SUBMITTED', 'PARTIAL_APPROVED', 'APPROVED', 'REJECTED', 'SETTLED'];
  if (!allowed.includes(status)) {
    res.status(400).json({ error: 'INVALID_STATUS', message: 'Invalid claim transition status.' });
    return;
  }

  const db = getDb();
  const claim = db
    .prepare(`SELECT * FROM insurance_claims WHERE id = ? AND organization_id = ?`)
    .get(String(req.params.id), req.auth!.organizationId) as Record<string, unknown> | undefined;

  if (!claim) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Claim not found.' });
    return;
  }

  const claimed = Number(claim.claimed_paise);
  const nextApproved =
    typeof approvedPaise === 'number' && approvedPaise >= 0 ? Math.min(claimed, approvedPaise) : Number(claim.approved_paise);
  const nextInsurerPayable = status === 'APPROVED' || status === 'PARTIAL_APPROVED' ? nextApproved : Number(claim.insurer_payable_paise);
  const nextPatientPayable = claimed - nextInsurerPayable;

  db.prepare(
    `UPDATE insurance_claims
     SET status = ?,
         approved_paise = ?,
         insurer_payable_paise = ?,
         patient_payable_paise = ?,
         rejection_reason = ?,
         preauth_no = COALESCE(?, preauth_no),
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    status,
    nextApproved,
    nextInsurerPayable,
    nextPatientPayable,
    rejectionReason ?? null,
    preauthNo ?? null,
    String(req.params.id)
  );

  res.json({ id: String(req.params.id), status, approvedPaise: nextApproved, patientPayablePaise: nextPatientPayable });
});

router.get('/claims/:id/export', requireAuth, requirePermission('insurance:read'), (req, res) => {
  const db = getDb();
  const claim = db
    .prepare(
      `SELECT c.*, ip.insurer_name, ip.policy_no, ip.member_id, st.name AS store_name, st.gstin
       FROM insurance_claims c
       JOIN insurance_policies ip ON ip.id = c.policy_id
       JOIN stores st ON st.id = c.store_id
       WHERE c.id = ? AND c.organization_id = ?`
    )
    .get(String(req.params.id), req.auth!.organizationId) as Record<string, unknown> | undefined;

  if (!claim) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Claim not found.' });
    return;
  }

  res.json({
    format: `${claim.scheme_type}_NHCX_STRUCTURED_V1`,
    generatedAt: new Date().toISOString(),
    provider: { name: claim.store_name, gstin: claim.gstin },
    claim,
    disclaimer: 'Prepared for TPA/PM-JAY/CGHS/ECHS submission. Adjudication status reflects recorded payer updates only.',
  });
});

export default router;
