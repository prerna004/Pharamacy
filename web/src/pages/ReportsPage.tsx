import React, { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, QrCode, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatDate, formatInr } from '../lib/format';

export function ReportsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'statutory' | 'vrs' | 'insurance' | 'gst' | 'audit'>(() =>
    can('compliance:read') ? 'statutory' : can('insurance:read') ? 'insurance' : 'gst'
  );

  const [scheduleFilter, setScheduleFilter] = useState('ALL');
  const [registers, setRegisters] = useState<Array<Record<string, unknown>>>([]);
  const [vrsPayload, setVrsPayload] = useState('(01)08901234500097(17)270630(10)AT-209(21)SN99812');
  const [vrsResult, setVrsResult] = useState<Record<string, unknown> | null>(null);
  const [claims, setClaims] = useState<Array<Record<string, unknown>>>([]);
  const [policies, setPolicies] = useState<Array<Record<string, unknown>>>([]);
  const [gstReport, setGstReport] = useState<{ byStore: Array<Record<string, unknown>>; byHsn: Array<Record<string, unknown>> } | null>(null);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadTab = useCallback(async () => {
    setError('');
    try {
      if (tab === 'statutory' && can('compliance:read')) {
        const res = await apiRequest<{ entries: Array<Record<string, unknown>> }>(`/compliance/registers?schedule=${scheduleFilter}`);
        setRegisters(res.entries);
      } else if (tab === 'insurance' && can('insurance:read')) {
        const [cRes, pRes] = await Promise.all([
          apiRequest<{ claims: Array<Record<string, unknown>> }>('/insurance/claims'),
          apiRequest<{ policies: Array<Record<string, unknown>> }>('/insurance/policies'),
        ]);
        setClaims(cRes.claims);
        setPolicies(pRes.policies);
      } else if (tab === 'gst' && can('reports:financial')) {
        const res = await apiRequest<{ byStore: Array<Record<string, unknown>>; byHsn: Array<Record<string, unknown>> }>('/dashboard/reports/gst');
        setGstReport(res);
      } else if (tab === 'audit' && can('compliance:read', 'reports:operational')) {
        const res = await apiRequest<{ logs: Array<Record<string, unknown>> }>('/dashboard/audit-logs');
        setAuditLogs(res.logs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load report data.');
    }
  }, [tab, scheduleFilter, can]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  const verifyVrs = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest<Record<string, unknown>>('/compliance/vrs/verify', {
        method: 'POST',
        body: JSON.stringify({ qrPayload: vrsPayload }),
      });
      setVrsResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'VRS verification failed.');
    }
  };

  const transitionClaim = async (claimId: string, status: string, claimedPaise: number) => {
    await apiRequest(`/insurance/claims/${claimId}/transition`, {
      method: 'POST',
      body: JSON.stringify({
        status,
        approvedPaise: status === 'APPROVED' ? claimedPaise : status === 'PARTIAL_APPROVED' ? Math.round(claimedPaise * 0.8) : 0,
        rejectionReason: status === 'REJECTED' ? 'Missing itemized pharmacy batch invoice' : undefined,
      }),
    });
    setMessage(`Claim updated to ${status}.`);
    void loadTab();
  };

  const exportRegistersCsv = () => {
    const header = 'Schedule,Medicine,Batch,Qty,Doctor,DoctorReg,Patient,DispensedBy,DispensedAt\n';
    const rows = registers
      .map((r) =>
        [r.scheduleClass, r.medicineName, r.batchNo, r.quantityBaseUnits, r.doctorName, r.doctorRegNo, r.patientName, r.dispensedBy, r.dispensedAt]
          .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
          .join(',')
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `statutory-register-${scheduleFilter}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Statutory Compliance, TPA Claims & GST Reports</h1>
        <p className="text-xs text-slate-500">Schedule H/H1/X/NDPS Inspector registers, Schedule H2 VRS verification, PM-JAY/CGHS/TPA claims, and multi-store GST</p>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 text-xs font-medium">
        {can('compliance:read') && (
          <button type="button" onClick={() => setTab('statutory')} className={`px-3 py-1.5 rounded-lg ${tab === 'statutory' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
            Schedule H / H1 / X / NDPS Registers
          </button>
        )}
        <button type="button" onClick={() => setTab('vrs')} className={`px-3 py-1.5 rounded-lg ${tab === 'vrs' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
          Schedule H2 VRS Scanner
        </button>
        {can('insurance:read') && (
          <button type="button" onClick={() => setTab('insurance')} className={`px-3 py-1.5 rounded-lg ${tab === 'insurance' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
            Insurance & TPA / PM-JAY
          </button>
        )}
        {can('reports:financial') && (
          <button type="button" onClick={() => setTab('gst')} className={`px-3 py-1.5 rounded-lg ${tab === 'gst' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
            Consolidated GST & HSN
          </button>
        )}
        {can('compliance:read', 'reports:operational') && (
          <button type="button" onClick={() => setTab('audit')} className={`px-3 py-1.5 rounded-lg ${tab === 'audit' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
            Audit Trail
          </button>
        )}
      </div>

      {tab === 'statutory' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex gap-1.5">
              {['ALL', 'H', 'H1', 'X', 'NDPS'].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setScheduleFilter(s)}
                  className={`px-2.5 py-1 rounded border ${scheduleFilter === s ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900' : 'border-slate-200 dark:border-slate-700'}`}
                >
                  {s}
                </button>
              ))}
            </div>
            <button type="button" onClick={exportRegistersCsv} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800">
              <Download className="h-3.5 w-3.5" /> Export Inspector CSV
            </button>
          </div>
          {registers.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">No statutory register entries recorded for this filter yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                    <th className="py-2">Sched</th>
                    <th className="py-2">Medicine / Batch</th>
                    <th className="py-2">Qty</th>
                    <th className="py-2">Doctor (Reg)</th>
                    <th className="py-2">Patient (ID)</th>
                    <th className="py-2">Dispensed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {registers.map((r) => (
                    <tr key={String(r.id)}>
                      <td className="py-2 font-semibold">{String(r.scheduleClass)}</td>
                      <td className="py-2">{String(r.medicineName)} ({String(r.batchNo)})</td>
                      <td className="py-2">{String(r.quantityBaseUnits)}</td>
                      <td className="py-2">{String(r.doctorName)} ({String(r.doctorRegNo)})</td>
                      <td className="py-2">{String(r.patientName)} ({String(r.patientIdProof)})</td>
                      <td className="py-2 text-slate-500">{formatDate(String(r.dispensedAt))} by {String(r.dispensedBy)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'vrs' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs max-w-2xl">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <QrCode className="h-4 w-4 text-teal-700" /> Schedule H2 2D DataMatrix & EPCIS VRS Verification
          </h2>
          <p className="text-slate-500">
            Test recalled batch <code>AT-RECALL-01</code> or verified batch <code>AT-209</code>, or an unknown batch to see honest <code>UNVERIFIED</code> status when upstream VRS is offline.
          </p>
          <form onSubmit={(e) => void verifyVrs(e)} className="flex gap-2">
            <input value={vrsPayload} onChange={(e) => setVrsPayload(e.target.value)} className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono" />
            <button type="submit" className="px-4 py-2 rounded-lg bg-teal-700 text-white font-medium">Verify Pack</button>
          </form>
          {vrsResult && (
            <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-x-auto">
              {JSON.stringify(vrsResult, null, 2)}
            </pre>
          )}
        </div>
      )}

      {tab === 'insurance' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <h3 className="text-sm font-semibold mb-2">Active Insurance / TPA / PM-JAY Policies ({policies.length})</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
              {policies.map((p) => (
                <div key={String(p.id)} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="font-semibold">{String(p.patientName)} — {String(p.scheme_type)}</div>
                  <div className="text-slate-500">{String(p.insurer_name)} | Policy: {String(p.policy_no)}</div>
                  <div>Valid until: {formatDate(String(p.valid_to))} | Sum Insured: {formatInr(Number(p.sum_insured_paise))}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="p-3">Claim No</th>
                  <th className="p-3">Patient / Scheme</th>
                  <th className="p-3 text-right">Claimed</th>
                  <th className="p-3 text-right">Insurer / Patient Split</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {claims.map((c) => (
                  <tr key={String(c.id)}>
                    <td className="p-3 font-medium">{String(c.claim_no)}</td>
                    <td className="p-3">{String(c.patientName)} ({String(c.scheme_type)})</td>
                    <td className="p-3 text-right">{formatInr(Number(c.claimed_paise))}</td>
                    <td className="p-3 text-right">
                      Ins: {formatInr(Number(c.insurer_payable_paise))} / Pat: {formatInr(Number(c.patient_payable_paise))}
                    </td>
                    <td className="p-3 font-medium">{String(c.status)}</td>
                    <td className="p-3 text-right space-x-2">
                      {can('insurance:manage') && c.status !== 'SETTLED' && (
                        <>
                          <button type="button" onClick={() => void transitionClaim(String(c.id), 'SUBMITTED', Number(c.claimed_paise))} className="text-teal-700 hover:underline">Submit</button>
                          <button type="button" onClick={() => void transitionClaim(String(c.id), 'APPROVED', Number(c.claimed_paise))} className="text-emerald-700 hover:underline">Approve</button>
                          <button type="button" onClick={() => void transitionClaim(String(c.id), 'REJECTED', Number(c.claimed_paise))} className="text-red-600 hover:underline">Reject</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'gst' && gstReport && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-1.5"><FileSpreadsheet className="h-4 w-4 text-teal-700" /> Store-wise Consolidated GST Summary</h3>
            <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[540px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2">Store</th>
                  <th className="py-2">GSTIN</th>
                  <th className="py-2 text-right">Invoices</th>
                  <th className="py-2 text-right">Taxable</th>
                  <th className="py-2 text-right">CGST</th>
                  <th className="py-2 text-right">SGST</th>
                  <th className="py-2 text-right">Gross Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {gstReport.byStore.map((s, idx) => (
                  <tr key={idx}>
                    <td className="py-2 font-medium">{String(s.store_name)}</td>
                    <td className="py-2 font-mono">{String(s.gstin)}</td>
                    <td className="py-2 text-right">{String(s.invoice_count)}</td>
                    <td className="py-2 text-right">{formatInr(Number(s.taxable_paise))}</td>
                    <td className="py-2 text-right">{formatInr(Number(s.cgst_paise))}</td>
                    <td className="py-2 text-right">{formatInr(Number(s.sgst_paise))}</td>
                    <td className="py-2 text-right font-semibold">{formatInr(Number(s.gross_total_paise))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 overflow-x-auto">
          <h3 className="text-sm font-semibold mb-2 flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-teal-700" /> Security & Operational Audit Trail</h3>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="py-2">Timestamp</th>
                <th className="py-2">Role</th>
                <th className="py-2">Action</th>
                <th className="py-2">Entity</th>
                <th className="py-2">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {auditLogs.map((l) => (
                <tr key={String(l.id)}>
                  <td className="py-2 text-slate-500">{String(l.created_at).slice(0, 19).replace('T', ' ')}</td>
                  <td className="py-2">{String(l.user_role ?? '-')}</td>
                  <td className="py-2 font-mono">{String(l.action)}</td>
                  <td className="py-2">{String(l.entity_type)} ({String(l.entity_id ?? '')})</td>
                  <td className="py-2 text-slate-500 max-w-md truncate">{String(l.details_json ?? '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
