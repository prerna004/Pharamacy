import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { fetchModule6OnboardingProfile } from '../integrations/adapters.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';

const router = Router();

router.get('/stores', requireAuth, (req, res) => {
  const db = getDb();
  const stores = db
    .prepare(
      `SELECT id, name, code, store_type, address, city, state, pincode, phone, gstin,
              drug_license_20, drug_license_21, drug_license_20b, drug_license_21b, drug_license_20c,
              license_valid_until, module6_entity_id, onboarded_via_module6, is_active
       FROM stores WHERE organization_id = ? ORDER BY created_at ASC`
    )
    .all(req.auth!.organizationId);
  res.json({ stores });
});

router.post('/onboarding/module6/lookup', requireAuth, requirePermission('admin:stores'), async (req, res) => {
  const gstin = String(req.body?.gstinOrEntityId ?? '').trim();
  if (gstin.length < 6) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Provide a valid GSTIN or Module 6 Entity ID.' });
    return;
  }
  const db = getDb();
  try {
    const profile = await fetchModule6OnboardingProfile(db, req.auth!.organizationId, gstin);
    res.json({ profile });
  } catch (err) {
    res.status(502).json({
      error: 'MODULE6_UNAVAILABLE',
      message: 'Could not reach Module 6 National Entity Data Lake. You can still enter store details manually.',
      details: err instanceof Error ? err.message : String(err),
    });
  }
});

const completeOnboardingSchema = z.object({
  storeName: z.string().min(2),
  code: z.string().min(2),
  storeType: z.enum(['RETAIL', 'HOSPITAL', 'CHAIN_HQ', 'WAREHOUSE']).default('RETAIL'),
  address: z.string().min(3),
  city: z.string().min(2),
  state: z.string().min(2),
  pincode: z.string().min(5),
  phone: z.string().min(6),
  gstin: z.string().min(10),
  drugLicense20: z.string().optional(),
  drugLicense21: z.string().optional(),
  drugLicense20b: z.string().optional(),
  drugLicense21b: z.string().optional(),
  drugLicense20c: z.string().optional(),
  licenseValidUntil: z.string().optional(),
  module6EntityId: z.string().optional(),
  mappedDistributors: z
    .array(
      z.object({
        name: z.string(),
        gstin: z.string(),
        drugLicenseNo: z.string(),
        city: z.string(),
        defaultScheme: z.string().optional(),
      })
    )
    .optional(),
});

router.post('/onboarding/module6/complete', requireAuth, requirePermission('admin:stores'), (req, res) => {
  const parsed = completeOnboardingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const storeId = `store-${crypto.randomUUID().slice(0, 8)}`;

  try {
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO stores (id, organization_id, name, code, store_type, address, city, state, pincode, phone, gstin,
                             drug_license_20, drug_license_21, drug_license_20b, drug_license_21b, drug_license_20c,
                             license_valid_until, module6_entity_id, onboarded_via_module6)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        storeId,
        req.auth!.organizationId,
        d.storeName,
        d.code.toUpperCase(),
        d.storeType,
        d.address,
        d.city,
        d.state,
        d.pincode,
        d.phone,
        d.gstin.toUpperCase(),
        d.drugLicense20 ?? null,
        d.drugLicense21 ?? null,
        d.drugLicense20b ?? null,
        d.drugLicense21b ?? null,
        d.drugLicense20c ?? null,
        d.licenseValidUntil ?? '2029-12-31',
        d.module6EntityId ?? null,
        d.module6EntityId ? 1 : 0
      );

      for (const dist of d.mappedDistributors ?? []) {
        const exists = db
          .prepare(`SELECT id FROM distributors WHERE organization_id = ? AND gstin = ?`)
          .get(req.auth!.organizationId, dist.gstin);
        if (!exists) {
          db.prepare(
            `INSERT INTO distributors (id, organization_id, name, gstin, drug_license_no, phone, city, default_scheme)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            `dist-${crypto.randomUUID().slice(0, 8)}`,
            req.auth!.organizationId,
            dist.name,
            dist.gstin,
            dist.drugLicenseNo,
            '+91-9800000000',
            dist.city,
            dist.defaultScheme ?? '10+1'
          );
        }
      }

      writeAuditLog(db, {
        organizationId: req.auth!.organizationId,
        storeId,
        userId: req.auth!.userId,
        userRole: req.auth!.role,
        action: 'STORE_ONBOARDED_MODULE6',
        entityType: 'STORE',
        entityId: storeId,
        details: { code: d.code, gstin: d.gstin, module6EntityId: d.module6EntityId ?? null },
      });
    });
  } catch (err) {
    res.status(409).json({
      error: 'ONBOARDING_CONFLICT',
      message: 'A store with this code already exists in your organization.',
      details: err instanceof Error ? err.message : String(err),
    });
    return;
  }

  res.status(201).json({ storeId, code: d.code.toUpperCase(), name: d.storeName });
});

export default router;
