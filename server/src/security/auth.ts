import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';
import { hasPermission, Permission, Role } from './rbac.js';

export interface AuthContext {
  userId: string;
  organizationId: string;
  storeId: string;
  departmentId: string | null;
  role: Role;
  email: string;
  fullName: string;
  patientId: string | null;
  jti: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function issueSessionToken(
  user: {
    id: string;
    organization_id: string;
    default_store_id: string | null;
    department_id: string | null;
    role: Role;
    email: string;
    full_name: string;
    patient_id: string | null;
  },
  storeId: string
): { token: string; jti: string; expiresAt: string } {
  const db = getDb();
  const jti = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();

  db.prepare(
    `INSERT INTO sessions (id, user_id, store_id, token_jti, expires_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(sessionId, user.id, storeId, jti, expiresAt);

  const payload = {
    sub: user.id,
    orgId: user.organization_id,
    storeId,
    deptId: user.department_id,
    role: user.role,
    email: user.email,
    name: user.full_name,
    patientId: user.patient_id,
    jti,
  };

  const token = jwt.sign(payload, config.jwtSecret, { expiresIn: '12h' });
  return { token, jti, expiresAt };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) {
    res.status(401).json({
      error: 'AUTH_REQUIRED',
      message: 'Authentication required. Please sign in to continue.',
    });
    return;
  }

  try {
    const decoded = jwt.verify(token, config.jwtSecret) as {
      sub: string;
      orgId: string;
      storeId: string;
      deptId: string | null;
      role: Role;
      email: string;
      name: string;
      patientId: string | null;
      jti: string;
    };

    const db = getDb();
    const session = db
      .prepare(
        `SELECT s.revoked_at, s.expires_at, u.is_active
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_jti = ?`
      )
      .get(decoded.jti) as { revoked_at: string | null; expires_at: string; is_active: number } | undefined;

    if (!session || session.revoked_at || !session.is_active || new Date(session.expires_at) < new Date()) {
      res.status(401).json({
        error: 'SESSION_EXPIRED',
        message: 'Your session has expired or been revoked. Please sign in again.',
      });
      return;
    }

    const requestedStore = (req.headers['x-store-id'] as string | undefined)?.trim();
    let activeStoreId = decoded.storeId;
    if (requestedStore && requestedStore !== decoded.storeId) {
      // Verify the store belongs to the authenticated user's organization
      const storeRow = db
        .prepare(`SELECT id FROM stores WHERE id = ? AND organization_id = ? AND is_active = 1`)
        .get(requestedStore, decoded.orgId) as { id: string } | undefined;
      if (!storeRow) {
        res.status(403).json({
          error: 'TENANT_ISOLATION_VIOLATION',
          message: 'You do not have access to the selected store.',
        });
        return;
      }
      if (['ORG_ADMIN', 'PHARMACY_OWNER', 'AUDITOR', 'PROCUREMENT_MANAGER', 'STORE_MANAGER'].includes(decoded.role)) {
        activeStoreId = storeRow.id;
      } else {
        res.status(403).json({
          error: 'STORE_SWITCH_FORBIDDEN',
          message: 'Your role is restricted to your assigned store.',
        });
        return;
      }
    }

    req.auth = {
      userId: decoded.sub,
      organizationId: decoded.orgId,
      storeId: activeStoreId,
      departmentId: decoded.deptId ?? null,
      role: decoded.role,
      email: decoded.email,
      fullName: decoded.name,
      patientId: decoded.patientId ?? null,
      jti: decoded.jti,
    };
    next();
  } catch {
    res.status(401).json({
      error: 'INVALID_TOKEN',
      message: 'Your session token is invalid. Please sign in again.',
    });
  }
}

export function requirePermission(...permissions: Permission[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Authentication required.' });
      return;
    }
    const allowed = permissions.some((perm) => hasPermission(req.auth!.role, perm));
    if (!allowed) {
      res.status(403).json({
        error: 'FORBIDDEN',
        message: `Your role (${req.auth.role}) is not authorized to perform this action.`,
        requiredPermissions: permissions,
      });
      return;
    }
    next();
  };
}
