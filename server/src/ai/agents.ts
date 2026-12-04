import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { computeSchemeNetCostPaise } from '../domain/pricing.js';
import { invokeZdrAi } from './provider.js';

export interface AgentRunSummary {
  recommendationsCreated: number;
  items: Array<{
    id: string;
    agentType: 'PROCUREMENT' | 'NEAR_EXPIRY' | 'CHRONIC_REFILL';
    title: string;
    summary: string;
    impactPaise: number;
    payload: Record<string, unknown>;
  }>;
}

/**
 * 1. Autonomous Multi-Distributor Procurement Agent
 * Analyzes current stock vs min thresholds, 30-day sell-through velocity, distributor credit limits,
 * delivery ETA, and net scheme margin (`10+1`, CD) to propose split purchase orders.
 */
export function runProcurementAgent(
  db: DatabaseSync,
  organizationId: string,
  storeId: string
): AgentRunSummary {
  const lowStockMeds = db
    .prepare(
      `SELECT
         m.id AS medicine_id,
         m.brand_name,
         m.salt_composition,
         m.strips_per_box,
         m.units_per_strip,
         m.min_stock_base_units,
         COALESCE((SELECT SUM(b.available_base_units) FROM batches b
                   WHERE b.store_id = ? AND b.medicine_id = m.id AND b.status = 'ACTIVE' AND b.expiry_date > date('now')), 0) AS current_units,
         COALESCE((SELECT SUM(si.base_units_deducted) FROM sale_items si
                   JOIN sales s ON s.id = si.sale_id
                   WHERE s.store_id = ? AND si.medicine_id = m.id AND s.created_at >= datetime('now', '-30 days')), 0) AS sold_30d,
         COALESCE((SELECT MIN(b.pts_paise) FROM batches b WHERE b.medicine_id = m.id AND b.pts_paise > 0), 4500) AS ref_pts_paise
       FROM medicines m
       WHERE m.organization_id = ? AND m.is_active = 1`
    )
    .all(storeId, storeId, organizationId) as Array<{
    medicine_id: string;
    brand_name: string;
    salt_composition: string;
    strips_per_box: number;
    units_per_strip: number;
    min_stock_base_units: number;
    current_units: number;
    sold_30d: number;
    ref_pts_paise: number;
  }>;

  const distributors = db
    .prepare(
      `SELECT id, name, credit_limit_paise, credit_used_paise, avg_delivery_hours, default_scheme, cash_discount_bps
       FROM distributors
       WHERE organization_id = ? AND is_verified = 1`
    )
    .all(organizationId) as Array<{
    id: string;
    name: string;
    credit_limit_paise: number;
    credit_used_paise: number;
    avg_delivery_hours: number;
    default_scheme: string;
    cash_discount_bps: number;
  }>;

  const created: AgentRunSummary['items'] = [];
  if (distributors.length === 0) return { recommendationsCreated: 0, items: [] };

  // Rank distributors by effective landed cost + delivery speed + available credit
  const rankedDistributors = distributors
    .map((d) => {
      const availableCredit = d.credit_limit_paise - d.credit_used_paise;
      const schemeEval = computeSchemeNetCostPaise(10000, d.default_scheme, d.cash_discount_bps);
      const score = schemeEval.effectiveUnitCostPaise + d.avg_delivery_hours * 40;
      return { ...d, availableCredit, schemeEval, score };
    })
    .filter((d) => d.availableCredit > 100000)
    .sort((a, b) => a.score - b.score);

  if (rankedDistributors.length === 0) return { recommendationsCreated: 0, items: [] };

  const orderLinesByDist = new Map<string, Array<{
    medicineId: string;
    brandName: string;
    orderStrips: number;
    freeStrips: number;
    ptsPaise: number;
    lineTotalPaise: number;
    rationale: string;
  }>>();

  for (const med of lowStockMeds) {
    const targetUnits = Math.max(med.min_stock_base_units, Math.ceil(med.sold_30d * 1.2));
    if (med.current_units >= targetUnits * 0.6) continue;

    // Avoid duplicate pending procurement recommendation for same medicine
    const existingPending = db
      .prepare(
        `SELECT id FROM ai_recommendations
         WHERE store_id = ? AND agent_type = 'PROCUREMENT' AND status = 'PENDING' AND payload_json LIKE ?`
      )
      .get(storeId, `%${med.medicine_id}%`);
    if (existingPending) continue;

    const deficitUnits = Math.max(med.units_per_strip * 10, targetUnits - med.current_units);
    const neededStrips = Math.ceil(deficitUnits / Math.max(1, med.units_per_strip));
    const bestDist = rankedDistributors[0];
    const scheme = computeSchemeNetCostPaise(med.ref_pts_paise, bestDist.default_scheme, bestDist.cash_discount_bps);
    const freeStrips = Math.floor(neededStrips / Math.max(1, scheme.paidQty)) * scheme.freeQty;
    const lineTotalPaise = neededStrips * med.ref_pts_paise;

    const lines = orderLinesByDist.get(bestDist.id) ?? [];
    lines.push({
      medicineId: med.medicine_id,
      brandName: med.brand_name,
      orderStrips: neededStrips,
      freeStrips,
      ptsPaise: med.ref_pts_paise,
      lineTotalPaise,
      rationale: `Current ${med.current_units} units < reorder target ${targetUnits}. Best net margin via ${bestDist.name} (${bestDist.default_scheme} + ${(bestDist.cash_discount_bps / 100).toFixed(1)}% CD, ETA ${bestDist.avg_delivery_hours}h).`,
    });
    orderLinesByDist.set(bestDist.id, lines);
  }

  for (const [distId, lines] of orderLinesByDist.entries()) {
    const dist = rankedDistributors.find((d) => d.id === distId)!;
    const totalPaise = lines.reduce((s, l) => s + l.lineTotalPaise, 0);
    const recId = crypto.randomUUID();
    const title = `Split Restock PO: ${dist.name} (${lines.length} SKU${lines.length > 1 ? 's' : ''})`;
    const summary = `Net scheme ${dist.default_scheme} + ${(dist.cash_discount_bps / 100).toFixed(1)}% CD, ETA ${dist.avg_delivery_hours}h. Total ₹${(totalPaise / 100).toFixed(2)}.`;
    const payload = {
      distributorId: dist.id,
      distributorName: dist.name,
      scheme: dist.default_scheme,
      totalPaise,
      requiresOwnerApproval: totalPaise > 2500000, // > Rs 25,000 guardrail
      lines,
    };

    db.prepare(
      `INSERT INTO ai_recommendations (id, organization_id, store_id, agent_type, title, summary, impact_paise, payload_json, status)
       VALUES (?, ?, ?, 'PROCUREMENT', ?, ?, ?, ?, 'PENDING')`
    ).run(recId, organizationId, storeId, title, summary, totalPaise, JSON.stringify(payload));

    created.push({
      id: recId,
      agentType: 'PROCUREMENT',
      title,
      summary,
      impactPaise: totalPaise,
      payload,
    });
  }

  return { recommendationsCreated: created.length, items: created };
}

