import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { CdsMedicineItem, CdsPatientContext, DdiRuleRecord, runClinicalScreening } from '../domain/cdsEngine.js';
import { aggregateInvoiceTotals, calculateRetailLinePricing, LinePricingOutput } from '../domain/pricing.js';
import { ScheduleClass, validateStatutoryDispense } from '../domain/statutory.js';
import { buildUpiQrPayload, emitModule5Telemetry } from '../integrations/adapters.js';
import { writeAuditLog } from '../security/audit.js';
import { requireAuth, requirePermission } from '../security/auth.js';
import { decryptPII, encryptPII } from '../security/crypto.js';
import { ROLE_MAX_DISCOUNT_BPS } from '../security/rbac.js';

const router = Router();

const cartLineSchema = z.object({
  medicineId: z.string().min(1),
  batchId: z.string().min(1),
  sellingUnit: z.enum(['BOX', 'STRIP', 'LOOSE']),
  quantity: z.number().int().positive().max(10000),
  discountBps: z.number().int().min(0).max(5000).default(0),
  dailyDoseMg: z.number().positive().optional(),
});

const screenSchema = z.object({
  patientId: z.string().nullable().optional(),
  items: z.array(cartLineSchema),
  statutory: z
    .object({
      doctorName: z.string().optional(),
      doctorRegNo: z.string().optional(),
      patientName: z.string().optional(),
      patientAddress: z.string().optional(),
      patientIdProof: z.string().optional(),
      prescriptionId: z.string().optional(),
      hasScannedRx: z.boolean().optional(),
    })
    .optional(),
});

function loadPatientClinicalContext(db: ReturnType<typeof getDb>, organizationId: string, patientId?: string | null): CdsPatientContext | null {
  if (!patientId) return null;
  const p = db
    .prepare(`SELECT * FROM patients WHERE id = ? AND organization_id = ?`)
    .get(patientId, organizationId) as Record<string, unknown> | undefined;
  if (!p) return null;

  const activeMeds = db
    .prepare(
      `SELECT DISTINCT m.brand_name AS brandName, m.salt_composition AS saltComposition
       FROM sales s
       JOIN sale_items si ON si.sale_id = s.id
       JOIN medicines m ON m.id = si.medicine_id
       WHERE s.patient_id = ? AND s.created_at >= datetime('now', '-60 days')
       LIMIT 20`
    )
    .all(patientId) as Array<{ brandName: string; saltComposition: string }>;

  return {
    patientId,
    ageYears: p.age_years as number | null,
    weightKg: p.weight_kg as number | null,
    isPregnant: Boolean(p.is_pregnant),
    egfr: p.egfr as number | null,
    allergies: JSON.parse(String(p.allergies_json ?? '[]')) as string[],
    activeMedications: activeMeds,
  };
}

