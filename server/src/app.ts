import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { getDb } from './db/connection.js';
import { initializeSchema } from './db/schema.js';
import { seedDatabaseIfEmpty } from './db/seed.js';
import { verifyHmac } from './security/crypto.js';

import agentsRouter from './routes/agents.js';
import authRouter from './routes/auth.js';
import catalogRouter from './routes/catalog.js';
import complianceRouter from './routes/compliance.js';
import dashboardRouter from './routes/dashboard.js';
import fhirRouter from './routes/fhir.js';
import hospitalRouter from './routes/hospital.js';
import insuranceRouter from './routes/insurance.js';
import inventoryRouter from './routes/inventory.js';
import onboardingRouter from './routes/onboarding.js';
import openapiRouter from './routes/openapi.js';
import patientsRouter from './routes/patients.js';
import posRouter from './routes/pos.js';
import prescriptionsRouter from './routes/prescriptions.js';
import purchasesRouter from './routes/purchases.js';
import syncRouter from './routes/sync.js';

// Simple in-memory sliding-window rate limiter per IP
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function createApp(options?: { skipSeed?: boolean }) {
  const db = getDb();
  initializeSchema(db);
  if (!options?.skipSeed) {
    seedDatabaseIfEmpty(db);
  }

  const app = express();
  app.use(
    helmet({
      contentSecurityPolicy: false, // Allows Vite/SPA assets and inline print styles cleanly
    })
  );
  app.use(cors());
  app.use(express.json({ limit: '4mb' }));

  app.use('/api', (req, res, next) => {
    const key = req.ip ?? 'local';
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > 600) {
      res.status(429).json({ error: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment.' });
      return;
    }
    next();
  });

  app.get('/api/v1/health', (_req, res) => {
    const row = getDb().prepare(`SELECT COUNT(*) AS stores FROM stores`).get() as { stores: number };
    res.json({
      status: 'ok',
      service: 'pharma-os-stage4',
      stores: row.stores,
      timestamp: new Date().toISOString(),
    });
  });

  // Webhook endpoint for Module 5 recall push / Payment callback with HMAC verification
  app.post('/api/v1/webhooks/control-tower', (req, res) => {
    const signature = String(req.headers['x-pharmaos-signature'] ?? '');
    const rawBody = JSON.stringify(req.body ?? {});
    if (!signature || !verifyHmac(rawBody, signature)) {
      res.status(401).json({ error: 'INVALID_WEBHOOK_SIGNATURE', message: 'HMAC signature verification failed.' });
      return;
    }
    const { batchNo, reason, organizationId } = req.body ?? {};
    if (batchNo && reason && organizationId) {
      const dbRef = getDb();
      const upd = dbRef
        .prepare(
          `UPDATE batches SET status = 'RECALLED', vrs_status = 'RECALLED', recall_reason = ?, quarantined_base_units = quarantined_base_units + available_base_units, available_base_units = 0
           WHERE organization_id = ? AND batch_no = ?`
        )
        .run(String(reason), String(organizationId), String(batchNo));
      dbRef
        .prepare(
          `INSERT INTO integration_events (id, organization_id, adapter_name, direction, status, http_status, payload_summary)
           VALUES (?, ?, 'MODULE5_WEBHOOK', 'INBOUND', 'SUCCESS', 200, ?)`
        )
        .run(crypto.randomUUID(), String(organizationId), `Instant recall webhook locked ${upd.changes} batch(es) for ${batchNo}`);
      res.json({ ok: true, lockedBatches: upd.changes });
      return;
    }
    res.status(400).json({ error: 'INVALID_PAYLOAD' });
  });

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1', onboardingRouter);
  app.use('/api/v1/catalog', catalogRouter);
  app.use('/api/v1/inventory', inventoryRouter);
  app.use('/api/v1/pos', posRouter);
  app.use('/api/v1/purchases', purchasesRouter);
  app.use('/api/v1/prescriptions', prescriptionsRouter);
  app.use('/api/v1/compliance', complianceRouter);
  app.use('/api/v1/patients', patientsRouter);
  app.use('/api/v1/hospital', hospitalRouter);
  app.use('/api/v1/fhir', fhirRouter);
  app.use('/api/v1/insurance', insuranceRouter);
  app.use('/api/v1/agents', agentsRouter);
  app.use('/api/v1/sync', syncRouter);
  app.use('/api/v1/dashboard', dashboardRouter);
  app.use('/api/v1', openapiRouter);

  // Serve built React frontend in production / Render / Electron
  const webDist = path.resolve(process.cwd(), '../web/dist');
  const altWebDist = path.resolve(process.cwd(), 'web/dist');
  const distDir = fs.existsSync(webDist) ? webDist : fs.existsSync(altWebDist) ? altWebDist : null;
  if (distDir) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Multer & global error handler
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: 'REQUEST_ERROR', message: err.message });
  });

  return app;
}
