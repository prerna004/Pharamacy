import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/connection.js';
import { requireAuth, requirePermission } from '../security/auth.js';
import { decryptPII } from '../security/crypto.js';

const router = Router();

/**
 * HL7 FHIR R4 CapabilityStatement for HIS / EMR Interoperability
 */
router.get('/metadata', (_req, res) => {
  res.json({
    resourceType: 'CapabilityStatement',
    status: 'active',
    date: new Date().toISOString(),
    kind: 'instance',
    fhirVersion: '4.0.1',
    format: ['json'],
    rest: [
      {
        mode: 'server',
        resource: [
          { type: 'Patient', interaction: [{ code: 'read' }, { code: 'search-type' }] },
          { type: 'MedicationRequest', interaction: [{ code: 'read' }, { code: 'create' }, { code: 'search-type' }] },
          { type: 'MedicationDispense', interaction: [{ code: 'search-type' }] },
          { type: 'MedicationAdministration', interaction: [{ code: 'search-type' }] },
        ],
      },
    ],
  });
});

router.get('/Patient', requireAuth, requirePermission('hospital:read', 'patients:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM patients WHERE organization_id = ? LIMIT 50`)
    .all(req.auth!.organizationId) as Array<Record<string, unknown>>;

  res.json({
    resourceType: 'Bundle',
    type: 'searchset',
    total: rows.length,
    entry: rows.map((p) => ({
      resource: {
        resourceType: 'Patient',
        id: p.id,
        identifier: [{ system: 'urn:pharmaos:uhid', value: p.uhid }],
        name: [{ text: decryptPII(String(p.full_name_enc)) }],
        gender: p.sex === 'M' ? 'male' : p.sex === 'F' ? 'female' : 'other',
      },
    })),
  });
});

router.get('/MedicationRequest', requireAuth, requirePermission('hospital:read'), (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT o.*, m.brand_name, m.salt_composition, m.strength, d.full_name AS doctor_name
       FROM medication_orders o
       JOIN medicines m ON m.id = o.medicine_id
       JOIN doctors d ON d.id = o.doctor_id
       WHERE o.store_id = ? AND o.organization_id = ?
       ORDER BY o.created_at DESC LIMIT 50`
    )
    .all(req.auth!.storeId, req.auth!.organizationId) as Array<Record<string, unknown>>;

  res.json({
    resourceType: 'Bundle',
    type: 'searchset',
    total: rows.length,
    entry: rows.map((o) => ({
      resource: {
        resourceType: 'MedicationRequest',
        id: o.id,
        status: o.status === 'CANCELLED' ? 'cancelled' : o.status === 'ADMINISTERED' ? 'completed' : 'active',
        intent: 'order',
        medicationCodeableConcept: {
          text: `${o.brand_name} (${o.salt_composition} ${o.strength})`,
        },
        subject: { reference: `Patient/${o.patient_id}` },
        requester: { display: String(o.doctor_name) },
        dosageInstruction: [{ text: `${o.dose_text} ${o.route} ${o.frequency}` }],
      },
    })),
  });
});

router.post('/MedicationRequest', requireAuth, requirePermission('hospital:order'), (req, res) => {
  const body = req.body ?? {};
  const admissionId = String(body.admissionId ?? '');
  const medicineId = String(body.medicineId ?? '');
  const doseText = String(body.dosageInstruction?.[0]?.text ?? body.doseText ?? '1 unit');
  const totalBaseUnits = Number(body.dispenseRequest?.quantity?.value ?? body.totalBaseUnits ?? 1);

  if (!admissionId || !medicineId) {
    res.status(400).json({
      resourceType: 'OperationOutcome',
      issue: [{ severity: 'error', code: 'required', diagnostics: 'admissionId and medicineId are required.' }],
    });
    return;
  }

  const db = getDb();
  const adm = db
    .prepare(`SELECT id, patient_id, attending_doctor_id FROM hospital_admissions WHERE id = ? AND store_id = ? AND status = 'ADMITTED'`)
    .get(admissionId, req.auth!.storeId) as { id: string; patient_id: string; attending_doctor_id: string } | undefined;

  if (!adm) {
    res.status(422).json({
      resourceType: 'OperationOutcome',
      issue: [{ severity: 'error', code: 'business-rule', diagnostics: 'Active admission not found.' }],
    });
    return;
  }

  const id = `ord-fhir-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO medication_orders (id, organization_id, store_id, admission_id, patient_id, doctor_id, medicine_id, dose_text, route, frequency, total_base_units, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ORAL', 'OD', ?, 'PRESCRIBED')`
  ).run(id, req.auth!.organizationId, req.auth!.storeId, adm.id, adm.patient_id, adm.attending_doctor_id, medicineId, doseText, Math.max(1, Math.round(totalBaseUnits)));

  res.status(201).json({
    resourceType: 'MedicationRequest',
    id,
    status: 'active',
    intent: 'order',
  });
});

export default router;
