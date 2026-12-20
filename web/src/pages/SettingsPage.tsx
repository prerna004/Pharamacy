import React, { useCallback, useEffect, useState } from 'react';
import { Database, ExternalLink, RefreshCw, Server, Store, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

export function SettingsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'onboarding' | 'sync' | 'integrations' | 'users'>('onboarding');

  const [gstinLookup, setGstinLookup] = useState('27AABCS1429B1ZS');
  const [onboardForm, setOnboardForm] = useState({
    storeName: '',
    code: '',
    storeType: 'RETAIL',
    address: '',
    city: '',
    state: '',
    pincode: '',
    phone: '',
    gstin: '',
    drugLicense20: '',
    drugLicense21: '',
    module6EntityId: '',
  });

  const [syncEvents, setSyncEvents] = useState<Array<Record<string, unknown>>>([]);
  const [adapters, setAdapters] = useState<Array<Record<string, unknown>>>([]);
  const [intEvents, setIntEvents] = useState<Array<Record<string, unknown>>>([]);
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadTab = useCallback(async () => {
    try {
      if (tab === 'sync' && can('sync:use')) {
        const res = await apiRequest<{ events: Array<Record<string, unknown>> }>('/sync/events');
        setSyncEvents(res.events);
      } else if (tab === 'integrations') {
        const hRes = await apiRequest<{ adapters: Array<Record<string, unknown>> }>('/dashboard/integrations/health');
        setAdapters(hRes.adapters);
        if (can('admin:integrations', 'reports:operational')) {
          const eRes = await apiRequest<{ events: Array<Record<string, unknown>> }>('/dashboard/integrations/events');
          setIntEvents(eRes.events);
        }
      } else if (tab === 'users' && can('admin:users')) {
        const uRes = await apiRequest<{ users: Array<Record<string, unknown>> }>('/auth/users');
        setUsers(uRes.users);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load settings.');
    }
  }, [tab, can]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  const lookupModule6 = async () => {
    setError('');
    try {
      const res = await apiRequest<{ profile: Record<string, unknown> }>('/onboarding/module6/lookup', {
        method: 'POST',
        body: JSON.stringify({ gstinOrEntityId: gstinLookup }),
      });
      const p = res.profile;
      setOnboardForm({
        storeName: String(p.storeName),
        code: `RET-${String(p.entityId).slice(-4)}`,
        storeType: 'RETAIL',
        address: String(p.address),
        city: String(p.city),
        state: String(p.state),
        pincode: String(p.pincode),
        phone: String(p.phone),
        gstin: String(p.gstin),
        drugLicense20: String(p.drugLicense20),
        drugLicense21: String(p.drugLicense21),
        module6EntityId: String(p.entityId),
      });
      setMessage(`Loaded pre-verified profile from Module 6 Data Lake (${String(p.sourceMode)}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Module 6 lookup failed.');
    }
  };

  const completeOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest<{ storeId: string; name: string }>('/onboarding/module6/complete', {
        method: 'POST',
        body: JSON.stringify(onboardForm),
      });
      setMessage(`Store "${res.name}" (${res.storeId}) onboarded and active!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Store creation failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Settings, Module 6 Onboarding & Sync</h1>
          <p className="text-xs text-slate-500">60-second National Data Lake onboarding, CRDT offline delta-sync, ecosystem adapters, and RBAC users</p>
        </div>
        <a
          href="/api/v1/docs"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          OpenAPI 3.1 Docs <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 text-xs font-medium">
        {can('admin:stores') && (
          <button type="button" onClick={() => setTab('onboarding')} className={`px-3 py-1.5 rounded-lg ${tab === 'onboarding' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300'}`}>
            Module 6 Onboarding
          </button>
        )}
        <button type="button" onClick={() => setTab('sync')} className={`px-3 py-1.5 rounded-lg ${tab === 'sync' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300'}`}>
          Offline CRDT Sync
        </button>
        <button type="button" onClick={() => setTab('integrations')} className={`px-3 py-1.5 rounded-lg ${tab === 'integrations' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300'}`}>
          Ecosystem Adapters
        </button>
        {can('admin:users') && (
          <button type="button" onClick={() => setTab('users')} className={`px-3 py-1.5 rounded-lg ${tab === 'users' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300'}`}>
            Users & 14 Roles
          </button>
        )}
      </div>

      {tab === 'onboarding' && can('admin:stores') && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 text-xs max-w-2xl">
          <div className="font-semibold text-sm flex items-center gap-2">
            <Store className="h-4 w-4 text-teal-700" /> 60-Second Store Signup (Module 6 Data Lake)
          </div>
          <div className="flex gap-2">
            <input value={gstinLookup} onChange={(e) => setGstinLookup(e.target.value)} placeholder="Enter GSTIN or Entity ID" className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <button type="button" onClick={() => void lookupModule6()} className="px-4 py-2 rounded-lg bg-teal-700 text-white font-medium">
              Pull Module 6 Profile
            </button>
          </div>
          <form onSubmit={(e) => void completeOnboarding(e)} className="grid grid-cols-2 gap-2.5">
            <input placeholder="Store Name *" value={onboardForm.storeName} onChange={(e) => setOnboardForm({ ...onboardForm, storeName: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="Store Code *" value={onboardForm.code} onChange={(e) => setOnboardForm({ ...onboardForm, code: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="GSTIN *" value={onboardForm.gstin} onChange={(e) => setOnboardForm({ ...onboardForm, gstin: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="Phone *" value={onboardForm.phone} onChange={(e) => setOnboardForm({ ...onboardForm, phone: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="Address *" value={onboardForm.address} onChange={(e) => setOnboardForm({ ...onboardForm, address: e.target.value })} className="col-span-2 px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="City *" value={onboardForm.city} onChange={(e) => setOnboardForm({ ...onboardForm, city: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="State *" value={onboardForm.state} onChange={(e) => setOnboardForm({ ...onboardForm, state: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="Pincode *" value={onboardForm.pincode} onChange={(e) => setOnboardForm({ ...onboardForm, pincode: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="Drug License Form 20" value={onboardForm.drugLicense20} onChange={(e) => setOnboardForm({ ...onboardForm, drugLicense20: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <button type="submit" className="col-span-2 py-2 rounded-lg bg-teal-700 text-white font-medium">
              Activate Store in Multi-Store Network
            </button>
          </form>
        </div>
      )}

      {tab === 'sync' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs space-y-2">
          <div className="font-semibold text-sm flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-teal-700" /> Offline CRDT Delta-Sync Events ({syncEvents.length})
          </div>
          {syncEvents.length === 0 ? (
            <div className="text-slate-500 py-4">No offline delta events recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full min-w-[520px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2">Terminal / Seq</th>
                  <th className="py-2">HLC Timestamp</th>
                  <th className="py-2">Type</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Conflict Note</th>
                </tr>
              </thead>
              <tbody>
                {syncEvents.map((e) => (
                  <tr key={String(e.id)} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 font-mono">{String(e.terminal_id)} #{String(e.seq)}</td>
                    <td className="py-2 font-mono">{String(e.hlc_timestamp)}</td>
                    <td className="py-2">{String(e.event_type)}</td>
                    <td className="py-2 font-semibold">{String(e.status)}</td>
                    <td className="py-2 text-red-600">{String(e.conflict_reason ?? '-')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      )}

      {tab === 'integrations' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {adapters.map((a, idx) => (
              <div key={idx} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs space-y-1">
                <div className="font-semibold flex items-center gap-1.5"><Server className="h-4 w-4 text-teal-700" /> {String(a.name)}</div>
                <div>Mode: <span className="font-mono">{String(a.mode)}</span></div>
                <div>Circuit: <span className="font-mono">{String(a.state)}</span> (failures: {String(a.failures)})</div>
              </div>
            ))}
          </div>
          {intEvents.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs overflow-x-auto">
              <div className="font-semibold mb-2 flex items-center gap-1.5"><Database className="h-4 w-4 text-teal-700" /> Integration Event Log</div>
              <table className="w-full">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                    <th className="py-2">Time</th>
                    <th className="py-2">Adapter</th>
                    <th className="py-2">Status</th>
                    <th className="py-2">Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {intEvents.map((ev) => (
                    <tr key={String(ev.id)} className="border-b border-slate-100 dark:border-slate-800">
                      <td className="py-2 text-slate-500">{String(ev.created_at).slice(0, 19).replace('T', ' ')}</td>
                      <td className="py-2 font-mono">{String(ev.adapter_name)}</td>
                      <td className="py-2">{String(ev.status)}</td>
                      <td className="py-2">{String(ev.payload_summary)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'users' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs overflow-x-auto">
          <div className="font-semibold mb-2 flex items-center gap-1.5"><Users className="h-4 w-4 text-teal-700" /> Configured Staff & Portal Accounts ({users.length})</div>
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="py-2">Name</th>
                <th className="py-2">Email</th>
                <th className="py-2">Role</th>
                <th className="py-2">Default Store</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={String(u.id)} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-2 font-medium">{String(u.full_name)}</td>
                  <td className="py-2">{String(u.email)}</td>
                  <td className="py-2 font-mono">{String(u.role)}</td>
                  <td className="py-2">{String(u.default_store_id)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