router.post('/screen', requireAuth, requirePermission('pos:bill'), (req, res) => {
  const parsed = screenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const db = getDb();
  const ddiRules = db.prepare(`SELECT * FROM ddi_rules`).all() as unknown as DdiRuleRecord[];
  const patientCtx = loadPatientClinicalContext(db, req.auth!.organizationId, parsed.data.patientId);

  const lineOutputs: Array<{
    medicineId: string;
    batchId: string;
    brandName: string;
    saltComposition: string;
    scheduleClass: ScheduleClass;
    pricing: LinePricingOutput;
    statutory: ReturnType<typeof validateStatutoryDispense>;
    batchBlockedReason: string | null;
  }> = [];

  const cdsItems: CdsMedicineItem[] = [];
  const today = new Date().toISOString().slice(0, 10);

  for (const line of parsed.data.items) {
    const row = db
      .prepare(
        `SELECT m.*, b.id AS b_id, b.batch_no, b.expiry_date, b.mrp_paise, b.gst_bps AS b_gst_bps,
                b.available_base_units, b.status AS b_status, b.vrs_status
         FROM medicines m
         JOIN batches b ON b.medicine_id = m.id
         WHERE m.id = ? AND b.id = ? AND m.organization_id = ? AND b.store_id = ?`
      )
      .get(line.medicineId, line.batchId, req.auth!.organizationId, req.auth!.storeId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'ITEM_NOT_FOUND', message: `Medicine/batch not found for ${line.medicineId}` });
      return;
    }

    let pricing: LinePricingOutput;
    try {
      pricing = calculateRetailLinePricing({
        pack: {
          stripsPerBox: Number(row.strips_per_box),
          unitsPerStrip: Number(row.units_per_strip),
          allowLooseSale: Boolean(row.allow_loose_sale),
          baseUnitName: String(row.base_unit_name),
        },
        sellingUnit: line.sellingUnit,
        quantity: line.quantity,
        stripMrpPaise: Number(row.mrp_paise),
        gstBps: Number(row.b_gst_bps ?? row.gst_bps),
        discountBps: line.discountBps,
        nppaCeilingStripPaise: row.nppa_ceiling_paise as number | null,
      });
    } catch (err) {
      res.status(422).json({ error: 'INVALID_UNIT_OR_PRICING', message: err instanceof Error ? err.message : String(err) });
      return;
    }

    let batchBlockedReason: string | null = null;
    if (row.b_status !== 'ACTIVE') {
      batchBlockedReason = `Batch ${row.batch_no} is ${row.b_status} and cannot be sold.`;
    } else if (String(row.expiry_date) <= today) {
      batchBlockedReason = `Batch ${row.batch_no} expired on ${row.expiry_date}.`;
    } else if (Number(row.available_base_units) < pricing.baseUnits) {
      batchBlockedReason = `Insufficient stock in batch ${row.batch_no}: available ${row.available_base_units}, requested ${pricing.baseUnits}.`;
    }

    const sched = String(row.schedule_class) as ScheduleClass;
    const statutory = validateStatutoryDispense(sched, parsed.data.statutory ?? {});

    lineOutputs.push({
      medicineId: line.medicineId,
      batchId: line.batchId,
      brandName: String(row.brand_name),
      saltComposition: String(row.salt_composition),
      scheduleClass: sched,
      pricing,
      statutory,
      batchBlockedReason,
    });

    cdsItems.push({
      medicineId: line.medicineId,
      brandName: String(row.brand_name),
      saltComposition: String(row.salt_composition),
      strength: String(row.strength),
      dailyDoseMg: line.dailyDoseMg ?? null,
      maxAdultDailyMg: row.max_adult_daily_mg as number | null,
      pediatricMgPerKg: row.pediatric_mg_per_kg as number | null,
      pregnancyCategory: row.pregnancy_category as string | null,
      renalCaution: Boolean(row.renal_caution),
    });
  }

  const cds = runClinicalScreening(cdsItems, patientCtx, ddiRules);
  const totals = aggregateInvoiceTotals(lineOutputs.map((l) => l.pricing));

  res.json({
    totals,
    lines: lineOutputs,
    cds,
  });
});

const checkoutSchema = z.object({
  idempotencyKey: z.string().min(8),
  terminalId: z.string().default('POS-01'),
  patientId: z.string().nullable().optional(),
  prescriptionId: z.string().nullable().optional(),
  isOfflineSale: z.boolean().default(false),
  ddiOverrideReason: z.string().optional(),
  items: z.array(cartLineSchema).min(1),
  payments: z
    .array(
      z.object({
        method: z.enum(['CASH', 'CARD', 'UPI', 'KHATA', 'INSURANCE']),
        amountPaise: z.number().int().positive(),
        providerRef: z.string().optional(),
      })
    )
    .min(1),
  statutory: z
    .object({
      doctorName: z.string().optional(),
      doctorRegNo: z.string().optional(),
      patientName: z.string().optional(),
      patientAddress: z.string().optional(),
      patientIdProof: z.string().optional(),
      prescriptionId: z.string().optional(),
      hasScannedRx: z.boolean().optional(),
    })
    .optional(),
});

