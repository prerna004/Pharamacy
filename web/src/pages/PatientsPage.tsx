import React, { useCallback, useEffect, useState } from 'react';
import { MessageSquare, Plus, Search, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatInr } from '../lib/format';

interface PatientRow {
  id: string;
  uhid: string;
  fullName: string;
  phone: string;
  address: string;
  ageYears: number | null;
  weightKg: number | null;
  sex: string | null;
  isPregnant: boolean;
  egfr: number | null;
  allergies: string[];
  chronicConditions: string[];
  khataBalancePaise: number;
  whatsappOptIn: boolean;
  refillConsent: boolean;
}

export function PatientsPage() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [refillRecs, setRefillRecs] = useState<Array<Record<string, unknown>>>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    fullName: '',
    phone: '',
    address: '',
    ageYears: '45',
    weightKg: '65',
    egfr: '90',
    allergiesText: '',
    chronicText: '',
    whatsappOptIn: true,
    refillConsent: true,
  });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [pRes, rRes] = await Promise.all([
        apiRequest<{ patients: PatientRow[] }>(`/patients?q=${encodeURIComponent(q)}`),
        can('agents:read')
          ? apiRequest<{ recommendations: Array<Record<string, unknown>> }>('/agents/recommendations')
          : Promise.resolve({ recommendations: [] }),
      ]);
      setPatients(pRes.patients);
      setRefillRecs(rRes.recommendations.filter((r) => r.agent_type === 'CHRONIC_REFILL'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load patients.');
    }
  }, [q, can]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const toggleConsent = async (p: PatientRow) => {
    await apiRequest(`/patients/${p.id}/consent`, {
      method: 'PATCH',
      body: JSON.stringify({ whatsappOptIn: !p.whatsappOptIn, refillConsent: !p.refillConsent }),
    });
    void loadData();
  };

  const runRefillAgent = async () => {
    const res = await apiRequest<{ totalCreated: number }>('/agents/run', {
      method: 'POST',
      body: JSON.stringify({ agentType: 'CHRONIC_REFILL' }),
    });
    setMessage(`Chronic Refill Agent generated ${res.totalCreated} consented reminder(s).`);
    void loadData();
  };

  const sendWhatsAppRefill = async (recId: string) => {
    try {
      const res = await apiRequest<Record<string, unknown>>(`/agents/recommendations/${recId}/approve`, { method: 'POST' });
      setMessage(`WhatsApp refill reminder dispatched: ${JSON.stringify(res.whatsapp ?? res)}`);
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send WhatsApp refill.');
    }
  };

  const createPatient = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/patients', {
        method: 'POST',
        body: JSON.stringify({
          fullName: form.fullName,
          phone: form.phone,
          address: form.address,
          ageYears: Number(form.ageYears) || undefined,
          weightKg: Number(form.weightKg) || undefined,
          egfr: Number(form.egfr) || 90,
          allergies: form.allergiesText.split(',').map((s) => s.trim()).filter(Boolean),
          chronicConditions: form.chronicText.split(',').map((s) => s.trim()).filter(Boolean),
          whatsappOptIn: form.whatsappOptIn,
          refillConsent: form.refillConsent,
        }),
      });
      setCreateOpen(false);
      setMessage('Patient registered with AES-256 encrypted PII.');
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create patient.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Patients, Clinical Context & Chronic Refills</h1>
          <p className="text-xs text-slate-500">AES-256 encrypted PII, allergy/renal/chronic profiles, and consent-gated WhatsApp refills</p>
        </div>
        <div className="flex gap-2">
          {can('agents:run') && (
            <button
              type="button"
              onClick={() => void runRefillAgent()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 text-xs font-medium"
            >
              <MessageSquare className="h-3.5 w-3.5" /> Run Chronic Refill Agent
            </button>
          )}
          {can('patients:write') && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
            >
              <UserPlus className="h-3.5 w-3.5" /> Add Patient
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      {refillRecs.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
          <div className="text-xs font-semibold text-teal-700 dark:text-teal-400">Chronic Refill Copilot Queue</div>
          {refillRecs.map((r) => (
            <div key={String(r.id)} className="flex flex-wrap items-center justify-between gap-2 text-xs p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800">
              <div>
                <div className="font-medium">{String(r.title)}</div>
                <div className="text-slate-500">{String(r.summary)}</div>
              </div>
              {r.status === 'PENDING' && can('agents:approve') ? (
                <button
                  type="button"
                  onClick={() => void sendWhatsAppRefill(String(r.id))}
                  className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-medium"
                >
                  Send WhatsApp Refill
                </button>
              ) : (
                <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700">{String(r.status)}</span>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="relative max-w-sm">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter by patient name, UHID, or phone..."
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="py-2">Patient / UHID</th>
                <th className="py-2">Clinical Profile</th>
                <th className="py-2">Allergies</th>
                <th className="py-2">Chronic Conditions</th>
                <th className="py-2 text-right">Khata Balance</th>
                <th className="py-2">Consent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {patients.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5">
                    <div className="font-medium text-sm">{p.fullName}</div>
                    <div className="text-slate-500">{p.uhid} | {p.phone}</div>
                  </td>
                  <td className="py-2.5">
                    Age {p.ageYears ?? '-'} | {p.weightKg ?? '-'} kg | eGFR {p.egfr ?? '-'}
                  </td>
                  <td className="py-2.5">
                    {p.allergies.length > 0 ? (
                      <span className="px-2 py-0.5 rounded bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300">
                        {p.allergies.join(', ')}
                      </span>
                    ) : (
                      <span className="text-slate-400">None documented</span>
                    )}
                  </td>
                  <td className="py-2.5">{p.chronicConditions.join(', ') || '-'}</td>
                  <td className="py-2.5 text-right">{formatInr(p.khataBalancePaise)}</td>
                  <td className="py-2.5">
                    <button
                      type="button"
                      onClick={() => void toggleConsent(p)}
                      className={`px-2 py-0.5 rounded border text-[11px] ${
                        p.whatsappOptIn && p.refillConsent
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {p.whatsappOptIn && p.refillConsent ? 'WhatsApp Opt-In' : 'Opted Out'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {createOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={(e) => void createPatient(e)} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-5 space-y-2.5 text-xs">
            <h3 className="text-sm font-semibold flex items-center gap-1.5"><Plus className="h-4 w-4" /> Register Patient</h3>
            <input placeholder="Full Name *" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="Mobile Number *" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <div className="grid grid-cols-3 gap-2">
              <input placeholder="Age" value={form.ageYears} onChange={(e) => setForm({ ...form, ageYears: e.target.value })} className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
              <input placeholder="Weight kg" value={form.weightKg} onChange={(e) => setForm({ ...form, weightKg: e.target.value })} className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
              <input placeholder="eGFR" value={form.egfr} onChange={(e) => setForm({ ...form, egfr: e.target.value })} className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <input placeholder="Allergies (comma separated, e.g. Penicillin)" value={form.allergiesText} onChange={(e) => setForm({ ...form, allergiesText: e.target.value })} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input placeholder="Chronic conditions (comma separated)" value={form.chronicText} onChange={(e) => setForm({ ...form, chronicText: e.target.value })} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={form.whatsappOptIn} onChange={(e) => setForm({ ...form, whatsappOptIn: e.target.checked, refillConsent: e.target.checked })} />
              Patient consents to WhatsApp refill reminders
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded bg-teal-700 text-white font-medium">Save Patient</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
