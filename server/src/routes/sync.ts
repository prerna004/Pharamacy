import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { applySyncEvents } from '../domain/crdtSync.js';
import { requireAuth, requirePermission } from '../security/auth.js';

const router = Router();

const syncPushSchema = z.object({
  events: z
    .array(
      z.object({
        id: z.string().optional(),
        terminalId: z.string().min(1),
        hlcTimestamp: z.string().min(8),
        seq: z.number().int().nonnegative(),
        eventType: z.enum(['SALE_CREATED', 'STOCK_ADJUSTED', 'RX_VERIFIED']),
        entityId: z.string().min(1),
        payload: z.record(z.unknown()),
      })
    )
    .max(200),
});

router.post('/push', requireAuth, requirePermission('sync:use'), (req, res) => {
  const parsed = syncPushSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const db = getDb();
  const results = withTransaction(db, () =>
    applySyncEvents(db, req.auth!.organizationId, req.auth!.storeId, parsed.data.events)
  );

  const conflicts = results.filter((r) => r.status === 'CONFLICT').length;
  res.json({ processed: results.length, conflicts, results });
});

router.get('/events', requireAuth, requirePermission('sync:use'), (req, res) => {
  const db = getDb();
  const events = db
    .prepare(
      `SELECT * FROM sync_events WHERE store_id = ? AND organization_id = ?
       ORDER BY created_at DESC LIMIT 100`
    )
    .all(req.auth!.storeId, req.auth!.organizationId);
  res.json({ events });
});

router.post('/resolve/:id', requireAuth, requirePermission('inventory:adjust'), (req, res) => {
  const db = getDb();
  db.prepare(`UPDATE sync_events SET status = 'RESOLVED' WHERE id = ? AND store_id = ?`).run(
    String(req.params.id),
    req.auth!.storeId
  );
  res.json({ id: String(req.params.id), status: 'RESOLVED' });
});

export default router;
