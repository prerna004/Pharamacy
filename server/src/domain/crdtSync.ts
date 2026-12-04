import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export interface SyncEventInput {
  id?: string;
  terminalId: string;
  hlcTimestamp: string;
  seq: number;
  eventType: 'SALE_CREATED' | 'STOCK_ADJUSTED' | 'RX_VERIFIED';
  entityId: string;
  payload: Record<string, unknown>;
}

export interface SyncApplyResult {
  terminalId: string;
  seq: number;
  status: 'APPLIED' | 'DUPLICATE_IGNORED' | 'CONFLICT';
  conflictReason?: string;
}

/**
 * Compares two HLC strings lexicographically (ISO-millis:counter:nodeId).
 */
export function compareHlc(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Processes offline CRDT delta-sync events without naive Last-Write-Wins overwrites.
 * - Duplicate `(store_id, terminal_id, seq)` events are idempotently ignored.
 * - Stock conflicts on batches with insufficient remaining stock record an explicit
 *   `CONFLICT` audit state for operator reconciliation rather than dropping or corrupting stock.
 */
export function applySyncEvents(
  db: DatabaseSync,
  organizationId: string,
  storeId: string,
  events: SyncEventInput[]
): SyncApplyResult[] {
  const ordered = [...events].sort((a, b) => compareHlc(a.hlcTimestamp, b.hlcTimestamp) || a.seq - b.seq);
  const results: SyncApplyResult[] = [];

  for (const ev of ordered) {
    const existing = db
      .prepare(
        `SELECT id, status FROM sync_events WHERE store_id = ? AND terminal_id = ? AND seq = ?`
      )
      .get(storeId, ev.terminalId, ev.seq) as { id: string; status: string } | undefined;

    if (existing) {
      results.push({ terminalId: ev.terminalId, seq: ev.seq, status: 'DUPLICATE_IGNORED' });
      continue;
    }

    let status: 'APPLIED' | 'CONFLICT' = 'APPLIED';
    let conflictReason: string | undefined;

    if (ev.eventType === 'SALE_CREATED') {
      const items = (ev.payload.items as Array<{ batchId: string; baseUnits: number }> | undefined) ?? [];
      for (const item of items) {
        const batch = db
          .prepare(`SELECT available_base_units, status FROM batches WHERE id = ? AND store_id = ?`)
          .get(item.batchId, storeId) as { available_base_units: number; status: string } | undefined;
        if (!batch) {
          status = 'CONFLICT';
          conflictReason = `Batch ${item.batchId} not found on server`;
          break;
        }
        if (batch.status === 'RECALLED' || batch.status === 'QUARANTINED') {
          status = 'CONFLICT';
          conflictReason = `Batch ${item.batchId} was marked ${batch.status} while terminal was offline`;
          break;
        }
        if (batch.available_base_units < item.baseUnits) {
          status = 'CONFLICT';
          conflictReason = `Insufficient stock on batch ${item.batchId}: available ${batch.available_base_units}, offline sold ${item.baseUnits}`;
          break;
        }
      }

      if (status === 'APPLIED') {
        for (const item of items) {
          db.prepare(
            `UPDATE batches SET available_base_units = available_base_units - ? WHERE id = ? AND store_id = ?`
          ).run(item.baseUnits, item.batchId, storeId);
        }
      }
    }

    db.prepare(
      `INSERT INTO sync_events
        (id, organization_id, store_id, terminal_id, hlc_timestamp, seq, event_type, entity_id, payload_json, status, conflict_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      ev.id ?? crypto.randomUUID(),
      organizationId,
      storeId,
      ev.terminalId,
      ev.hlcTimestamp,
      ev.seq,
      ev.eventType,
      ev.entityId,
      JSON.stringify(ev.payload),
      status,
      conflictReason ?? null
    );

    results.push({
      terminalId: ev.terminalId,
      seq: ev.seq,
      status,
      conflictReason,
    });
  }

  return results;
}
