import { Router } from 'express';
import { getDb } from '../db/connection.js';
import { getAdaptersHealth } from '../integrations/adapters.js';
import { requireAuth, requirePermission } from '../security/auth.js';

const router = Router();

router.get('/overview', requireAuth, requirePermission('dashboard:view'), (req, res) => {
  const db = getDb();
  const storeId = req.auth!.storeId;
  const orgId = req.auth!.organizationId;

  const todaySales = db
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(total_paise), 0) AS revenue_paise
       FROM sales WHERE store_id = ? AND date(created_at) = date('now')`
    )
    .get(storeId) as { count: number; revenue_paise: number };

  const lowStockCount = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM (
         SELECT m.id, m.min_stock_base_units,
                COALESCE(SUM(CASE WHEN b.status = 'ACTIVE' THEN b.available_base_units ELSE 0 END), 0) AS avail
         FROM medicines m
         LEFT JOIN batches b ON b.medicine_id = m.id AND b.store_id = ?
         WHERE m.organization_id = ?
         GROUP BY m.id
         HAVING avail < m.min_stock_base_units
       )`
    )
    .get(storeId, orgId) as { cnt: number };

  const nearExpiryCount = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM batches
       WHERE store_id = ? AND status = 'ACTIVE' AND available_base_units > 0
         AND julianday(expiry_date) - julianday('now') BETWEEN 0 AND 120`
    )
    .get(storeId) as { cnt: number };

  const recalledCount = db
    .prepare(`SELECT COUNT(*) AS cnt FROM batches WHERE store_id = ? AND status IN ('RECALLED', 'QUARANTINED')`)
    .get(storeId) as { cnt: number };

  const pendingRxCount = db
    .prepare(`SELECT COUNT(*) AS cnt FROM prescriptions WHERE store_id = ? AND status = 'PENDING_REVIEW'`)
    .get(storeId) as { cnt: number };

  const pendingPoCount = db
    .prepare(`SELECT COUNT(*) AS cnt FROM purchase_orders WHERE store_id = ? AND status IN ('DRAFT', 'PENDING_APPROVAL')`)
    .get(storeId) as { cnt: number };

  const pendingRecs = db
    .prepare(`SELECT COUNT(*) AS cnt FROM ai_recommendations WHERE store_id = ? AND status = 'PENDING'`)
    .get(storeId) as { cnt: number };

  const clinicalAlertsCount = db
    .prepare(`SELECT COUNT(*) AS cnt FROM clinical_alerts WHERE store_id = ? AND date(created_at) = date('now')`)
    .get(storeId) as { cnt: number };

  const hospitalOrdersPending = db
    .prepare(`SELECT COUNT(*) AS cnt FROM medication_orders WHERE store_id = ? AND status IN ('PRESCRIBED', 'VERIFIED', 'PARTIAL')`)
    .get(storeId) as { cnt: number };

  const hospitalUrgentOrders = db
    .prepare(`SELECT COUNT(*) AS cnt FROM medication_orders WHERE store_id = ? AND is_urgent = 1 AND status IN ('PRESCRIBED', 'VERIFIED')`)
    .get(storeId) as { cnt: number };

  const pendingClaimsCount = db
    .prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(claimed_paise), 0) AS total_paise FROM insurance_claims WHERE store_id = ? AND status IN ('PREAUTH_PENDING', 'SUBMITTED')`)
    .get(storeId) as { cnt: number; total_paise: number };

  const syncConflictsCount = db
    .prepare(`SELECT COUNT(*) AS cnt FROM sync_events WHERE store_id = ? AND status = 'CONFLICT'`)
    .get(storeId) as { cnt: number };

  const storePerf = db
    .prepare(
      `SELECT st.id, st.name, st.code, st.store_type,
              COUNT(s.id) AS total_invoices,
              COALESCE(SUM(s.total_paise), 0) AS total_revenue_paise
       FROM stores st
       LEFT JOIN sales s ON s.store_id = st.id
       WHERE st.organization_id = ?
       GROUP BY st.id`
    )
    .all(orgId);

  res.json({
    role: req.auth!.role,
    metrics: {
      todaySalesCount: todaySales.count,
      todayRevenuePaise: todaySales.revenue_paise,
      lowStockCount: lowStockCount.cnt,
      nearExpiryCount: nearExpiryCount.cnt,
      recalledBatchesCount: recalledCount.cnt,
      pendingPrescriptionsCount: pendingRxCount.cnt,
      pendingPurchasesCount: pendingPoCount.cnt,
      pendingAiRecommendationsCount: pendingRecs.cnt,
      todayClinicalAlertsCount: clinicalAlertsCount.cnt,
      hospitalPendingOrdersCount: hospitalOrdersPending.cnt,
      hospitalUrgentOrdersCount: hospitalUrgentOrders.cnt,
      pendingClaimsCount: pendingClaimsCount.cnt,
      pendingClaimsPaise: pendingClaimsCount.total_paise,
      syncConflictsCount: syncConflictsCount.cnt,
    },
    storePerformance: storePerf,
  });
});

router.get('/reports/gst', requireAuth, requirePermission('reports:financial'), (req, res) => {
  const db = getDb();
  const byStore = db
    .prepare(
      `SELECT st.name AS store_name, st.gstin,
              COUNT(s.id) AS invoice_count,
              COALESCE(SUM(s.subtotal_paise - s.discount_paise - s.gst_paise), 0) AS taxable_paise,
              COALESCE(SUM(s.cgst_paise), 0) AS cgst_paise,
              COALESCE(SUM(s.sgst_paise), 0) AS sgst_paise,
              COALESCE(SUM(s.gst_paise), 0) AS total_gst_paise,
              COALESCE(SUM(s.total_paise), 0) AS gross_total_paise
       FROM stores st
       LEFT JOIN sales s ON s.store_id = st.id AND s.status != 'CANCELLED'
       WHERE st.organization_id = ?
       GROUP BY st.id`
    )
    .all(req.auth!.organizationId);

  const byHsn = db
    .prepare(
      `SELECT si.hsn_code, si.gst_bps,
              SUM(si.taxable_paise) AS taxable_paise,
              SUM(si.gst_paise) AS gst_paise,
              SUM(si.line_total_paise) AS total_paise
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       WHERE s.organization_id = ?
       GROUP BY si.hsn_code, si.gst_bps`
    )
    .all(req.auth!.organizationId);

  res.json({ byStore, byHsn });
});

router.get('/audit-logs', requireAuth, requirePermission('compliance:read', 'reports:operational'), (req, res) => {
  const db = getDb();
  const logs = db
    .prepare(`SELECT * FROM audit_logs WHERE organization_id = ? ORDER BY created_at DESC LIMIT 120`)
    .all(req.auth!.organizationId);
  res.json({ logs });
});

router.get('/integrations/health', requireAuth, (_req, res) => {
  res.json({ adapters: getAdaptersHealth() });
});

router.get('/integrations/events', requireAuth, requirePermission('admin:integrations', 'reports:operational'), (req, res) => {
  const db = getDb();
  const events = db
    .prepare(`SELECT * FROM integration_events WHERE organization_id = ? ORDER BY created_at DESC LIMIT 80`)
    .all(req.auth!.organizationId);
  res.json({ events });
});

export default router;
