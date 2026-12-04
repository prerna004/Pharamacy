import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Building2, CheckCircle2, Plus, RotateCcw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

export function HospitalPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'orders' | 'admissions' | 'crash-carts' | 'narcotics' | 'fhir'>('orders');
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [admissions, setAdmissions] = useState<Array<Record<string, unknown>>>([]);
  const [crashCarts, setCrashCarts] = useState<Array<Record<string, unknown>>>([]);
  const [narcotics, setNarcotics] = useState<Array<Record<string, unknown>>>([]);
  const [fhirBundle, setFhirBundle] = useState<Record<string, unknown> | null>(null);
  const [meds, setMeds] = useState<Array<{ id: string; brand_name: string }>>([]);

  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const [orderForm, setOrderForm] = useState({
    admissionId: 'adm-001',
    medicineId: 'med-19',
    doseText: '4.5 g IV',
    route: 'IV',
    frequency: 'TDS',
    totalBaseUnits: 3,
    isUrgent: true,
  });

  // Bedside eMAR scan modal
  const [emarOrder, setEmarOrder] = useState<Record<string, unknown> | null>(null);
  const [wristbandScan, setWristbandScan] = useState('');
  const [unitBarcodeScan, setUnitBarcodeScan] = useState('');
  const [adminUnits, setAdminUnits] = useState('1');

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [oRes, aRes, cRes, nRes, mRes] = await Promise.all([
        apiRequest<{ orders: Array<Record<string, unknown>> }>('/hospital/orders'),
        apiRequest<{ admissions: Array<Record<string, unknown>> }>('/hospital/admissions'),
        apiRequest<{ crashCarts: Array<Record<string, unknown>> }>('/hospital/crash-carts'),
        apiRequest<{ logs: Array<Record<string, unknown>> }>('/hospital/narcotics'),
        apiRequest<{ items: Array<{ id: string; brand_name: string }> }>('/catalog/search?limit=30'),
      ]);
      setOrders(oRes.orders);
      setAdmissions(aRes.admissions);
      setCrashCarts(cRes.crashCarts);
      setNarcotics(nRes.logs);
      setMeds(mRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load hospital dispensary records. Switch to the Hospital Dispensary store if viewing from Retail.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const dispenseOrder = async (orderId: string) => {
    setError('');
    try {
      const res = await apiRequest<{ status: string; batchNo: string }>(`/hospital/orders/${orderId}/dispense`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setMessage(`Unit-dose kit dispensed from batch ${res.batchNo} (${res.status}). Ready for bedside nurse eMAR scan.`);
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dispense failed.');
    }
  };

  const submitEmar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emarOrder) return;
    setError('');
    try {
      await apiRequest('/hospital/emar/administer', {
        method: 'POST',
        body: JSON.stringify({
          orderId: String(emarOrder.id),
          scannedPatientWristband: wristbandScan,
          scannedUnitBarcode: unitBarcodeScan,
          administeredUnits: Number(adminUnits) || 1,
        }),
      });
      setEmarOrder(null);
      setMessage('Bedside 5-rights eMAR verification passed and dose recorded as ADMINISTERED.');
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bedside verification failed.');
    }
  };

  const returnDose = async (orderId: string) => {
    setError('');
    try {
      await apiRequest(`/hospital/orders/${orderId}/return`, {
        method: 'POST',
        body: JSON.stringify({ units: 1, isDamaged: false }),
      });
      setMessage('1 unused unit returned from ward to hospital stock.');
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nurse return failed.');
    }
  };

  const createDoctorOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/hospital/orders', {
        method: 'POST',
        body: JSON.stringify(orderForm),
      });
      setNewOrderOpen(false);
      setMessage('Inpatient medication order created.');
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create order.');
    }
  };

  const loadFhir = async () => {
    const res = await apiRequest<Record<string, unknown>>('/fhir/MedicationRequest');
    setFhirBundle(res);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Hospital IPD / OPD Dispensary & eMAR</h1>
          <p className="text-xs text-slate-500">Ward indents, unit-dose dispensing, 5-rights bedside eMAR verification, crash carts, and HL7 FHIR R4</p>
        </div>
        {can('hospital:order') && (
          <button
            type="button"
            onClick={() => setNewOrderOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
          >
            <Plus className="h-3.5 w-3.5" /> New Doctor Order
          </button>
        )}
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 text-xs font-medium">
        {[
          { id: 'orders', label: `Ward Orders & eMAR (${orders.length})` },
          { id: 'admissions', label: `Admissions (${admissions.length})` },
          { id: 'crash-carts', label: `OT/ICU Crash Carts (${crashCarts.length})` },
          { id: 'narcotics', label: `Narcotic Vault Logs (${narcotics.length})` },
          { id: 'fhir', label: 'HL7 FHIR R4 API' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id as typeof tab);
              if (t.id === 'fhir') void loadFhir();
            }}
            className={`px-3 py-1.5 rounded-lg ${tab === t.id ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'orders' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <th className="p-3">Patient / Ward</th>
                <th className="p-3">Medication & Dose</th>
                <th className="p-3">Ordered / Dispensed</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Workflow Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {orders.map((o) => (
                <tr key={String(o.id)}>
                  <td className="p-3">
                    <div className="font-medium text-sm">{String(o.patientName)} ({String(o.uhid)})</div>
                    <div className="text-slate-500">{String(o.ward_name)} | Bed {String(o.bed_no)}</div>
                  </td>
                  <td className="p-3">
                    <div className="font-medium flex items-center gap-1.5">
                      {String(o.brand_name)}
                      {Boolean(o.is_urgent) && (
                        <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-semibold">STAT</span>
                      )}
                    </div>
                    <div className="text-slate-500">{String(o.dose_text)} | {String(o.route)} | {String(o.frequency)}</div>
                  </td>
                  <td className="p-3">
                    {String(o.dispensed_base_units)} / {String(o.total_base_units)} units
                  </td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-medium">{String(o.status)}</span>
                  </td>
                  <td className="p-3 text-right space-x-2">
                    {can('hospital:dispense') && (o.status === 'PRESCRIBED' || o.status === 'PARTIAL') && (
                      <button
                        type="button"
                        onClick={() => void dispenseOrder(String(o.id))}
                        className="px-2.5 py-1 rounded bg-teal-700 text-white font-medium"
                      >
                        Dispense Kit
                      </button>
                    )}
                    {can('hospital:emar') && (o.status === 'DISPENSED' || o.status === 'PARTIAL') && (
                      <button
                        type="button"
                        onClick={() => {
                          setEmarOrder(o);
                          setWristbandScan(String(o.uhid));
                          setUnitBarcodeScan(String(o.medicine_barcode ?? ''));
                        }}
                        className="px-2.5 py-1 rounded bg-sky-700 text-white font-medium inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="h-3 w-3" /> Bedside eMAR
                      </button>
                    )}
                    {can('hospital:dispense', 'hospital:emar') && Number(o.dispensed_base_units) > Number(o.returned_base_units) && (
                      <button
                        type="button"
                        onClick={() => void returnDose(String(o.id))}
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1"
                      >
                        <RotateCcw className="h-3 w-3" /> Return 1
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'admissions' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {admissions.map((a) => (
            <div key={String(a.id)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs space-y-1">
              <div className="flex justify-between font-semibold text-sm">
                <span>{String(a.patientName)} ({String(a.uhid)})</span>
                <span className="text-teal-700">{String(a.status)}</span>
              </div>
              <div>{String(a.ward_name)} | Bed: {String(a.bed_no)} | Adm: {String(a.admission_no)}</div>
              <div className="text-slate-500">Diagnosis: {String(a.diagnosis)} | Attending: {String(a.doctor_name)}</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'crash-carts' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {crashCarts.map((c) => (
            <div key={String(c.id)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs space-y-1">
              <div className="flex justify-between font-semibold text-sm">
                <span className="flex items-center gap-1.5"><Building2 className="h-4 w-4 text-teal-700" /> {String(c.cart_code)}</span>
                <span>Seal: {String(c.seal_no)}</span>
              </div>
              <div className="text-slate-500">Ward: {String(c.ward_name)}</div>
              <pre className="mt-2 p-2 rounded bg-slate-50 dark:bg-slate-800 overflow-x-auto">{String(c.items_json)}</pre>
            </div>
          ))}
        </div>
      )}

      {tab === 'narcotics' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs">
          {narcotics.length === 0 ? (
            <div className="text-slate-500 py-4">No OT/ICU narcotic consumption entries recorded yet.</div>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <th className="py-2">Medicine</th>
                  <th className="py-2">Batch</th>
                  <th className="py-2">Action</th>
                  <th className="py-2">Units</th>
                  <th className="py-2">Witnessed By</th>
                </tr>
              </thead>
              <tbody>
                {narcotics.map((n) => (
                  <tr key={String(n.id)} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2">{String(n.brand_name)}</td>
                    <td className="py-2 font-mono">{String(n.batch_no)}</td>
                    <td className="py-2">{String(n.action)}</td>
                    <td className="py-2">{String(n.quantity_base_units)}</td>
                    <td className="py-2">{String(n.witnessed_by)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'fhir' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs space-y-2">
          <div className="flex items-center justify-between">
            <div className="font-semibold flex items-center gap-1.5">
              <Activity className="h-4 w-4 text-teal-700" /> Live HL7 FHIR R4 Bundle (/api/v1/fhir/MedicationRequest)
            </div>
            <a href="/api/v1/fhir/metadata" target="_blank" rel="noreferrer" className="text-teal-700 hover:underline">
              CapabilityStatement
            </a>
          </div>
          <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 overflow-x-auto max-h-96">
            {JSON.stringify(fhirBundle, null, 2)}
          </pre>
        </div>
      )}

      {/* Bedside eMAR Verification Modal */}
      {emarOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={(e) => void submitEmar(e)} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-sky-700" /> 5-Rights Bedside Barcode Verification
            </h3>
            <p className="text-slate-500">
              Patient: <strong>{String(emarOrder.patientName)}</strong> ({String(emarOrder.uhid)}) | Med: <strong>{String(emarOrder.brand_name)}</strong>
            </p>
            <div>
              <label className="block text-slate-500 mb-1">Scan Patient Wristband Barcode (UHID)</label>
              <input value={wristbandScan} onChange={(e) => setWristbandScan(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Scan Unit-Dose Pack Barcode</label>
              <input value={unitBarcodeScan} onChange={(e) => setUnitBarcodeScan(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Administered Units</label>
              <input type="number" min={1} value={adminUnits} onChange={(e) => setAdminUnits(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEmarOrder(null)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded bg-sky-700 text-white font-medium">Verify & Administer</button>
            </div>
          </form>
        </div>
      )}

      {/* Doctor Order Modal */}
      {newOrderOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={(e) => void createDoctorOrder(e)} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-5 space-y-2.5 text-xs">
            <h3 className="text-sm font-semibold">Create Inpatient Medication Order</h3>
            <select value={orderForm.admissionId} onChange={(e) => setOrderForm({ ...orderForm, admissionId: e.target.value })} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
              {admissions.filter((a) => a.status === 'ADMITTED').map((a) => (
                <option key={String(a.id)} value={String(a.id)}>
                  {String(a.patientName)} ({String(a.bed_no)})
                </option>
              ))}
            </select>
            <select value={orderForm.medicineId} onChange={(e) => setOrderForm({ ...orderForm, medicineId: e.target.value })} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
              {meds.map((m) => (
                <option key={m.id} value={m.id}>{m.brand_name}</option>
              ))}
            </select>
            <div className="grid grid-cols-3 gap-2">
              <input value={orderForm.doseText} onChange={(e) => setOrderForm({ ...orderForm, doseText: e.target.value })} placeholder="Dose" className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
              <input value={orderForm.frequency} onChange={(e) => setOrderForm({ ...orderForm, frequency: e.target.value })} placeholder="Freq" className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
              <input type="number" min={1} value={orderForm.totalBaseUnits} onChange={(e) => setOrderForm({ ...orderForm, totalBaseUnits: Number(e.target.value) })} className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={orderForm.isUrgent} onChange={(e) => setOrderForm({ ...orderForm, isUrgent: e.target.checked })} />
              Mark as STAT / Urgent Ward Indent
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setNewOrderOpen(false)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded bg-teal-700 text-white font-medium">Submit Order</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