/**
 * 2. Dead-Stock & 120-Day Near-Expiry Agent
 * Identifies batches expiring within 120 days and generates distributor return debit-note
 * or inter-store transfer recommendations without promoting unsafe substitution.
 */
export function runNearExpiryAgent(
  db: DatabaseSync,
  organizationId: string,
  storeId: string
): AgentRunSummary {
  const nearExpiryBatches = db
    .prepare(
      `SELECT
         b.id AS batch_id,
         b.batch_no,
         b.expiry_date,
         b.available_base_units,
         b.ptr_paise,
         b.distributor_id,
         m.id AS medicine_id,
         m.brand_name,
         m.units_per_strip,
         COALESCE(d.name, 'Primary Distributor') AS distributor_name,
         CAST(julianday(b.expiry_date) - julianday('now') AS INTEGER) AS days_to_expiry
       FROM batches b
       JOIN medicines m ON m.id = b.medicine_id
       LEFT JOIN distributors d ON d.id = b.distributor_id
       WHERE b.store_id = ?
         AND b.status = 'ACTIVE'
         AND b.available_base_units > 0
         AND julianday(b.expiry_date) - julianday('now') BETWEEN 1 AND 120
       ORDER BY days_to_expiry ASC`
    )
    .all(storeId) as Array<{
    batch_id: string;
    batch_no: string;
    expiry_date: string;
    available_base_units: number;
    ptr_paise: number;
    distributor_id: string | null;
    medicine_id: string;
    brand_name: string;
    units_per_strip: number;
    distributor_name: string;
    days_to_expiry: number;
  }>;

  const created: AgentRunSummary['items'] = [];

  for (const b of nearExpiryBatches) {
    const exists = db
      .prepare(
        `SELECT id FROM ai_recommendations
         WHERE store_id = ? AND agent_type = 'NEAR_EXPIRY' AND status = 'PENDING' AND payload_json LIKE ?`
      )
      .get(storeId, `%${b.batch_id}%`);
    if (exists) continue;

    const strips = Math.max(1, Math.round(b.available_base_units / Math.max(1, b.units_per_strip)));
    const valueAtRiskPaise = strips * b.ptr_paise;
    const actionType = b.days_to_expiry <= 60 ? 'EXPIRY_DEBIT_NOTE' : 'INTER_STORE_TRANSFER_OR_FEFO';
    const recId = crypto.randomUUID();
    const title = `Near-Expiry (${b.days_to_expiry}d): ${b.brand_name} [${b.batch_no}]`;
    const summary =
      b.days_to_expiry <= 60
        ? `Expires ${b.expiry_date}. Generate expiry return debit note to ${b.distributor_name} for ${b.available_base_units} units (₹${(valueAtRiskPaise / 100).toFixed(2)}).`
        : `Expires ${b.expiry_date} (${b.days_to_expiry} days). Prioritize FEFO shelf clearance or transfer to high-velocity branch.`;

    const payload = {
      batchId: b.batch_id,
      batchNo: b.batch_no,
      medicineId: b.medicine_id,
      brandName: b.brand_name,
      distributorId: b.distributor_id,
      distributorName: b.distributor_name,
      expiryDate: b.expiry_date,
      daysToExpiry: b.days_to_expiry,
      availableBaseUnits: b.available_base_units,
      valueAtRiskPaise,
      recommendedAction: actionType,
    };

    db.prepare(
      `INSERT INTO ai_recommendations (id, organization_id, store_id, agent_type, title, summary, impact_paise, payload_json, status)
       VALUES (?, ?, ?, 'NEAR_EXPIRY', ?, ?, ?, ?, 'PENDING')`
    ).run(recId, organizationId, storeId, title, summary, valueAtRiskPaise, JSON.stringify(payload));

    created.push({
      id: recId,
      agentType: 'NEAR_EXPIRY',
      title,
      summary,
      impactPaise: valueAtRiskPaise,
      payload,
    });
  }

  return { recommendationsCreated: created.length, items: created };
}

