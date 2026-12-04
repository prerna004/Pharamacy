import React, { useCallback, useEffect, useState } from 'react';
import { AlertOctagon, ArrowRightLeft, Plus, ShieldAlert, Upload } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatDate, formatInr, scheduleBadgeClass } from '../lib/format';

interface BatchRow {
  id: string;
  medicine_id: string;
  brand_name: string;
  salt_composition: string;
  strength: string;
  schedule_class: string;
  batch_no: string;
  expiry_date: string;
  days_to_expiry: number;
  mrp_paise: number;
  ptr_paise: number;
  available_base_units: number;
  quarantined_base_units: number;
  damaged_base_units: number;
  base_unit_name: string;
  status: string;
  vrs_status: string;
  recall_reason: string | null;
  cold_chain_breach: number;
  distributor_name: string;
}

export function InventoryPage() {
  const { stores, activeStoreId, can } = useAuth();
  const [tab, setTab] = useState<'batches' | 'ledger'>('batches');
  const [filter, setFilter] = useState<'all' | 'near-expiry' | 'expired' | 'recalled'>('all');
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [ledger, setLedger] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Modals
  const [adjustBatch, setAdjustBatch] = useState<BatchRow | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('0');
  const [adjustType, setAdjustType] = useState<'ADJUSTMENT' | 'DAMAGE' | 'EXPIRY_WRITE_OFF'>('ADJUSTMENT');
  const [adjustReason, setAdjustReason] = useState('');
  const [coldChainBreach, setColdChainBreach] = useState(false);

  const [transferBatch, setTransferBatch] = useState<BatchRow | null>(null);
  const [transferToStore, setTransferToStore] = useState('');
  const [transferQty, setTransferQty] = useState('10');

  const [recallOpen, setRecallOpen] = useState(false);
  const [recallBatchNo, setRecallBatchNo] = useState('');
  const [recallReason, setRecallReason] = useState('CDSCO Class II Recall');

  const [addMedOpen, setAddMedOpen] = useState(false);
  const [newMed, setNewMed] = useState({
    skuCode: '',
    brandName: '',
    genericName: '',
    saltComposition: '',
    strength: '',
    dosageForm: 'Tablet',
    manufacturer: '',
    barcode: '',
    scheduleClass: 'OTC',
  });

  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'skuCode,brandName,saltComposition,strength,dosageForm,manufacturer,barcode,scheduleClass\nSKU-DEMO1,Crocin 650,Paracetamol,650 mg,Tablet,GSK,8909990001111,OTC'
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, lRes] = await Promise.all([
        apiRequest<{ batches: BatchRow[] }>(`/inventory/batches?filter=${filter}`),
        apiRequest<{ entries: Array<Record<string, unknown>> }>('/inventory/ledger'),
      ]);
      setBatches(bRes.batches);
      setLedger(lRes.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load inventory.');
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const submitAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustBatch) return;
    setError('');
    try {
      await apiRequest('/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({
          batchId: adjustBatch.id,
          movementType: adjustType,
          deltaBaseUnits: parseInt(adjustDelta, 10),
          reason: adjustReason,
          coldChainBreach,
        }),
      });
      setAdjustBatch(null);
      setMessage('Inventory adjusted and recorded in stock ledger.');
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed.');
    }
  };

  const submitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferBatch || !transferToStore) return;
    setError('');
    try {
      await apiRequest('/inventory/transfer', {
        method: 'POST',
        body: JSON.stringify({
          toStoreId: transferToStore,
          batchId: transferBatch.id,
          quantityBaseUnits: parseInt(transferQty, 10),
        }),
      });
      setTransferBatch(null);
      setMessage('Inter-store stock transfer completed.');
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer failed.');
    }
  };

  const submitRecall = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest<{ message: string }>('/inventory/recall', {
        method: 'POST',
        body: JSON.stringify({ batchNo: recallBatchNo, reason: recallReason }),
      });
      setRecallOpen(false);
      setMessage(res.message);
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recall lockout failed.');
    }
  };

  const submitAddMed = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/catalog', {
        method: 'POST',
        body: JSON.stringify(newMed),
      });
      setAddMedOpen(false);
      setMessage(`Medicine ${newMed.brandName} added to catalog.`);
      void loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add medicine.');
    }
  };

  const submitCsv = async () => {
    setError('');
    try {
      const res = await apiRequest<{ imported: number; skippedDuplicates: number }>('/catalog/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText }),
      });
      setCsvOpen(false);
      setMessage(`Imported ${res.imported} medicine(s); skipped ${res.skippedDuplicates} duplicate(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV import failed.');
    }
  };

  const otherStores = stores.filter((s) => s.id !== activeStoreId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Inventory & Batch Traceability</h1>
          <p className="text-xs text-slate-500">FEFO batch stock, 120-day near-expiry, recalls, inter-store transfers, and auditable stock ledger</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('catalog:write') && (
            <>
              <button
                type="button"
                onClick={() => setAddMedOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
              >
                <Plus className="h-3.5 w-3.5" /> Add Medicine
              </button>
              <button
                type="button"
                onClick={() => setCsvOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Upload className="h-3.5 w-3.5" /> CSV Import
              </button>
            </>
          )}
          {can('inventory:recall') && (
            <button
              type="button"
              onClick={() => setRecallOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700"
            >
              <ShieldAlert className="h-3.5 w-3.5" /> Recall Batch
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab('batches')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${tab === 'batches' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            Batch Inventory ({batches.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('ledger')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${tab === 'ledger' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            Stock Movement Ledger ({ledger.length})
          </button>
        </div>

        {tab === 'batches' && (
          <div className="flex gap-1.5 text-xs">
            {(['all', 'near-expiry', 'expired', 'recalled'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`px-2.5 py-1 rounded-md border ${
                  filter === f
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                {f === 'near-expiry' ? 'Near-Expiry (120d)' : f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
        )}
      </div>

      {tab === 'batches' ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading batch records...</div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="p-3">Medicine & Salt</th>
                  <th className="p-3">Batch</th>
                  <th className="p-3">Expiry</th>
                  <th className="p-3 text-right">MRP</th>
                  <th className="p-3 text-right">Available</th>
                  <th className="p-3">Status / VRS</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="p-3">
                      <div className="font-medium text-sm flex items-center gap-1.5">
                        {b.brand_name}
                        <span className={`text-[10px] px-1.5 py-0.5 rounded border ${scheduleBadgeClass(b.schedule_class)}`}>
                          {b.schedule_class}
                        </span>
                      </div>
                      <div className="text-slate-500">{b.salt_composition} | {b.strength}</div>
                    </td>
                    <td className="p-3 font-mono">{b.batch_no}</td>
                    <td className="p-3">
                      <div>{formatDate(b.expiry_date)}</div>
                      {b.days_to_expiry <= 120 && b.days_to_expiry > 0 && (
                        <span className="text-[10px] text-amber-700 dark:text-amber-400 font-medium">
                          {b.days_to_expiry} days left
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-right">{formatInr(b.mrp_paise)}</td>
                    <td className="p-3 text-right font-semibold">
                      {b.available_base_units} {b.base_unit_name}
                      {b.quarantined_base_units > 0 && (
                        <div className="text-[10px] text-red-600">Quarantined: {b.quarantined_base_units}</div>
                      )}
                    </td>
                    <td className="p-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-medium ${
                          b.status === 'ACTIVE'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                        }`}
                      >
                        {b.status} ({b.vrs_status})
                      </span>
                      {b.recall_reason && <div className="text-[10px] text-red-600 mt-0.5">{b.recall_reason}</div>}
                    </td>
                    <td className="p-3 text-right space-x-2">
                      {can('inventory:adjust') && (
                        <button
                          type="button"
                          onClick={() => {
                            setAdjustBatch(b);
                            setAdjustDelta('0');
                            setAdjustReason('');
                          }}
                          className="text-teal-700 dark:text-teal-400 hover:underline"
                        >
                          Adjust
                        </button>
                      )}
                      {can('inventory:transfer') && otherStores.length > 0 && b.status === 'ACTIVE' && b.available_base_units > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setTransferBatch(b);
                            setTransferToStore(otherStores[0].id);
                          }}
                          className="text-slate-600 dark:text-slate-300 hover:underline inline-flex items-center gap-0.5"
                        >
                          <ArrowRightLeft className="h-3 w-3" /> Transfer
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="p-3">Timestamp</th>
                <th className="p-3">Medicine / Batch</th>
                <th className="p-3">Movement</th>
                <th className="p-3 text-right">Delta</th>
                <th className="p-3 text-right">Balance</th>
                <th className="p-3">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {ledger.map((row) => (
                <tr key={String(row.id)}>
                  <td className="p-3 text-slate-500">{String(row.created_at).slice(0, 19).replace('T', ' ')}</td>
                  <td className="p-3">
                    <span className="font-medium">{String(row.brand_name)}</span> ({String(row.batch_no)})
                  </td>
                  <td className="p-3 font-mono">{String(row.movement_type)}</td>
                  <td className={`p-3 text-right font-semibold ${Number(row.delta_base_units) < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                    {Number(row.delta_base_units) > 0 ? `+${row.delta_base_units}` : String(row.delta_base_units)}
                  </td>
                  <td className="p-3 text-right">{String(row.balance_after_base_units)}</td>
                  <td className="p-3 text-slate-500">{String(row.reason ?? '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Adjust Stock Modal */}
      {adjustBatch && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={(e) => void submitAdjust(e)} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold">Adjust Stock: {adjustBatch.brand_name} ({adjustBatch.batch_no})</h3>
            <select value={adjustType} onChange={(e) => setAdjustType(e.target.value as 'ADJUSTMENT' | 'DAMAGE' | 'EXPIRY_WRITE_OFF')} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
              <option value="ADJUSTMENT">Physical Stock Reconciliation</option>
              <option value="DAMAGE">Damaged Stock Write-off</option>
              <option value="EXPIRY_WRITE_OFF">Expired Stock Write-off</option>
            </select>
            <input type="number" value={adjustDelta} onChange={(e) => setAdjustDelta(e.target.value)} placeholder="Delta base units (e.g. -10 or +20)" className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input type="text" value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} placeholder="Mandatory audit reason..." className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={coldChainBreach} onChange={(e) => setColdChainBreach(e.target.checked)} />
              Record cold-chain temperature excursion
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdjustBatch(null)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-medium">Save Adjustment</button>
            </div>
          </form>
        </div>
      )}

      {/* Inter-Store Transfer Modal */}
      {transferBatch && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={(e) => void submitTransfer(e)} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold">Inter-Store Transfer: {transferBatch.brand_name}</h3>
            <select value={transferToStore} onChange={(e) => setTransferToStore(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
              {otherStores.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
              ))}
            </select>
            <input type="number" min={1} max={transferBatch.available_base_units} value={transferQty} onChange={(e) => setTransferQty(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTransferBatch(null)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-medium">Execute Transfer</button>
            </div>
          </form>
        </div>
      )}

      {/* Recall Modal */}
      {recallOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={(e) => void submitRecall(e)} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold flex items-center gap-2 text-red-600">
              <AlertOctagon className="h-4 w-4" /> Immediate Batch Recall Lockout
            </h3>
            <input type="text" value={recallBatchNo} onChange={(e) => setRecallBatchNo(e.target.value)} placeholder="Batch No (e.g. DL-24K)" className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input type="text" value={recallReason} onChange={(e) => setRecallReason(e.target.value)} placeholder="Recall reason" className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRecallOpen(false)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-medium">Lock Batch Immediately</button>
            </div>
          </form>
        </div>
      )}

      {/* Add Medicine Modal */}
      {addMedOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={(e) => void submitAddMed(e)} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-5 space-y-2.5 text-xs">
            <h3 className="text-sm font-semibold">Add Medicine to Catalog</h3>
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="SKU Code *" value={newMed.skuCode} onChange={(e) => setNewMed({ ...newMed, skuCode: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
              <input placeholder="Brand Name *" value={newMed.brandName} onChange={(e) => setNewMed({ ...newMed, brandName: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
              <input placeholder="Generic Name *" value={newMed.genericName} onChange={(e) => setNewMed({ ...newMed, genericName: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
              <input placeholder="Salt Composition *" value={newMed.saltComposition} onChange={(e) => setNewMed({ ...newMed, saltComposition: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
              <input placeholder="Strength (e.g. 500 mg) *" value={newMed.strength} onChange={(e) => setNewMed({ ...newMed, strength: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
              <input placeholder="Manufacturer *" value={newMed.manufacturer} onChange={(e) => setNewMed({ ...newMed, manufacturer: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
              <input placeholder="Barcode (EAN/GTIN)" value={newMed.barcode} onChange={(e) => setNewMed({ ...newMed, barcode: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
              <select value={newMed.scheduleClass} onChange={(e) => setNewMed({ ...newMed, scheduleClass: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                <option value="OTC">OTC</option>
                <option value="H">Schedule H</option>
                <option value="H1">Schedule H1</option>
                <option value="H2">Schedule H2</option>
                <option value="X">Schedule X</option>
                <option value="NDPS">NDPS</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddMedOpen(false)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-medium">Create Medicine</button>
            </div>
          </form>
        </div>
      )}

      {/* CSV Bulk Import Modal */}
      {csvOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold">Bulk CSV Catalog Import (with Deduplication)</h3>
            <textarea rows={6} value={csvText} onChange={(e) => setCsvText(e.target.value)} className="w-full p-2.5 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCsvOpen(false)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
              <button type="button" onClick={() => void submitCsv()} className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-medium">Import CSV</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
