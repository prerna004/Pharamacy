import React, { useCallback, useEffect, useState } from 'react';
import { Bot, Check, FileCheck2, QrCode, Sparkles, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatDate, formatInr } from '../lib/format';

export function PurchasesPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'agents' | 'inward' | 'orders' | 'debit-notes'>('agents');
  const [distributors, setDistributors] = useState<Array<Record<string, unknown>>>([]);
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [debitNotes, setDebitNotes] = useState<Array<Record<string, unknown>>>([]);
  const [recs, setRecs] = useState<Array<Record<string, unknown>>>([]);

  const [selectedDist, setSelectedDist] = useState('dist-01');
  const [supplierInvNo, setSupplierInvNo] = useState(`ASN-${Date.now().toString().slice(-5)}`);
  const [asnJson, setAsnJson] = useState(
    JSON.stringify(
      [
        {
          skuOrBarcode: 'SKU-MET500',
          batchNo: 'GM-ASN-201',
          expiryDate: '2028-06-30',
          billedStrips: 20,
          freeSchemeStrips: 2,
          mrpPaise: 4200,
          ptrPaise: 2940,
          ptsPaise: 2650,
          gstBps: 1200,
        },
      ],
      null,
      2
    )
  );
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [dRes, oRes, dnRes, rRes] = await Promise.all([
        apiRequest<{ distributors: Array<Record<string, unknown>> }>('/purchases/distributors'),
        apiRequest<{ orders: Array<Record<string, unknown>> }>('/purchases/orders'),
        apiRequest<{ debitNotes: Array<Record<string, unknown>> }>('/purchases/debit-notes'),
        can('agents:read') ? apiRequest<{ recommendations: Array<Record<string, unknown>> }>('/agents/recommendations') : Promise.resolve({ recommendations: [] }),
      ]);
      setDistributors(dRes.distributors);
      setOrders(oRes.orders);
      setDebitNotes(dnRes.debitNotes);
      setRecs(rRes.recommendations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load purchases data.');
    }
  }, [can]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runAgents = async () => {
    setError('');
    try {
      const res = await apiRequest<{ totalCreated: number }>('/agents/run', {
        method: 'POST',
        body: JSON.stringify({ agentType: 'ALL' }),
      });
      setMessage(`Autonomous agents completed: ${res.totalCreated} new recommendation(s) generated.`);
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent execution failed.');
    }
  };

  const approveRec = async (id: string) => {
    setError('');
    try {
      const res = await apiRequest<Record<string, unknown>>(`/agents/recommendations/${id}/approve`, { method: 'POST' });
      setMessage(`Approved & executed recommendation: ${JSON.stringify(res)}`);
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    }
  };

  const dismissRec = async (id: string) => {
    await apiRequest(`/agents/recommendations/${id}/dismiss`, { method: 'POST' });
    void loadAll();
  };

  const generate100LineAsn = () => {
    const skus = ['SKU-DOLO650', 'SKU-MET500', 'SKU-TELMA40', 'SKU-PAN40', 'SKU-AMLO5'];
    const lines = Array.from({ length: 100 }, (_, idx) => ({
      skuOrBarcode: skus[idx % skus.length],
      batchNo: `ASN100-${String(idx + 1).padStart(3, '0')}`,
      expiryDate: '2028-09-30',
      billedStrips: 10,
      freeSchemeStrips: 1,
      mrpPaise: 4200,
      ptrPaise: 2940,
      ptsPaise: 2650,
      gstBps: 1200,
    }));
    setAsnJson(JSON.stringify(lines, null, 2));
  };

  const submitInward = async () => {
    setError('');
    setMessage('');
    try {
      const lines = JSON.parse(asnJson);
      const res = await apiRequest<{ linesInwarded: number; totalBaseUnitsAdded: number; elapsedMs: number }>(
        '/purchases/inward-qr-asn',
        {
          method: 'POST',
          body: JSON.stringify({
            distributorId: selectedDist,
            supplierInvoiceNo: supplierInvNo,
            invoiceDate: new Date().toISOString().slice(0, 10),
            inwardMode: 'QR_ASN',
            lines,
          }),
        }
      );
      setMessage(
        `Inwarded ${res.linesInwarded} line(s) (+${res.totalBaseUnitsAdded} base units) in ${res.elapsedMs} ms.`
      );
      setSupplierInvNo(`ASN-${Date.now().toString().slice(-5)}`);
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'QR/ASN inwarding failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Purchases, QR/ASN Inwarding & AI Procurement</h1>
          <p className="text-xs text-slate-500">Zero-typing Stage 3 ASN inwarding, 10+1/CD margin optimizer, and 120-day expiry debit notes</p>
        </div>
        {can('agents:run') && (
          <button
            type="button"
            onClick={() => void runAgents()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
          >
            <Sparkles className="h-4 w-4" /> Run Procurement & Expiry Agents
          </button>
        )}
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="flex gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 text-xs font-medium">
        {[
          { id: 'agents', label: `AI Agents (${recs.filter((r) => r.status === 'PENDING').length} pending)` },
          { id: 'inward', label: 'QR / ASN Invoice Inwarding' },
          { id: 'orders', label: `Purchase Orders (${orders.length})` },
          { id: 'debit-notes', label: `Expiry Debit Notes (${debitNotes.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as 'agents' | 'inward' | 'orders' | 'debit-notes')}
            className={`px-3 py-1.5 rounded-lg ${tab === t.id ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'agents' && (
        <div className="space-y-3">
          {recs.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500">
              No AI recommendations yet. Click "Run Procurement & Expiry Agents" to analyze store velocity and 120-day expiry risk.
            </div>
          ) : (
            recs.map((r) => (
              <div key={String(r.id)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 max-w-2xl">
                  <div className="flex items-center gap-2">
                    <Bot className="h-4 w-4 text-teal-700" />
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                      {String(r.agent_type).replace(/_/g, ' ')}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">{String(r.status)}</span>
                  </div>
                  <div className="text-sm font-semibold">{String(r.title)}</div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{String(r.summary)}</p>
                </div>
                {r.status === 'PENDING' && can('agents:approve') && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void approveRec(String(r.id))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
                    >
                      <Check className="h-3.5 w-3.5" /> Approve & Execute
                    </button>
                    <button
                      type="button"
                      onClick={() => void dismissRec(String(r.id))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'inward' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <QrCode className="h-4 w-4 text-teal-700" /> Zero-Typing QR / ASN Distributor Inwarding
            </div>
            <button
              type="button"
              onClick={generate100LineAsn}
              className="px-2.5 py-1 rounded border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300"
            >
              Load 100-Line Stage 3 ASN Benchmark Payload
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-500 mb-1">Distributor</label>
              <select value={selectedDist} onChange={(e) => setSelectedDist(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                {distributors.map((d) => (
                  <option key={String(d.id)} value={String(d.id)}>
                    {String(d.name)} ({String(d.default_scheme)} | {String(d.connector_type)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Supplier Invoice No.</label>
              <input value={supplierInvNo} onChange={(e) => setSupplierInvNo(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
          </div>
          <div>
            <label className="block text-slate-500 mb-1">Scanned QR / ASN Line Items JSON</label>
            <textarea rows={10} value={asnJson} onChange={(e) => setAsnJson(e.target.value)} className="w-full p-2.5 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <button
            type="button"
            onClick={() => void submitInward()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white font-medium hover:bg-teal-800"
          >
            <FileCheck2 className="h-4 w-4" /> Post Inward Stock to Ledger
          </button>
        </div>
      )}

      {tab === 'orders' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="p-3">PO Number</th>
                <th className="p-3">Distributor</th>
                <th className="p-3">Source</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Amount</th>
                <th className="p-3">Rationale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {orders.map((o) => (
                <tr key={String(o.id)}>
                  <td className="p-3 font-medium">{String(o.po_number)}</td>
                  <td className="p-3">{String(o.distributor_name)}</td>
                  <td className="p-3">{String(o.source)}</td>
                  <td className="p-3">{String(o.status)}</td>
                  <td className="p-3 text-right font-medium">{formatInr(Number(o.total_paise))}</td>
                  <td className="p-3 text-slate-500">{String(o.rationale ?? '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'debit-notes' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="p-3">Debit Note</th>
                <th className="p-3">Distributor</th>
                <th className="p-3">Reason</th>
                <th className="p-3 text-right">Value</th>
                <th className="p-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {debitNotes.map((dn) => (
                <tr key={String(dn.id)}>
                  <td className="p-3 font-medium">{String(dn.debit_note_no)}</td>
                  <td className="p-3">{String(dn.distributor_name)}</td>
                  <td className="p-3">{String(dn.reason)}</td>
                  <td className="p-3 text-right font-medium">{formatInr(Number(dn.total_paise))}</td>
                  <td className="p-3 text-slate-500">{formatDate(String(dn.created_at))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