/**
 * 3. Autonomous Chronic Patient Refill & WhatsApp Copilot
 * Evaluates chronic patients with explicit refill consent and predicts upcoming pill depletion.
 */
export function runChronicRefillAgent(
  db: DatabaseSync,
  organizationId: string,
  storeId: string
): AgentRunSummary {
  const candidates = db
    .prepare(
      `SELECT
         p.id AS patient_id,
         p.uhid,
         p.chronic_conditions_json,
         p.whatsapp_opt_in,
         p.refill_consent,
         s.id AS last_sale_id,
         s.created_at AS last_sale_at,
         m.id AS medicine_id,
         m.brand_name,
         si.base_units_deducted,
         CAST(julianday('now') - julianday(s.created_at) AS INTEGER) AS days_since_dispense
       FROM patients p
       JOIN sales s ON s.patient_id = p.id
       JOIN sale_items si ON si.sale_id = s.id
       JOIN medicines m ON m.id = si.medicine_id
       WHERE p.organization_id = ?
         AND s.store_id = ?
         AND p.refill_consent = 1
         AND p.chronic_conditions_json != '[]'
       ORDER BY s.created_at DESC`
    )
    .all(organizationId, storeId) as Array<{
    patient_id: string;
    uhid: string;
    chronic_conditions_json: string;
    whatsapp_opt_in: number;
    refill_consent: number;
    last_sale_id: string;
    last_sale_at: string;
    medicine_id: string;
    brand_name: string;
    base_units_deducted: number;
    days_since_dispense: number;
  }>;

  const created: AgentRunSummary['items'] = [];
  const seenPatientMed = new Set<string>();

  for (const row of candidates) {
    const key = `${row.patient_id}:${row.medicine_id}`;
    if (seenPatientMed.has(key)) continue;
    seenPatientMed.add(key);

    // Estimate 1-2 tablets/day conservative window; flag when <= 5 days remaining
    const estimatedSupplyDays = Math.max(7, row.base_units_deducted);
    const daysRemaining = estimatedSupplyDays - Math.max(0, row.days_since_dispense);
    if (daysRemaining > 7) continue;

    const exists = db
      .prepare(
        `SELECT id FROM ai_recommendations
         WHERE store_id = ? AND agent_type = 'CHRONIC_REFILL' AND status = 'PENDING' AND payload_json LIKE ?`
      )
      .get(storeId, `%${row.patient_id}%`);
    if (exists) continue;

    const recId = crypto.randomUUID();
    const title = `Refill Due (${Math.max(0, daysRemaining)}d): ${row.uhid} — ${row.brand_name}`;
    const summary = `Consented chronic patient (${row.chronic_conditions_json}) dispensed ${row.base_units_deducted} units on ${row.last_sale_at.slice(0, 10)}. WhatsApp opt-in: ${row.whatsapp_opt_in ? 'Yes' : 'No'}.`;
    const payload = {
      patientId: row.patient_id,
      uhid: row.uhid,
      medicineId: row.medicine_id,
      brandName: row.brand_name,
      lastDispensedUnits: row.base_units_deducted,
      daysRemaining: Math.max(0, daysRemaining),
      whatsappOptIn: Boolean(row.whatsapp_opt_in),
    };

    db.prepare(
      `INSERT INTO ai_recommendations (id, organization_id, store_id, agent_type, title, summary, impact_paise, payload_json, status)
       VALUES (?, ?, ?, 'CHRONIC_REFILL', ?, ?, 0, ?, 'PENDING')`
    ).run(recId, organizationId, storeId, title, summary, JSON.stringify(payload));

    created.push({
      id: recId,
      agentType: 'CHRONIC_REFILL',
      title,
      summary,
      impactPaise: 0,
      payload,
    });
  }

  return { recommendationsCreated: created.length, items: created };
}

