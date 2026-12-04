import { Router } from 'express';

const router = Router();

export const OPENAPI_SPEC = {
  openapi: '3.1.0',
  info: {
    title: 'PharmaOS Stage 4 — Retail Pharmacy & Hospital Dispensary OS API',
    version: '1.0.0',
    description:
      'REST + HL7 FHIR R4 API for high-velocity retail POS, Indian Schedule H/H1/X/NDPS registers, Schedule H2 VRS anti-counterfeit verification, U.S.-grade clinical DDI screening, Hospital IPD/OPD eMAR, TPA/PM-JAY claims, Autonomous AI Agents, and CRDT offline synchronization.',
  },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': { get: { summary: 'System health & DB status', responses: { '200': { description: 'OK' } } } },
    '/auth/login': { post: { summary: 'Authenticate user & issue scoped JWT session', security: [], responses: { '200': { description: 'JWT + permissions' } } } },
    '/catalog/search': { get: { summary: 'Sub-150ms barcode, GS1 DataMatrix & salt/brand search', responses: { '200': { description: 'Search results with FEFO batches' } } } },
    '/catalog/{id}/substitutes': { get: { summary: 'Exact salt/strength bioequivalent & Jan Aushadhi substitutes', responses: { '200': { description: 'Substitutes list' } } } },
    '/pos/screen': { post: { summary: 'Deterministic clinical DDI, allergy, DPCO, statutory & GST pre-checkout screening', responses: { '200': { description: 'Screening & totals' } } } },
    '/pos/checkout': { post: { summary: 'Idempotent atomic retail checkout with FEFO stock deduction & split payments', responses: { '201': { description: 'Invoice created' } } } },
    '/pos/returns': { post: { summary: 'Partial/full sales return with automatic recalled/expired quarantine', responses: { '201': { description: 'Return processed' } } } },
    '/purchases/inward-qr-asn': { post: { summary: 'High-speed QR/ASN 100-line distributor invoice inwarding (<30s)', responses: { '201': { description: 'Inward summary' } } } },
    '/prescriptions/ocr': { post: { summary: 'Prescription upload & AI/local OCR extraction for pharmacist verification', responses: { '201': { description: 'Extracted Rx' } } } },
    '/compliance/vrs/verify': { post: { summary: 'Schedule H2 2D DataMatrix GS1 parser & Stage 2 VRS verification', responses: { '200': { description: 'Verification status' } } } },
    '/compliance/registers': { get: { summary: 'Inspection-ready Schedule H/H1/X/NDPS statutory registers', responses: { '200': { description: 'Register entries' } } } },
    '/hospital/orders/{id}/dispense': { post: { summary: 'Hospital IPD unit-dose kit dispensing', responses: { '200': { description: 'Dispensed status' } } } },
    '/hospital/emar/administer': { post: { summary: 'Bedside 5-rights barcode eMAR administration', responses: { '201': { description: 'Administered' } } } },
    '/fhir/metadata': { get: { summary: 'HL7 FHIR R4 CapabilityStatement', security: [], responses: { '200': { description: 'CapabilityStatement' } } } },
    '/fhir/MedicationRequest': { get: { summary: 'FHIR R4 MedicationRequest search bundle' }, post: { summary: 'Create inpatient medication order via FHIR' } },
    '/insurance/claims': { get: { summary: 'List TPA/PM-JAY/CGHS/ECHS claims' }, post: { summary: 'Create split-payable insurance claim' } },
    '/agents/run': { post: { summary: 'Run Autonomous Procurement, 120-Day Near-Expiry & Chronic Refill agents' } },
    '/agents/copilot/ask': { post: { summary: 'Contextual operational AI Q&A grounded in store DB' } },
    '/sync/push': { post: { summary: 'Conflict-aware CRDT delta-sync push for offline POS terminals' } },
  },
};

router.get('/openapi.json', (_req, res) => {
  res.json(OPENAPI_SPEC);
});

router.get('/docs', (_req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>PharmaOS Stage 4 — API Reference</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 960px; margin: 40px auto; padding: 0 20px; color: #0f172a; background: #f8fafc; }
    h1 { color: #0f766e; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin-bottom: 12px; }
    code { background: #f1f5f9; padding: 2px 6px; border-radius: 4px; font-size: 13px; }
  </style>
</head>
<body>
  <h1>PharmaOS Stage 4 — OpenAPI 3.1 Reference</h1>
  <p>Machine-readable schema: <a href="/api/v1/openapi.json"><code>/api/v1/openapi.json</code></a></p>
  <p>HL7 FHIR R4 CapabilityStatement: <a href="/api/v1/fhir/metadata"><code>/api/v1/fhir/metadata</code></a></p>
  ${Object.entries(OPENAPI_SPEC.paths)
    .map(
      ([path, methods]) =>
        `<div class="card"><strong><code>${path}</code></strong><ul>${Object.entries(methods)
          .map(([m, info]) => `<li><code>${m.toUpperCase()}</code> — ${(info as { summary?: string }).summary ?? ''}</li>`)
          .join('')}</ul></div>`
    )
    .join('')}
</body>
</html>`);
});

export default router;
