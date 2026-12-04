import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  ClipboardCheck,
  FileWarning,
  IndianRupee,
  Package,
  ShieldAlert,
  ShoppingCart,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatInr } from '../lib/format';

interface DashboardOverview {
  role: string;
  metrics: {
    todaySalesCount: number;
    todayRevenuePaise: number;
    lowStockCount: number;
    nearExpiryCount: number;
    recalledBatchesCount: number;
    pendingPrescriptionsCount: number;
    pendingPurchasesCount: number;
    pendingAiRecommendationsCount: number;
    todayClinicalAlertsCount: number;
    hospitalPendingOrdersCount: number;
    hospitalUrgentOrdersCount: number;
    pendingClaimsCount: number;
    pendingClaimsPaise: number;
    syncConflictsCount: number;
  };
  storePerformance: Array<{
    id: string;
    name: string;
    code: string;
    store_type: string;
    total_invoices: number;
    total_revenue_paise: number;
  }>;
}

export function OverviewPage() {
  const { user, can } = useAuth();
  const [data, setData] = useState<DashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest<DashboardOverview>('/dashboard/overview')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load dashboard.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
        ))}
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
        {error || 'Unable to load overview metrics.'}
      </div>
    );
  }

  const m = data.metrics;
  const isHospitalRole = ['HOSPITAL_PHARMACIST', 'DOCTOR', 'NURSE'].includes(user?.role ?? '');
  const isOwnerOrMgr = ['ORG_ADMIN', 'PHARMACY_OWNER', 'STORE_MANAGER', 'PROCUREMENT_MANAGER', 'AUDITOR'].includes(user?.role ?? '');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Operational Overview</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live metrics for {user?.fullName} ({user?.role.replace(/_/g, ' ')})
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('pos:bill') && (
            <Link
              to="/pos"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium"
            >
              <ShoppingCart className="h-4 w-4" />
              Start New Sale
            </Link>
          )}
          {can('hospital:dispense') && (
            <Link
              to="/hospital"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium"
            >
              <Building2 className="h-4 w-4" />
              Open Ward Dispensing
            </Link>
          )}
        </div>
      </div>

      {/* Actionable Role-Focused KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {can('pos:bill') && (
          <KpiCard
            title="Today's Counter Sales"
            value={formatInr(m.todayRevenuePaise)}
            subtitle={`${m.todaySalesCount} completed invoice(s)`}
            icon={IndianRupee}
            to="/pos"
          />
        )}

        {(isOwnerOrMgr || can('inventory:read')) && (
          <KpiCard
            title="Low-Stock Medicines"
            value={String(m.lowStockCount)}
            subtitle="Below minimum threshold"
            icon={Package}
            tone={m.lowStockCount > 0 ? 'amber' : 'neutral'}
            to="/purchases"
          />
        )}

        {(isOwnerOrMgr || can('inventory:read')) && (
          <KpiCard
            title="120-Day Near Expiry"
            value={String(m.nearExpiryCount)}
            subtitle="Active batches requiring action"
            icon={FileWarning}
            tone={m.nearExpiryCount > 0 ? 'amber' : 'neutral'}
            to="/inventory"
          />
        )}

        <KpiCard
          title="Recalled / Quarantined"
          value={String(m.recalledBatchesCount)}
          subtitle="Blocked from dispensing"
          icon={ShieldAlert}
          tone={m.recalledBatchesCount > 0 ? 'red' : 'neutral'}
          to="/inventory"
        />

        {can('rx:verify', 'rx:read') && (
          <KpiCard
            title="Pending Prescriptions"
            value={String(m.pendingPrescriptionsCount)}
            subtitle="Awaiting pharmacist verification"
            icon={ClipboardCheck}
            tone={m.pendingPrescriptionsCount > 0 ? 'amber' : 'neutral'}
            to="/prescriptions"
          />
        )}

        {isHospitalRole && (
          <>
            <KpiCard
              title="Pending Ward Orders"
              value={String(m.hospitalPendingOrdersCount)}
              subtitle={`${m.hospitalUrgentOrdersCount} marked urgent`}
              icon={Building2}
              tone={m.hospitalUrgentOrdersCount > 0 ? 'red' : 'neutral'}
              to="/hospital"
            />
            <KpiCard
              title="Insurance Pre-Auth / Pending"
              value={String(m.pendingClaimsCount)}
              subtitle={formatInr(m.pendingClaimsPaise)}
              icon={ClipboardCheck}
              to="/reports"
            />
          </>
        )}

        {isOwnerOrMgr && (
          <>
            <KpiCard
              title="AI Recommendations"
              value={String(m.pendingAiRecommendationsCount)}
              subtitle="Procurement, expiry & refills"
              icon={AlertTriangle}
              to="/purchases"
            />
            <KpiCard
              title="Sync Conflicts"
              value={String(m.syncConflictsCount)}
              subtitle="Offline terminal variances"
              icon={AlertTriangle}
              tone={m.syncConflictsCount > 0 ? 'red' : 'neutral'}
              to="/settings"
            />
          </>
        )}
      </div>

      {/* Multi-Store Performance (for Owner / Admin / Manager / Auditor) */}
      {isOwnerOrMgr && data.storePerformance.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold">Multi-Store Performance</h2>
            <Link to="/reports" className="text-xs text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1">
              Consolidated GST Report <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                  <th className="py-2">Store</th>
                  <th className="py-2">Code</th>
                  <th className="py-2">Type</th>
                  <th className="py-2 text-right">Invoices</th>
                  <th className="py-2 text-right">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.storePerformance.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2.5 font-medium">{s.name}</td>
                    <td className="py-2.5 text-xs text-slate-500">{s.code}</td>
                    <td className="py-2.5 text-xs">{s.store_type}</td>
                    <td className="py-2.5 text-right">{s.total_invoices}</td>
                    <td className="py-2.5 text-right font-medium">{formatInr(s.total_revenue_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  title,
  value,
  subtitle,
  icon: Icon,
  tone = 'neutral',
  to,
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: 'neutral' | 'amber' | 'red';
  to: string;
}) {
  const toneBorder =
    tone === 'red'
      ? 'border-red-200 dark:border-red-900'
      : tone === 'amber'
      ? 'border-amber-200 dark:border-amber-900'
      : 'border-slate-200 dark:border-slate-800';
  const toneIcon =
    tone === 'red'
      ? 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/50'
      : tone === 'amber'
      ? 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50'
      : 'text-teal-700 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/50';

  return (
    <Link
      to={to}
      className={`block bg-white dark:bg-slate-900 border ${toneBorder} rounded-xl p-4 hover:border-teal-500 transition-colors`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">{title}</div>
          <div className="text-2xl font-semibold mt-1 tracking-tight">{value}</div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{subtitle}</div>
        </div>
        <div className={`p-2 rounded-lg ${toneIcon}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </Link>
  );
}
