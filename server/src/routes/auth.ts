import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { writeAuditLog } from '../security/audit.js';
import { issueSessionToken, requireAuth, requirePermission } from '../security/auth.js';
import { hashPassword, verifyPassword } from '../security/crypto.js';
import { getRoleDefaultRoute, ROLE_MAX_DISCOUNT_BPS, ROLE_PERMISSIONS, Role, ROLES } from '../security/rbac.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  storeId: z.string().optional(),
});

router.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Valid email and password are required.' });
    return;
  }

  const db = getDb();
  const user = db
    .prepare(
      `SELECT id, organization_id, default_store_id, department_id, email, full_name, role, pharmacist_reg_no, doctor_reg_no, password_hash, is_active, patient_id
       FROM users WHERE lower(email) = lower(?)`
    )
    .get(parsed.data.email.trim()) as
    | {
        id: string;
        organization_id: string;
        default_store_id: string | null;
        department_id: string | null;
        email: string;
        full_name: string;
        role: Role;
        pharmacist_reg_no: string | null;
        doctor_reg_no: string | null;
        password_hash: string;
        is_active: number;
        patient_id: string | null;
      }
    | undefined;

  if (!user || !user.is_active || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({
      error: 'INVALID_CREDENTIALS',
      message: 'Incorrect email or password. Please verify your credentials and try again.',
    });
    return;
  }

  const stores = db
    .prepare(`SELECT id, name, code, store_type, city, state FROM stores WHERE organization_id = ? AND is_active = 1`)
    .all(user.organization_id) as Array<{ id: string; name: string; code: string; store_type: string; city: string; state: string }>;

  const activeStoreId =
    (parsed.data.storeId && stores.find((s) => s.id === parsed.data.storeId)?.id) ||
    user.default_store_id ||
    stores[0]?.id ||
    '';

  const { token, expiresAt } = issueSessionToken(user, activeStoreId);

  writeAuditLog(db, {
    organizationId: user.organization_id,
    storeId: activeStoreId,
    userId: user.id,
    userRole: user.role,
    action: 'USER_LOGIN',
    entityType: 'SESSION',
    entityId: user.id,
    ipAddress: req.ip,
  });

  res.json({
    token,
    expiresAt,
    user: {
      id: user.id,
      organizationId: user.organization_id,
      storeId: activeStoreId,
      departmentId: user.department_id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      pharmacistRegNo: user.pharmacist_reg_no,
      doctorRegNo: user.doctor_reg_no,
      patientId: user.patient_id,
      permissions: ROLE_PERMISSIONS[user.role],
      maxDiscountBps: ROLE_MAX_DISCOUNT_BPS[user.role],
      defaultRoute: getRoleDefaultRoute(user.role),
    },
    stores,
  });
});

router.post('/logout', requireAuth, (req, res) => {
  const db = getDb();
  db.prepare(`UPDATE sessions SET revoked_at = datetime('now') WHERE token_jti = ?`).run(req.auth!.jti);
  writeAuditLog(db, {
    organizationId: req.auth!.organizationId,
    storeId: req.auth!.storeId,
    userId: req.auth!.userId,
    userRole: req.auth!.role,
    action: 'USER_LOGOUT',
    entityType: 'SESSION',
    entityId: req.auth!.jti,
  });
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  const db = getDb();
  const stores = db
    .prepare(`SELECT id, name, code, store_type, city, state FROM stores WHERE organization_id = ? AND is_active = 1`)
    .all(req.auth!.organizationId);

  res.json({
    user: {
      id: req.auth!.userId,
      organizationId: req.auth!.organizationId,
      storeId: req.auth!.storeId,
      departmentId: req.auth!.departmentId,
      email: req.auth!.email,
      fullName: req.auth!.fullName,
      role: req.auth!.role,
      patientId: req.auth!.patientId,
      permissions: ROLE_PERMISSIONS[req.auth!.role],
      maxDiscountBps: ROLE_MAX_DISCOUNT_BPS[req.auth!.role],
      defaultRoute: getRoleDefaultRoute(req.auth!.role),
    },
    stores,
  });
});

router.get('/users', requireAuth, requirePermission('admin:users'), (req, res) => {
  const db = getDb();
  const users = db
    .prepare(
      `SELECT id, email, full_name, role, default_store_id, pharmacist_reg_no, doctor_reg_no, is_active, created_at
       FROM users WHERE organization_id = ? ORDER BY created_at DESC`
    )
    .all(req.auth!.organizationId);
  res.json({ users });
});

const createUserSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2),
  role: z.enum(ROLES),
  defaultStoreId: z.string().min(1),
  password: z.string().min(8),
  pharmacistRegNo: z.string().optional(),
  doctorRegNo: z.string().optional(),
});

router.post('/users', requireAuth, requirePermission('admin:users'), (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const db = getDb();
  const store = db
    .prepare(`SELECT id FROM stores WHERE id = ? AND organization_id = ?`)
    .get(parsed.data.defaultStoreId, req.auth!.organizationId);
  if (!store) {
    res.status(404).json({ error: 'STORE_NOT_FOUND', message: 'Selected store does not belong to your organization.' });
    return;
  }

  const id = `usr-${crypto.randomUUID().slice(0, 8)}`;
  try {
    db.prepare(
      `INSERT INTO users (id, organization_id, default_store_id, email, full_name, role, pharmacist_reg_no, doctor_reg_no, password_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.organizationId,
      parsed.data.defaultStoreId,
      parsed.data.email.trim().toLowerCase(),
      parsed.data.fullName.trim(),
      parsed.data.role,
      parsed.data.pharmacistRegNo ?? null,
      parsed.data.doctorRegNo ?? null,
      hashPassword(parsed.data.password)
    );
  } catch {
    res.status(409).json({ error: 'DUPLICATE_EMAIL', message: 'A user with this email already exists.' });
    return;
  }

  writeAuditLog(db, {
    organizationId: req.auth!.organizationId,
    storeId: req.auth!.storeId,
    userId: req.auth!.userId,
    userRole: req.auth!.role,
    action: 'USER_CREATED',
    entityType: 'USER',
    entityId: id,
    details: { role: parsed.data.role, storeId: parsed.data.defaultStoreId },
  });

  res.status(201).json({ id, email: parsed.data.email, role: parsed.data.role });
});

export default router;
