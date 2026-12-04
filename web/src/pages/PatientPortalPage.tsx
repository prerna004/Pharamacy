import React, { useEffect, useState } from 'react';
import { Bell, PackageCheck, UserCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDate, formatInr } from '../lib/format';

export function PatientPortalPage() {
  const [data, setData] = useState<{
    patient: { id: string; fullName: string; uhid: string; allergies: string[]; chronicConditions: string[]; whatsappOptIn: boolean; refillConsent: boolean };
    purchases: Array<Record<string, unknown>>;
    deliveries: Array<Record<string, unknown>>;
  } | null>(null);
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const res = await apiRequest<typeof data>('/patients/portal/me');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your patient portal.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const toggleConsent = async () => {
    if (!data) return;
    await apiRequest(`/patients/${data.patient.id}/consent`, {
      method: 'PATCH',
      body: JSON.stringify({
        whatsappOptIn: !data.patient.whatsappOptIn,
        refillConsent: !data.patient.refillConsent,
      }),
    });
    void load();
  };

  if (error) return <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>;
  if (!data) return <div className="p-6 text-sm text-slate-500">Loading your portal...</div>;

  return (
    <div className="space-y-4 max-w-2xl mx-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold flex items-center gap-2"><UserCheck className="h-5 w-5 text-teal-700" /> {data.patient.fullName}</h1>
          <p className="text-xs text-slate-500">UHID: {data.patient.uhid} | Conditions: {data.patient.chronicConditions.join(', ') || 'None'}</p>
        </div>
        <button
          type="button"
          onClick={() => void toggleConsent()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-200 dark:border-teal-800 text-xs font-medium text-teal-700 dark:text-teal-300"
        >
          <Bell className="h-3.5 w-3.5" />
          {data.patient.whatsappOptIn ? 'WhatsApp Refills: Enabled' : 'WhatsApp Refills: Paused'}
        </button>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 text-xs">
        <div className="font-semibold text-sm flex items-center gap-1.5"><PackageCheck className="h-4 w-4 text-teal-700" /> Recent Dispensed Medications</div>
        {data.purchases.map((p) => (
          <div key={String(p.id)} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex justify-between">
            <div>
              <div className="font-medium">{String(p.invoice_no)} — {formatDate(String(p.created_at))}</div>
              <div className="text-slate-500">{String(p.items_summary)}</div>
            </div>
            <div className="font-semibold">{formatInr(Number(p.total_paise))}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