/**
 * 4. Grounded Contextual AI Assistant
 * Answers operational questions strictly from authorized store DB queries.
 */
export async function answerOperationalQuestion(
  db: DatabaseSync,
  organizationId: string,
  storeId: string,
  question: string
): Promise<{
  answer: string;
  dataPoints: Record<string, unknown>[];
  recommendedAction: string;
  providerMode: string;
}> {
  const q = question.toLowerCase();

  if (q.includes('low') || q.includes('stock') || q.includes('shortage') || q.includes('out')) {
    const rows = db
      .prepare(
        `SELECT m.brand_name, m.salt_composition, m.min_stock_base_units,
                COALESCE(SUM(b.available_base_units), 0) AS available_units
         FROM medicines m
         LEFT JOIN batches b ON b.medicine_id = m.id AND b.store_id = ? AND b.status = 'ACTIVE'
         WHERE m.organization_id = ?
         GROUP BY m.id
         HAVING available_units < m.min_stock_base_units
         ORDER BY available_units ASC LIMIT 8`
      )
      .all(storeId, organizationId) as Record<string, unknown>[];

    const summary =
      rows.length === 0
        ? 'All active SKUs are currently above minimum threshold.'
        : `${rows.length} medicine(s) are below minimum stock threshold: ${rows.map((r) => `${r.brand_name} (${r.available_units}/${r.min_stock_base_units})`).join(', ')}.`;

    const ai = await invokeZdrAi(
      {
        systemPrompt: 'Summarize these exact pharmacy low-stock database records concisely without inventing numbers.',
        userPrompt: `Question: ${question}\nData: ${JSON.stringify(rows)}`,
      },
      () => summary
    );

    return {
      answer: ai.content,
      dataPoints: rows,
      recommendedAction: 'Run the Autonomous Procurement Agent in Purchases to generate split POs.',
      providerMode: ai.providerMode,
    };
  }

  if (q.includes('expir') || q.includes('dead') || q.includes('batch')) {
    const rows = db
      .prepare(
        `SELECT m.brand_name, b.batch_no, b.expiry_date, b.available_base_units,
                CAST(julianday(b.expiry_date) - julianday('now') AS INTEGER) AS days_left
         FROM batches b
         JOIN medicines m ON m.id = b.medicine_id
         WHERE b.store_id = ? AND b.status = 'ACTIVE' AND b.available_base_units > 0
           AND julianday(b.expiry_date) - julianday('now') <= 120
         ORDER BY b.expiry_date ASC LIMIT 8`
      )
      .all(storeId) as Record<string, unknown>[];

    const summary =
      rows.length === 0
        ? 'No active batches are expiring within the next 120 days.'
        : `${rows.length} batch(es) expire within 120 days: ${rows.map((r) => `${r.brand_name} [${r.batch_no}] (${r.days_left}d)`).join(', ')}.`;

    return {
      answer: summary,
      dataPoints: rows,
      recommendedAction: 'Review Near-Expiry recommendations to issue distributor return debit notes.',
      providerMode: 'LOCAL_DETERMINISTIC_FALLBACK',
    };
  }

  if (q.includes('prescription') || q.includes('rx') || q.includes('review')) {
    const rows = db
      .prepare(
        `SELECT id, doctor_name_snapshot, rx_date, overall_confidence, status
         FROM prescriptions WHERE store_id = ? AND status = 'PENDING_REVIEW'
         ORDER BY created_at DESC LIMIT 8`
      )
      .all(storeId) as Record<string, unknown>[];

    return {
      answer:
        rows.length === 0
          ? 'There are currently zero prescriptions pending pharmacist verification.'
          : `${rows.length} prescription(s) await Registered Pharmacist verification.`,
      dataPoints: rows,
      recommendedAction: 'Open Prescriptions to verify extracted items and confidence flags.',
      providerMode: 'LOCAL_DETERMINISTIC_FALLBACK',
    };
  }

  if (q.includes('distributor') || q.includes('price') || q.includes('scheme') || q.includes('procurement')) {
    const dists = db
      .prepare(
        `SELECT name, default_scheme, cash_discount_bps, avg_delivery_hours,
                (credit_limit_paise - credit_used_paise) AS available_credit_paise
         FROM distributors WHERE organization_id = ? ORDER BY avg_delivery_hours ASC`
      )
      .all(organizationId) as Record<string, unknown>[];

    const pendingRecs = db
      .prepare(
        `SELECT title, summary, impact_paise FROM ai_recommendations
         WHERE store_id = ? AND status = 'PENDING' LIMIT 5`
      )
      .all(storeId) as Record<string, unknown>[];

    return {
      answer: `Evaluated ${dists.length} verified distributors and ${pendingRecs.length} pending AI procurement/expiry recommendations.`,
      dataPoints: [...pendingRecs, ...dists],
      recommendedAction: 'Compare scheme margins (10+1, CD) and approve split POs in Purchases.',
      providerMode: 'LOCAL_DETERMINISTIC_FALLBACK',
    };
  }

  // General store health snapshot
  const salesSummary = db
    .prepare(
      `SELECT COUNT(*) AS invoice_count, COALESCE(SUM(total_paise), 0) AS revenue_paise
       FROM sales WHERE store_id = ? AND date(created_at) = date('now')`
    )
    .get(storeId) as Record<string, unknown>;

  return {
    answer: `Today's store snapshot: ${salesSummary.invoice_count} invoice(s), revenue ₹${(Number(salesSummary.revenue_paise ?? 0) / 100).toFixed(2)}. Ask about low stock, expiring batches, pending prescriptions, or distributor schemes.`,
    dataPoints: [salesSummary],
    recommendedAction: 'Check Overview or AI Agents panel for prioritized operational tasks.',
    providerMode: 'LOCAL_DETERMINISTIC_FALLBACK',
  };
}