router.post('/checkout', requireAuth, requirePermission('pos:bill'), async (req, res) => {
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }

  const d = parsed.data;
  const db = getDb();

  // 1. Idempotency replay protection
  const existingSale = db
    .prepare(`SELECT * FROM sales WHERE idempotency_key = ?`)
    .get(d.idempotencyKey) as Record<string, unknown> | undefined;

  if (existingSale) {
    const items = db.prepare(`SELECT * FROM sale_items WHERE sale_id = ?`).all(String(existingSale.id));
    const payments = db.prepare(`SELECT * FROM payments WHERE sale_id = ?`).all(String(existingSale.id));
    res.json({ idempotentReplay: true, sale: existingSale, items, payments });
    return;
  }

  // 2. Validate role discount bounds
  const maxRoleDiscount = ROLE_MAX_DISCOUNT_BPS[req.auth!.role] ?? 0;
  for (const line of d.items) {
    if (line.discountBps > maxRoleDiscount) {
      res.status(403).json({
        error: 'UNAUTHORIZED_DISCOUNT',
        message: `Discount ${(line.discountBps / 100).toFixed(1)}% exceeds your role limit (${(maxRoleDiscount / 100).toFixed(1)}%).`,
      });
      return;
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const ddiRules = db.prepare(`SELECT * FROM ddi_rules`).all() as unknown as DdiRuleRecord[];
  const patientCtx = loadPatientClinicalContext(db, req.auth!.organizationId, d.patientId);

  try {
    const outcome = withTransaction(db, () => {
      const resolvedLines: Array<{
        medicine: Record<string, unknown>;
        batch: Record<string, unknown>;
        input: (typeof d.items)[number];
        pricing: LinePricingOutput;
      }> = [];

      const cdsItems: CdsMedicineItem[] = [];

      for (const item of d.items) {
        const med = db
          .prepare(`SELECT * FROM medicines WHERE id = ? AND organization_id = ? AND is_active = 1`)
          .get(item.medicineId, req.auth!.organizationId) as Record<string, unknown> | undefined;
        if (!med) {
          throw Object.assign(new Error(`Medicine ${item.medicineId} not found.`), { status: 404, code: 'MEDICINE_NOT_FOUND' });
        }

        const batch = db
          .prepare(`SELECT * FROM batches WHERE id = ? AND store_id = ? AND medicine_id = ?`)
          .get(item.batchId, req.auth!.storeId, item.medicineId) as Record<string, unknown> | undefined;
        if (!batch) {
          throw Object.assign(new Error(`Batch ${item.batchId} not found in active store.`), { status: 404, code: 'BATCH_NOT_FOUND' });
        }

        if (batch.status === 'RECALLED' || batch.status === 'QUARANTINED') {
          throw Object.assign(
            new Error(`Blocked: Batch ${batch.batch_no} (${med.brand_name}) is ${batch.status}.`),
            { status: 422, code: 'BATCH_RECALLED_OR_QUARANTINED' }
          );
        }
        if (batch.status !== 'ACTIVE' || String(batch.expiry_date) <= today) {
          throw Object.assign(
            new Error(`Blocked: Batch ${batch.batch_no} (${med.brand_name}) is expired or inactive (${batch.expiry_date}).`),
            { status: 422, code: 'BATCH_EXPIRED' }
          );
        }

        const pricing = calculateRetailLinePricing({
          pack: {
            stripsPerBox: Number(med.strips_per_box),
            unitsPerStrip: Number(med.units_per_strip),
            allowLooseSale: Boolean(med.allow_loose_sale),
            baseUnitName: String(med.base_unit_name),
          },
          sellingUnit: item.sellingUnit,
          quantity: item.quantity,
          stripMrpPaise: Number(batch.mrp_paise),
          gstBps: Number(batch.gst_bps ?? med.gst_bps),
          discountBps: item.discountBps,
          nppaCeilingStripPaise: med.nppa_ceiling_paise as number | null,
        });

        if (pricing.dpcoCeilingExceeded) {
          throw Object.assign(
            new Error(`DPCO/NPPA Guardrail: Billed MRP exceeds statutory ceiling for ${med.brand_name}.`),
            { status: 422, code: 'DPCO_CEILING_EXCEEDED' }
          );
        }

        // Statutory gate for Schedule H/H1/X/NDPS
        const sched = String(med.schedule_class) as ScheduleClass;
        const statCheck = validateStatutoryDispense(sched, {
          ...(d.statutory ?? {}),
          prescriptionId: d.statutory?.prescriptionId ?? d.prescriptionId ?? undefined,
          hasScannedRx: Boolean(d.prescriptionId || d.statutory?.hasScannedRx),
        });
        if (!statCheck.valid) {
          throw Object.assign(
            new Error(`Statutory compliance block (${sched}) for ${med.brand_name}: missing ${statCheck.missingFields.join(', ')}.`),
            { status: 422, code: 'STATUTORY_FIELDS_REQUIRED' }
          );
        }
        if (
          statCheck.requiresPharmacistRole &&
          !['REGISTERED_PHARMACIST', 'HOSPITAL_PHARMACIST', 'PHARMACY_OWNER', 'ORG_ADMIN'].includes(req.auth!.role)
        ) {
          throw Object.assign(
            new Error(`Only a Registered Pharmacist may dispense Schedule ${sched} controlled medicines (${med.brand_name}).`),
            { status: 403, code: 'PHARMACIST_ROLE_REQUIRED' }
          );
        }

        resolvedLines.push({ medicine: med, batch, input: item, pricing });
        cdsItems.push({
          medicineId: item.medicineId,
          brandName: String(med.brand_name),
          saltComposition: String(med.salt_composition),
          strength: String(med.strength),
          dailyDoseMg: item.dailyDoseMg ?? null,
          maxAdultDailyMg: med.max_adult_daily_mg as number | null,
          pediatricMgPerKg: med.pediatric_mg_per_kg as number | null,
          pregnancyCategory: med.pregnancy_category as string | null,
          renalCaution: Boolean(med.renal_caution),
        });
      }

      // Clinical CDS gate
      const cds = runClinicalScreening(cdsItems, patientCtx, ddiRules);
      if (cds.requiresPharmacistOverride) {
        if (!d.ddiOverrideReason?.trim()) {
          throw Object.assign(
            new Error(`Clinical safety alert (${cds.warnings[0]?.concern}). Pharmacist override justification is required.`),
            { status: 422, code: 'CLINICAL_OVERRIDE_REQUIRED', cds }
          );
        }
        if (!['REGISTERED_PHARMACIST', 'HOSPITAL_PHARMACIST', 'PHARMACY_OWNER', 'ORG_ADMIN'].includes(req.auth!.role)) {
          throw Object.assign(
            new Error('Only a Registered Pharmacist can authorize a clinical DDI/Allergy override.'),
            { status: 403, code: 'PHARMACIST_OVERRIDE_ROLE_REQUIRED' }
          );
        }
      }

      const totals = aggregateInvoiceTotals(resolvedLines.map((l) => l.pricing));
      const paidTotal = d.payments.reduce((acc, p) => acc + p.amountPaise, 0);
      if (paidTotal < totals.totalPaise) {
        throw Object.assign(
          new Error(`Payment shortfall: paid ₹${(paidTotal / 100).toFixed(2)}, payable ₹${(totals.totalPaise / 100).toFixed(2)}.`),
          { status: 422, code: 'INSUFFICIENT_PAYMENT' }
        );
      }

      // Atomic stock deduction per batch
      for (const line of resolvedLines) {
        const upd = db
          .prepare(
            `UPDATE batches
             SET available_base_units = available_base_units - ?
             WHERE id = ? AND store_id = ? AND status = 'ACTIVE' AND available_base_units >= ?`
          )
          .run(line.pricing.baseUnits, String(line.batch.id), req.auth!.storeId, line.pricing.baseUnits);

        if (upd.changes === 0) {
          throw Object.assign(
            new Error(`Concurrent stock conflict on ${line.medicine.brand_name} [${line.batch.batch_no}]. Please refresh stock.`),
            { status: 409, code: 'INSUFFICIENT_STOCK_CONCURRENT' }
          );
        }
      }

      const saleId = `sale-${crypto.randomUUID().slice(0, 12)}`;
      const seqRow = db
        .prepare(`SELECT COUNT(*) AS cnt FROM sales WHERE store_id = ?`)
        .get(req.auth!.storeId) as { cnt: number };
      const storeRow = db
        .prepare(`SELECT code, name, city FROM stores WHERE id = ?`)
        .get(req.auth!.storeId) as { code: string; name: string; city: string };

      const invoiceNo = `INV-${storeRow.code}-${String(seqRow.cnt + 1).padStart(5, '0')}`;

      db.prepare(
        `INSERT INTO sales (id, organization_id, store_id, invoice_no, idempotency_key, terminal_id, cashier_id, pharmacist_id, patient_id, prescription_id, subtotal_paise, discount_paise, gst_paise, cgst_paise, sgst_paise, round_off_paise, total_paise, status, is_offline_sale, sync_status, ddi_override_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, 'SYNCED', ?)`
      ).run(
        saleId,
        req.auth!.organizationId,
        req.auth!.storeId,
        invoiceNo,
        d.idempotencyKey,
        d.terminalId,
        req.auth!.userId,
        ['REGISTERED_PHARMACIST', 'HOSPITAL_PHARMACIST'].includes(req.auth!.role) ? req.auth!.userId : null,
        d.patientId ?? null,
        d.prescriptionId ?? null,
        totals.subtotalPaise,
        totals.discountPaise,
        totals.gstPaise,
        totals.cgstPaise,
        totals.sgstPaise,
        totals.roundOffPaise,
        totals.totalPaise,
        d.isOfflineSale ? 1 : 0,
        d.ddiOverrideReason ?? null
      );

      for (const line of resolvedLines) {
        const saleItemId = `si-${crypto.randomUUID().slice(0, 10)}`;
        db.prepare(
          `INSERT INTO sale_items (id, sale_id, medicine_id, batch_id, selling_unit, quantity, base_units_deducted, mrp_paise, unit_price_paise, discount_paise, taxable_paise, gst_bps, gst_paise, line_total_paise, hsn_code, dpco_ceiling_exceeded)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          saleItemId,
          saleId,
          String(line.medicine.id),
          String(line.batch.id),
          line.input.sellingUnit,
          line.input.quantity,
          line.pricing.baseUnits,
          Number(line.batch.mrp_paise),
          line.pricing.unitPricePaise,
          line.pricing.discountPaise,
          line.pricing.taxablePaise,
          Number(line.batch.gst_bps ?? line.medicine.gst_bps),
          line.pricing.gstPaise,
          line.pricing.lineTotalPaise,
          String(line.medicine.hsn_code),
          line.pricing.dpcoCeilingExceeded ? 1 : 0
        );

        const afterBal = db
          .prepare(`SELECT available_base_units FROM batches WHERE id = ?`)
          .get(String(line.batch.id)) as { available_base_units: number };

        db.prepare(
          `INSERT INTO stock_ledger (id, organization_id, store_id, medicine_id, batch_id, movement_type, delta_base_units, balance_after_base_units, reference_type, reference_id, reason, created_by)
           VALUES (?, ?, ?, ?, ?, 'SALE', ?, ?, 'SALE', ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          req.auth!.organizationId,
          req.auth!.storeId,
          String(line.medicine.id),
          String(line.batch.id),
          -line.pricing.baseUnits,
          afterBal.available_base_units,
          saleId,
          `POS Invoice ${invoiceNo}`,
          req.auth!.userId
        );

        const sched = String(line.medicine.schedule_class);
        if (['H', 'H1', 'X', 'NDPS'].includes(sched)) {
          db.prepare(
            `INSERT INTO statutory_registers (id, organization_id, store_id, sale_id, sale_item_id, schedule_class, medicine_id, medicine_name, batch_no, quantity_base_units, doctor_name, doctor_reg_no, patient_name_enc, patient_address_enc, patient_id_proof_enc, prescription_id, dispensed_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            `reg-${crypto.randomUUID().slice(0, 10)}`,
            req.auth!.organizationId,
            req.auth!.storeId,
            saleId,
            saleItemId,
            sched,
            String(line.medicine.id),
            String(line.medicine.brand_name),
            String(line.batch.batch_no),
            line.pricing.baseUnits,
            d.statutory?.doctorName ?? 'Verified Prescriber',
            d.statutory?.doctorRegNo ?? 'REG-ON-FILE',
            encryptPII(d.statutory?.patientName ?? 'Patient'),
            encryptPII(d.statutory?.patientAddress ?? 'On File'),
            encryptPII(d.statutory?.patientIdProof ?? 'Rx Verified'),
            d.prescriptionId ?? d.statutory?.prescriptionId ?? null,
            req.auth!.fullName
          );
        }
      }

      // Record payments
      const paymentRecords: Array<Record<string, unknown>> = [];
      for (const pay of d.payments) {
        const payId = `pay-${crypto.randomUUID().slice(0, 10)}`;
        const qrPayload =
          pay.method === 'UPI'
            ? buildUpiQrPayload({ payeeName: storeRow.name, amountPaise: pay.amountPaise, invoiceNo })
            : null;
        if (pay.method === 'KHATA' && d.patientId) {
          db.prepare(`UPDATE patients SET khata_balance_paise = khata_balance_paise + ? WHERE id = ?`).run(
            pay.amountPaise,
            d.patientId
          );
        }
        db.prepare(
          `INSERT INTO payments (id, sale_id, organization_id, store_id, method, amount_paise, status, provider_ref, upi_qr_payload)
           VALUES (?, ?, ?, ?, ?, ?, 'SETTLED', ?, ?)`
        ).run(
          payId,
          saleId,
          req.auth!.organizationId,
          req.auth!.storeId,
          pay.method,
          pay.amountPaise,
          pay.providerRef ?? `${pay.method}-${invoiceNo}`,
          qrPayload
        );
        paymentRecords.push({ id: payId, method: pay.method, amountPaise: pay.amountPaise, upiQrPayload: qrPayload });
      }

      // Persist clinical alerts if any
      for (const w of cds.warnings) {
        db.prepare(
          `INSERT INTO clinical_alerts (id, organization_id, store_id, sale_id, patient_id, alert_type, severity, affected_medicines, message, counseling_prompt, overridden_by, override_reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          req.auth!.organizationId,
          req.auth!.storeId,
          saleId,
          d.patientId ?? null,
          w.category,
          w.severity,
          w.affectedMedicines.join(', '),
          w.concern,
          w.counselingPrompt,
          w.requiresPharmacistOverride ? req.auth!.userId : null,
          d.ddiOverrideReason ?? null
        );
      }

      writeAuditLog(db, {
        organizationId: req.auth!.organizationId,
        storeId: req.auth!.storeId,
        userId: req.auth!.userId,
        userRole: req.auth!.role,
        action: 'POS_CHECKOUT_COMPLETED',
        entityType: 'SALE',
        entityId: saleId,
        details: { invoiceNo, totalPaise: totals.totalPaise, lineCount: resolvedLines.length },
      });

      return {
        saleId,
        invoiceNo,
        city: storeRow.city,
        totals,
        paymentRecords,
        cds,
        telemetryItems: resolvedLines.map((l) => ({
          saltComposition: String(l.medicine.salt_composition),
          baseUnits: l.pricing.baseUnits,
        })),
      };
    });

    await emitModule5Telemetry(db, req.auth!.organizationId, req.auth!.storeId, {
      eventType: 'DISPENSE_VELOCITY',
      city: outcome.city,
      items: outcome.telemetryItems,
    });

    const sale = db.prepare(`SELECT * FROM sales WHERE id = ?`).get(outcome.saleId);
    const items = db
      .prepare(
        `SELECT si.*, m.brand_name, m.salt_composition, m.strength, m.schedule_class, b.batch_no, b.expiry_date
         FROM sale_items si
         JOIN medicines m ON m.id = si.medicine_id
         JOIN batches b ON b.id = si.batch_id
         WHERE si.sale_id = ?`
      )
      .all(outcome.saleId);

    res.status(201).json({
      idempotentReplay: false,
      sale,
      items,
      payments: outcome.paymentRecords,
      cds: outcome.cds,
    });
  } catch (err) {
    const e = err as { status?: number; code?: string; cds?: unknown };
    res.status(e.status ?? 500).json({
      error: e.code ?? 'CHECKOUT_FAILED',
      message: err instanceof Error ? err.message : String(err),
      cds: e.cds,
    });
  }
});

router.get('/sales', requireAuth, requirePermission('pos:bill'), (req, res) => {
  const db = getDb();
  const sales = db
    .prepare(
      `SELECT s.*, u.full_name AS cashier_name
       FROM sales s
       JOIN users u ON u.id = s.cashier_id
       WHERE s.store_id = ? AND s.organization_id = ?
       ORDER BY s.created_at DESC LIMIT 60`
    )
    .all(req.auth!.storeId, req.auth!.organizationId);
  res.json({ sales });
});

router.get('/sales/:id', requireAuth, requirePermission('pos:bill'), (req, res) => {
  const db = getDb();
  const sale = db
    .prepare(
      `SELECT s.*, st.name AS store_name, st.address AS store_address, st.city AS store_city, st.gstin AS store_gstin,
              st.drug_license_20, st.drug_license_21, st.phone AS store_phone, p.full_name_enc AS patient_name_enc
       FROM sales s
       JOIN stores st ON st.id = s.store_id
       LEFT JOIN patients p ON p.id = s.patient_id
       WHERE s.id = ? AND s.organization_id = ?`
    )
    .get(String(req.params.id), req.auth!.organizationId) as Record<string, unknown> | undefined;

  if (!sale) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Invoice not found.' });
    return;
  }

  const items = db
    .prepare(
      `SELECT si.*, m.brand_name, m.salt_composition, m.strength, m.schedule_class, b.batch_no, b.expiry_date
       FROM sale_items si
       JOIN medicines m ON m.id = si.medicine_id
       JOIN batches b ON b.id = si.batch_id
       WHERE si.sale_id = ?`
    )
    .all(String(req.params.id));

  const payments = db.prepare(`SELECT * FROM payments WHERE sale_id = ?`).all(String(req.params.id));

  res.json({
    sale: {
      ...sale,
      patient_name: sale.patient_name_enc ? decryptPII(String(sale.patient_name_enc)) : 'Walk-in Customer',
    },
    items,
    payments,
  });
});

const returnSchema = z.object({
  saleId: z.string().min(1),
  reason: z.string().min(3),
  refundMethod: z.enum(['CASH', 'UPI', 'CARD', 'KHATA']),
  items: z
    .array(
      z.object({
        saleItemId: z.string().min(1),
        returnBaseUnits: z.number().int().positive(),
      })
    )
    .min(1),
});

router.post('/returns', requireAuth, requirePermission('pos:return'), (req, res) => {
  const parsed = returnSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);

  try {
    const result = withTransaction(db, () => {
      const sale = db
        .prepare(`SELECT * FROM sales WHERE id = ? AND store_id = ? AND organization_id = ?`)
        .get(d.saleId, req.auth!.storeId, req.auth!.organizationId) as Record<string, unknown> | undefined;
      if (!sale) throw Object.assign(new Error('Sale not found in this store.'), { status: 404 });

      let totalRefundPaise = 0;
      const processedItems: Array<Record<string, unknown>> = [];

      for (const reqItem of d.items) {
        const si = db
          .prepare(
            `SELECT si.*, b.status AS batch_status, b.expiry_date
             FROM sale_items si
             JOIN batches b ON b.id = si.batch_id
             WHERE si.id = ? AND si.sale_id = ?`
          )
          .get(reqItem.saleItemId, d.saleId) as Record<string, unknown> | undefined;
        if (!si) throw Object.assign(new Error(`Sale item ${reqItem.saleItemId} not found.`), { status: 404 });

        const returnable = Number(si.base_units_deducted) - Number(si.returned_base_units);
        if (reqItem.returnBaseUnits > returnable) {
          throw Object.assign(
            new Error(`Return quantity ${reqItem.returnBaseUnits} exceeds remaining returnable units (${returnable}).`),
            { status: 422 }
          );
        }

        const refundPaise = Math.round(
          (Number(si.line_total_paise) * reqItem.returnBaseUnits) / Math.max(1, Number(si.base_units_deducted))
        );
        totalRefundPaise += refundPaise;

        db.prepare(`UPDATE sale_items SET returned_base_units = returned_base_units + ? WHERE id = ?`).run(
          reqItem.returnBaseUnits,
          reqItem.saleItemId
        );

        // Recalled or expired returned products MUST go to quarantined bucket, never sellable stock
        const mustQuarantine = si.batch_status !== 'ACTIVE' || String(si.expiry_date) <= today;
        if (mustQuarantine) {
          db.prepare(`UPDATE batches SET quarantined_base_units = quarantined_base_units + ? WHERE id = ?`).run(
            reqItem.returnBaseUnits,
            String(si.batch_id)
          );
        } else {
          db.prepare(`UPDATE batches SET available_base_units = available_base_units + ? WHERE id = ?`).run(
            reqItem.returnBaseUnits,
            String(si.batch_id)
          );
        }

        const bal = db
          .prepare(`SELECT available_base_units FROM batches WHERE id = ?`)
          .get(String(si.batch_id)) as { available_base_units: number };

        db.prepare(
          `INSERT INTO stock_ledger (id, organization_id, store_id, medicine_id, batch_id, movement_type, delta_base_units, balance_after_base_units, reference_type, reference_id, reason, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SALES_RETURN', ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          req.auth!.organizationId,
          req.auth!.storeId,
          String(si.medicine_id),
          String(si.batch_id),
          mustQuarantine ? 'RETURN_QUARANTINE' : 'RETURN_RESTOCK',
          mustQuarantine ? 0 : reqItem.returnBaseUnits,
          bal.available_base_units,
          d.saleId,
          `${d.reason}${mustQuarantine ? ' [Quarantined: Recalled/Expired]' : ''}`,
          req.auth!.userId
        );

        processedItems.push({
          saleItemId: reqItem.saleItemId,
          returnBaseUnits: reqItem.returnBaseUnits,
          refundPaise,
          quarantined: mustQuarantine,
        });
      }

      const returnId = `ret-${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(
        `INSERT INTO sales_returns (id, organization_id, store_id, sale_id, processed_by, reason, refund_method, total_refund_paise, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        returnId,
        req.auth!.organizationId,
        req.auth!.storeId,
        d.saleId,
        req.auth!.userId,
        d.reason,
        d.refundMethod,
        totalRefundPaise,
        JSON.stringify(processedItems)
      );

      db.prepare(`UPDATE sales SET status = 'PARTIAL_RETURN' WHERE id = ?`).run(d.saleId);

      writeAuditLog(db, {
        organizationId: req.auth!.organizationId,
        storeId: req.auth!.storeId,
        userId: req.auth!.userId,
        userRole: req.auth!.role,
        action: 'POS_RETURN_PROCESSED',
        entityType: 'SALES_RETURN',
        entityId: returnId,
        details: { saleId: d.saleId, totalRefundPaise, refundMethod: d.refundMethod },
      });

      return { returnId, totalRefundPaise, items: processedItems };
    });

    res.status(201).json(result);
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500;
    res.status(status).json({ error: 'RETURN_FAILED', message: err instanceof Error ? err.message : String(err) });
  }
});

// Held Carts
router.get('/held-carts', requireAuth, requirePermission('pos:bill'), (req, res) => {
  const db = getDb();
  const carts = db
    .prepare(`SELECT * FROM held_carts WHERE store_id = ? AND organization_id = ? ORDER BY updated_at DESC`)
    .all(req.auth!.storeId, req.auth!.organizationId);
  res.json({ carts });
});

router.post('/held-carts', requireAuth, requirePermission('pos:bill'), (req, res) => {
  const label = String(req.body?.label ?? 'Customer Hold').slice(0, 60);
  const cart = req.body?.cart;
  if (!Array.isArray(cart) || cart.length === 0) {
    res.status(400).json({ error: 'EMPTY_CART', message: 'Cannot hold an empty cart.' });
    return;
  }
  const db = getDb();
  const id = `hold-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO held_carts (id, organization_id, store_id, cashier_id, label, patient_id, cart_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.auth!.organizationId, req.auth!.storeId, req.auth!.userId, label, req.body?.patientId ?? null, JSON.stringify(cart));
  res.status(201).json({ id, label });
});

router.delete('/held-carts/:id', requireAuth, requirePermission('pos:bill'), (req, res) => {
  const db = getDb();
  db.prepare(`DELETE FROM held_carts WHERE id = ? AND store_id = ?`).run(String(req.params.id), req.auth!.storeId);
  res.json({ ok: true });
});

export default router;
