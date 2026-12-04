import crypto from 'node:crypto';
import { Router } from 'express';
import {
  answerOperationalQuestion,
  runChronicRefillAgent,
  runNearExpiryAgent,
  runProcurementAgent,
} from '../ai/agents.js';
import { getDb, withTransaction } from '../db/connection.js';
import { dispatchWhatsAppRefill } from '../integrations/adapters.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';
import { decryptPII } from '../security/crypto.js';

const router = Router();

router.get('/recommendations', requireAuth, requirePermission('agents:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM ai_recommendations
       WHERE store_id = ? AND organization_id = ?
       ORDER BY CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END, created_at DESC LIMIT 80`
    )
    .all(req.auth!.storeId, req.auth!.organizationId) as Array<Record<string, unknown>>;

  res.json({
    recommendations: rows.map((r) => ({
      ...r,
      payload: JSON.parse(String(r.payload_json ?? '{}')),
    })),
  });
});

router.post('/run', requireAuth, requirePermission('agents:run'), (req, res) => {
  const agentType = String(req.body?.agentType ?? 'ALL');
  const db = getDb();

  const proc =
    agentType === 'ALL' || agentType === 'PROCUREMENT'
      ? runProcurementAgent(db, req.auth!.organizationId, req.auth!.storeId)
      : { recommendationsCreated: 0, items: [] };

  const exp =
    agentType === 'ALL' || agentType === 'NEAR_EXPIRY'
      ? runNearExpiryAgent(db, req.auth!.organizationId, req.auth!.storeId)
      : { recommendationsCreated: 0, items: [] };

  const refill =
    agentType === 'ALL' || agentType === 'CHRONIC_REFILL'
      ? runChronicRefillAgent(db, req.auth!.organizationId, req.auth!.storeId)
      : { recommendationsCreated: 0, items: [] };

  writeAuditLog(db, {
    organizationId: req.auth!.organizationId,
    storeId: req.auth!.storeId,
    userId: req.auth!.userId,
    userRole: req.auth!.role,
    action: 'AI_AGENTS_EXECUTED',
    entityType: 'AI_AGENT',
    details: {
      agentType,
      procurement: proc.recommendationsCreated,
      nearExpiry: exp.recommendationsCreated,
      chronicRefill: refill.recommendationsCreated,
    },
  });

  res.json({
    totalCreated: proc.recommendationsCreated + exp.recommendationsCreated + refill.recommendationsCreated,
    procurement: proc,
    nearExpiry: exp,
    chronicRefill: refill,
  });
});

router.post('/recommendations/:id/approve', requireAuth, requirePermission('agents:approve'), async (req, res) => {
  const db = getDb();
  const rec = db
    .prepare(`SELECT * FROM ai_recommendations WHERE id = ? AND store_id = ? AND organization_id = ?`)
    .get(String(req.params.id), req.auth!.storeId, req.auth!.organizationId) as Record<string, unknown> | undefined;

  if (!rec) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Recommendation not found.' });
    return;
  }
  if (rec.status !== 'PENDING') {
    res.status(409).json({ error: 'ALREADY_PROCESSED', message: `Recommendation is already ${rec.status}.` });
    return;
  }

  const payload = JSON.parse(String(rec.payload_json ?? '{}')) as Record<string, unknown>;

  if (rec.agent_type === 'PROCUREMENT') {
    const poId = `po-${crypto.randomUUID().slice(0, 8)}`;
    const poNumber = `PO-AI-${Date.now().toString().slice(-5)}`;
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO purchase_orders (id, organization_id, store_id, distributor_id, po_number, status, source, total_paise, items_json, rationale, created_by, approved_by)
         VALUES (?, ?, ?, ?, ?, 'APPROVED', 'AI_PROCUREMENT', ?, ?, ?, ?, ?)`
      ).run(
        poId,
        req.auth!.organizationId,
        req.auth!.storeId,
        String(payload.distributorId),
        poNumber,
        Number(payload.totalPaise ?? 0),
        JSON.stringify(payload.lines ?? []),
        String(rec.summary),
        req.auth!.userId,
        req.auth!.userId
      );
      db.prepare(`UPDATE ai_recommendations SET status = 'EXECUTED' WHERE id = ?`).run(String(req.params.id));
    });
    res.json({ id: String(req.params.id), status: 'EXECUTED', generatedPoNumber: poNumber });
    return;
  }

  if (rec.agent_type === 'NEAR_EXPIRY') {
    const dnId = `dn-${crypto.randomUUID().slice(0, 8)}`;
    const dnNo = `DN-EXP-${Date.now().toString().slice(-5)}`;
    const distId = String(payload.distributorId || 'dist-01');
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO debit_notes (id, organization_id, store_id, distributor_id, debit_note_no, reason, total_paise, items_json, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'GENERATED')`
      ).run(
        dnId,
        req.auth!.organizationId,
        req.auth!.storeId,
        distId,
        dnNo,
        `120-day Near-Expiry Return (${payload.daysToExpiry}d remaining)`,
        Number(payload.valueAtRiskPaise ?? 0),
        JSON.stringify([payload])
      );
      db.prepare(`UPDATE ai_recommendations SET status = 'EXECUTED' WHERE id = ?`).run(String(req.params.id));
    });
    res.json({ id: String(req.params.id), status: 'EXECUTED', generatedDebitNoteNo: dnNo });
    return;
  }

  if (rec.agent_type === 'CHRONIC_REFILL') {
    const patient = db
      .prepare(`SELECT phone_enc, whatsapp_opt_in, refill_consent FROM patients WHERE id = ?`)
      .get(String(payload.patientId)) as
      | { phone_enc: string; whatsapp_opt_in: number; refill_consent: number }
      | undefined;

    if (!patient || !patient.refill_consent || !patient.whatsapp_opt_in) {
      res.status(422).json({
        error: 'CONSENT_REQUIRED',
        message: 'Patient has not opted into WhatsApp refill reminders.',
      });
      return;
    }

    const phone = decryptPII(patient.phone_enc);
    const dispatch = await dispatchWhatsAppRefill(db, req.auth!.organizationId, req.auth!.storeId, {
      phone,
      idempotencyKey: `wa-refill-${String(req.params.id)}`,
      message: `ArogyaCare Pharmacy Reminder: Your prescription for ${payload.brandName} is due for refill in ~${payload.daysRemaining} day(s). Reply YES for 1-tap home delivery.`,
    });

    db.prepare(`UPDATE ai_recommendations SET status = 'EXECUTED' WHERE id = ?`).run(String(req.params.id));
    res.json({ id: String(req.params.id), status: 'EXECUTED', whatsapp: dispatch });
    return;
  }

  res.status(400).json({ error: 'UNSUPPORTED_AGENT_TYPE' });
});

router.post('/recommendations/:id/dismiss', requireAuth, requirePermission('agents:approve'), (req, res) => {
  const db = getDb();
  db.prepare(`UPDATE ai_recommendations SET status = 'DISMISSED' WHERE id = ? AND store_id = ?`).run(
    String(req.params.id),
    req.auth!.storeId
  );
  res.json({ id: String(req.params.id), status: 'DISMISSED' });
});

router.post('/copilot/ask', requireAuth, requirePermission('agents:read'), async (req, res) => {
  const question = String(req.body?.question ?? '').trim();
  if (!question) {
    res.status(400).json({ error: 'EMPTY_QUESTION', message: 'Ask an operational question.' });
    return;
  }
  const db = getDb();
  const reply = await answerOperationalQuestion(db, req.auth!.organizationId, req.auth!.storeId, question);
  res.json(reply);
});

export default router;
