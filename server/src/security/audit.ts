import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export interface AuditEntry {
  organizationId: string;
  storeId?: string | null;
  userId?: string | null;
  userRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}

export function writeAuditLog(db: DatabaseSync, entry: AuditEntry): void {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO audit_logs
      (id, organization_id, store_id, user_id, user_role, action, entity_type, entity_id, details_json, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    entry.organizationId,
    entry.storeId ?? null,
    entry.userId ?? null,
    entry.userRole ?? null,
    entry.action,
    entry.entityType,
    entry.entityId ?? null,
    entry.details ? JSON.stringify(entry.details) : null,
    entry.ipAddress ?? null
  );
}
