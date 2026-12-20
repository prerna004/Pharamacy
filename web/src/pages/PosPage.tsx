import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  Barcode,
  CheckCircle2,
  CreditCard,
  PauseCircle,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { InvoicePrintModal, PrintableInvoice } from '../components/InvoicePrintModal';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatDate, formatInr, scheduleBadgeClass } from '../lib/format';
import { cacheCatalogItems, CachedCatalogItem, queueOfflineSale, searchOfflineCatalog } from '../lib/offlineStore';

interface CartLine {
  medicineId: string;
  batchId: string;
  brandName: string;
  saltComposition: string;
  strength: string;
  scheduleClass: string;
  batchNo: string;
  expiryDate: string;
  stripMrpPaise: number;
  stripsPerBox: number;
  unitsPerStrip: number;
  allowLooseSale: boolean;
  baseUnitName: string;
  availableBaseUnits: number;
  sellingUnit: 'BOX' | 'STRIP' | 'LOOSE';
  quantity: number;
  discountBps: number;
  batches: CachedCatalogItem['batches'];
}

interface ScreenResponse {
  totals: {
    subtotalPaise: number;
    discountPaise: number;
    taxablePaise: number;
    gstPaise: number;
    cgstPaise: number;
    sgstPaise: number;
    roundOffPaise: number;
    totalPaise: number;
  };
  lines: Array<{
    medicineId: string;
    batchId: string;
    pricing: { baseUnits: number; lineTotalPaise: number; dpcoCeilingExceeded: boolean };
    statutory: { valid: boolean; missingFields: string[]; legalNote: string };
    batchBlockedReason: string | null;
  }>;
  cds: {
    screeningCompleteness: string;
    missingClinicalContext: string[];
    highestSeverity: number;
    requiresPharmacistOverride: boolean;
    warnings: Array<{
      id: string;
      category: string;
      severity: number;
      affectedMedicines: string[];
      concern: string;
      reference: string;
      recommendedAction: string;
      counselingPrompt: string;
    }>;
    statusMessage: string;
  };
}

export function PosPage() {
  const { user, can } = useAuth();
  const [searchParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState(searchParams.get('q') ?? '');
  const [searchLatencyMs, setSearchLatencyMs] = useState<number | null>(null);
  const [results, setResults] = useState<CachedCatalogItem[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);

  const [patients, setPatients] = useState<Array<{ id: string; uhid: string; fullName: string; allergies: string[] }>>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [screening, setScreening] = useState<ScreenResponse | null>(null);

  // Statutory fields for H/H1/X/NDPS
  const [doctorName, setDoctorName] = useState('');
  const [doctorRegNo, setDoctorRegNo] = useState('');
  const [patientNameStat, setPatientNameStat] = useState('');
  const [patientAddressStat, setPatientAddressStat] = useState('');
  const [patientIdProofStat, setPatientIdProofStat] = useState('');
  const [prescriptionId, setPrescriptionId] = useState('');
  const [ddiOverrideReason, setDdiOverrideReason] = useState('');

  // Split payments
  const [payMethod1, setPayMethod1] = useState<'UPI' | 'CASH' | 'CARD' | 'KHATA'>('UPI');
  const [payAmount1Inr, setPayAmount1Inr] = useState<string>('');
  const [payMethod2, setPayMethod2] = useState<'NONE' | 'CASH' | 'CARD' | 'UPI'>('NONE');
  const [payAmount2Inr, setPayAmount2Inr] = useState<string>('0');

  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Substitute modal
  const [subModalItem, setSubModalItem] = useState<{ medicineId: string; brandName: string; substitutes: Array<Record<string, unknown>> } | null>(null);
  // Held carts & recent invoices
  const [heldCarts, setHeldCarts] = useState<Array<{ id: string; label: string; cart_json: string; patient_id: string | null }>>([]);
  const [recentSales, setRecentSales] = useState<Array<{ id: string; invoice_no: string; total_paise: number; status: string; created_at: string }>>([]);
  const [activeInvoice, setActiveInvoice] = useState<PrintableInvoice | null>(null);
  const [returnTargetSaleId, setReturnTargetSaleId] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState('Customer returned unused sealed strip');

  const loadSideData = useCallback(async () => {
    try {
      const [patRes, holdRes, salesRes] = await Promise.all([
        apiRequest<{ patients: Array<{ id: string; uhid: string; fullName: string; allergies: string[] }> }>('/patients'),
        apiRequest<{ carts: Array<{ id: string; label: string; cart_json: string; patient_id: string | null }> }>('/pos/held-carts'),
        apiRequest<{ sales: Array<{ id: string; invoice_no: string; total_paise: number; status: string; created_at: string }> }>('/pos/sales'),
      ]);
      setPatients(patRes.patients);
      setHeldCarts(holdRes.carts);
      setRecentSales(salesRes.sales.slice(0, 8));
    } catch {
      // Offline mode fallback: side lists stay empty or cached
    }
  }, []);

  useEffect(() => {
    void loadSideData();
  }, [loadSideData]);

  // Catalog search (online + IndexedDB offline fallback)
  const runSearch = useCallback(async (qText: string, isBarcode = false) => {
    const start = performance.now();
    try {
      const endpoint = isBarcode
        ? `/catalog/search?barcode=${encodeURIComponent(qText)}`
        : `/catalog/search?q=${encodeURIComponent(qText)}&limit=18`;
      const res = await apiRequest<{ items: CachedCatalogItem[]; elapsedMs: number }>(endpoint);
      setResults(res.items);
      setSearchLatencyMs(res.elapsedMs);
      void cacheCatalogItems(res.items);
    } catch {
      const offlineItems = await searchOfflineCatalog(qText, isBarcode ? qText : undefined);
      setResults(offlineItems);
      setSearchLatencyMs(Number((performance.now() - start).toFixed(1)));
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void runSearch(query, /^\d{8,14}$/.test(query.trim()) || query.trim().startsWith('(01)'));
    }, 90);
    return () => clearTimeout(t);
  }, [query, runSearch]);

  // Keyboard shortcuts for counter efficiency (F2 search, F4 hold, F9 checkout)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F4' && cart.length > 0) {
        e.preventDefault();
        void handleHoldCart();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  // Live pre-checkout screening whenever cart or patient changes
  useEffect(() => {
    if (cart.length === 0) {
      setScreening(null);
      setPayAmount1Inr('');
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<ScreenResponse>('/pos/screen', {
          method: 'POST',
          body: JSON.stringify({
            patientId: selectedPatientId || null,
            items: cart.map((c) => ({
              medicineId: c.medicineId,
              batchId: c.batchId,
              sellingUnit: c.sellingUnit,
              quantity: c.quantity,
              discountBps: c.discountBps,
            })),
            statutory: {
              doctorName,
              doctorRegNo,
              patientName: patientNameStat,
              patientAddress: patientAddressStat,
              patientIdProof: patientIdProofStat,
              prescriptionId,
            },
          }),
        });
        setScreening(res);
        setPayAmount1Inr((res.totals.totalPaise / 100).toFixed(2));
      } catch {
        // Offline fallback total calculation
        setScreening(null);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [cart, selectedPatientId, doctorName, doctorRegNo, patientNameStat, patientAddressStat, patientIdProofStat, prescriptionId]);

  const addMedicineToCart = (med: CachedCatalogItem) => {
    setError('');
    const batch = med.fefoBatch ?? med.batches.find((b) => b.status === 'ACTIVE' && b.available_base_units > 0);
    if (!batch) {
      setError(`No active sellable stock for ${med.brand_name}. Check recalled/expired batches in Inventory.`);
      return;
    }
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.medicineId === med.id && l.batchId === batch.id && l.sellingUnit === 'STRIP');
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          medicineId: med.id,
          batchId: batch.id,
          brandName: med.brand_name,
          saltComposition: med.salt_composition,
          strength: med.strength,
          scheduleClass: med.schedule_class,
          batchNo: batch.batch_no,
          expiryDate: batch.expiry_date,
          stripMrpPaise: batch.mrp_paise,
          stripsPerBox: med.strips_per_box,
          unitsPerStrip: med.units_per_strip,
          allowLooseSale: med.allow_loose_sale,
          baseUnitName: med.base_unit_name,
          availableBaseUnits: batch.available_base_units,
          sellingUnit: 'STRIP',
          quantity: 1,
          discountBps: 0,
          batches: med.batches,
        },
      ];
    });
  };

  const openSubstitutes = async (line: CartLine) => {
    try {
      const res = await apiRequest<{ substitutes: Array<Record<string, unknown>> }>(`/catalog/${line.medicineId}/substitutes`);
      setSubModalItem({ medicineId: line.medicineId, brandName: line.brandName, substitutes: res.substitutes });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load substitutes.');
    }
  };

  const swapWithSubstitute = (sub: Record<string, unknown>) => {
    if (!subModalItem || !sub.fefo_batch_id) return;
    setCart((prev) =>
      prev.map((line) =>
        line.medicineId === subModalItem.medicineId
          ? {
              ...line,
              medicineId: String(sub.id),
              batchId: String(sub.fefo_batch_id),
              brandName: String(sub.brand_name),
              stripMrpPaise: Number(sub.fefo_mrp_paise ?? line.stripMrpPaise),
              availableBaseUnits: Number(sub.available_units ?? line.availableBaseUnits),
            }
          : line
      )
    );
    setSubModalItem(null);
    setNotice(`Swapped to bioequivalent substitute: ${String(sub.brand_name)}.`);
  };

  const handleHoldCart = async () => {
    if (cart.length === 0) return;
    try {
      await apiRequest('/pos/held-carts', {
        method: 'POST',
        body: JSON.stringify({
          label: `Hold (${cart[0].brandName}${cart.length > 1 ? ` +${cart.length - 1}` : ''})`,
          patientId: selectedPatientId || null,
          cart,
        }),
      });
      setCart([]);
      setNotice('Cart placed on hold.');
      void loadSideData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to hold cart.');
    }
  };

  const restoreHeldCart = async (hold: { id: string; cart_json: string; patient_id: string | null }) => {
    setCart(JSON.parse(hold.cart_json) as CartLine[]);
    setSelectedPatientId(hold.patient_id ?? '');
    await apiRequest(`/pos/held-carts/${hold.id}`, { method: 'DELETE' });
    void loadSideData();
  };

  const needsStatutoryDetails = cart.some((c) => ['H', 'H1', 'X', 'NDPS'].includes(c.scheduleClass));

  const estimatedTotalPaise = cart.reduce((sum, line) => {
    const unitMrp =
      line.sellingUnit === 'BOX'
        ? line.stripMrpPaise * line.stripsPerBox
        : line.sellingUnit === 'LOOSE'
        ? Math.floor((line.stripMrpPaise * 2 + line.unitsPerStrip) / (2 * line.unitsPerStrip))
        : line.stripMrpPaise;
    const gross = unitMrp * line.quantity;
    const disc = Math.floor((gross * line.discountBps * 2 + 10000) / 20000);
    return sum + (gross - disc);
  }, 0);

  const handleCheckout = async () => {
    setError('');
    setNotice('');
    if (cart.length === 0) return;

    const fallbackPaise = screening?.totals.totalPaise ?? Math.round(estimatedTotalPaise / 100) * 100;
    const parsedAmt1 = Math.round(Number(payAmount1Inr || 0) * 100);
    const amt1Paise = parsedAmt1 > 0 ? parsedAmt1 : fallbackPaise;
    const amt2Paise = payMethod2 !== 'NONE' ? Math.round(Number(payAmount2Inr || 0) * 100) : 0;
    const payments = [{ method: payMethod1, amountPaise: amt1Paise }];
    if (payMethod2 !== 'NONE' && amt2Paise > 0) {
      payments.push({ method: payMethod2, amountPaise: amt2Paise });
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<PrintableInvoice>('/pos/checkout', {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey,
          patientId: selectedPatientId || null,
          prescriptionId: prescriptionId || null,
          ddiOverrideReason: ddiOverrideReason.trim() || undefined,
          items: cart.map((c) => ({
            medicineId: c.medicineId,
            batchId: c.batchId,
            sellingUnit: c.sellingUnit,
            quantity: c.quantity,
            discountBps: c.discountBps,
          })),
          payments,
          statutory: needsStatutoryDetails
            ? {
                doctorName,
                doctorRegNo,
                patientName: patientNameStat,
                patientAddress: patientAddressStat,
                patientIdProof: patientIdProofStat,
                prescriptionId: prescriptionId || undefined,
                hasScannedRx: Boolean(prescriptionId),
              }
            : undefined,
        }),
      });

      setActiveInvoice(res);
      setCart([]);
      setDdiOverrideReason('');
      setIdempotencyKey(crypto.randomUUID());
      setNotice(`Invoice ${res.sale.invoice_no} completed.`);
      void loadSideData();
      void runSearch(query);
    } catch (err) {
      // If network error and not a server 4xx validation block, allow eligible OTC offline billing
      if (!navigator.onLine || (err instanceof TypeError && err.message.includes('fetch'))) {
        if (needsStatutoryDetails) {
          setError('Offline safety block: Schedule H/H1/X/NDPS medicines cannot be billed without online verification.');
        } else {
          const approxTotal = screening?.totals.totalPaise ?? cart.reduce((s, c) => s + c.stripMrpPaise * c.quantity, 0);
          await queueOfflineSale({
            idempotencyKey,
            items: cart.map((c) => ({
              medicineId: c.medicineId,
              batchId: c.batchId,
              brandName: c.brandName,
              sellingUnit: c.sellingUnit,
              quantity: c.quantity,
              baseUnits: c.sellingUnit === 'LOOSE' ? c.quantity : c.quantity * c.unitsPerStrip,
              lineTotalPaise: c.stripMrpPaise * c.quantity,
            })),
            totalPaise: approxTotal,
            payments,
          });
          window.dispatchEvent(new Event('pharmaos-sync-updated'));
          setCart([]);
          setIdempotencyKey(crypto.randomUUID());
          setNotice('Offline Sale saved to local CRDT delta-sync queue. Will auto-sync on reconnection.');
        }
      } else {
        setError(err instanceof Error ? err.message : 'Checkout failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openInvoiceById = async (saleId: string) => {
    const inv = await apiRequest<PrintableInvoice>(`/pos/sales/${saleId}`);
    setActiveInvoice(inv);
  };

  const processFullReturn = async (saleId: string) => {
    try {
      const inv = await apiRequest<{
        sale: PrintableInvoice['sale'];
        items: Array<{ id: string; base_units_deducted: number; returned_base_units: number }>;
      }>(`/pos/sales/${saleId}`);
      const returnableItems = inv.items
        .map((it) => ({ saleItemId: it.id, returnBaseUnits: it.base_units_deducted - (it.returned_base_units ?? 0) }))
        .filter((it) => it.returnBaseUnits > 0);
      if (returnableItems.length === 0) {
        setError('All units on this invoice have already been returned.');
        return;
      }
      await apiRequest('/pos/returns', {
        method: 'POST',
        body: JSON.stringify({
          saleId,
          reason: returnReason,
          refundMethod: 'CASH',
          items: returnableItems,
        }),
      });
      setReturnTargetSaleId(null);
      setNotice('Sales return processed and stock ledger updated.');
      void loadSideData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process return.');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left: Barcode/Salt Search + Results */}
      <div className="xl:col-span-4 space-y-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
          <div className="flex items-center justify-between mb-2">
            <h1 className="text-sm font-semibold flex items-center gap-2">
              <Barcode className="h-4 w-4 text-teal-700" />
              Counter POS Search (F2)
            </h1>
            {searchLatencyMs !== null && (
              <span className="text-[11px] text-slate-500">{searchLatencyMs} ms</span>
            )}
          </div>
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Scan barcode / GS1 QR or search brand / salt..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="mt-3 space-y-2 max-h-[540px] overflow-y-auto pr-1">
            {results.map((med) => (
              <div
                key={med.id}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-teal-500 transition-colors flex items-start justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-sm font-medium truncate">{med.brand_name}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded border ${scheduleBadgeClass(med.schedule_class)}`}>
                      {med.schedule_class}
                    </span>
                    {med.is_jan_aushadhi && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Jan Aushadhi
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {med.salt_composition} | {med.strength}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    Stock: {med.totalAvailableUnits} {med.base_unit_name}
                    {med.fefoBatch ? ` | FEFO MRP ${formatInr(med.fefoBatch.mrp_paise)}/strip` : ' | Out of stock'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => addMedicineToCart(med)}
                  disabled={!med.fefoBatch}
                  className="shrink-0 px-2.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Held Carts & Recent Invoices */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-3">
          {heldCarts.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-slate-500 mb-1.5">Held Carts ({heldCarts.length})</div>
              <div className="space-y-1">
                {heldCarts.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => void restoreHeldCart(h)}
                    className="w-full text-left text-xs px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 hover:bg-amber-100"
                  >
                    Restore: {h.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="text-xs font-semibold text-slate-500 mb-1.5">Recent Counter Invoices</div>
            <div className="space-y-1.5">
              {recentSales.map((s) => (
                <div key={s.id} className="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <div>
                    <span className="font-medium">{s.invoice_no}</span>
                    <span className="text-slate-500 ml-2">{formatInr(s.total_paise)}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void openInvoiceById(s.id)}
                      className="text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                    >
                      <Printer className="h-3 w-3" /> Print
                    </button>
                    {can('pos:return') && (
                      <button
                        type="button"
                        onClick={() => setReturnTargetSaleId(s.id)}
                        className="text-slate-500 hover:text-red-600 inline-flex items-center gap-1"
                      >
                        <RotateCcw className="h-3 w-3" /> Return
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Center: Cart Table */}
      <div className="xl:col-span-5 space-y-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold">Active Billing Cart ({cart.length})</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleHoldCart()}
                disabled={cart.length === 0}
                className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <PauseCircle className="h-3.5 w-3.5" /> Hold (F4)
              </button>
              <button
                type="button"
                onClick={() => setCart([])}
                disabled={cart.length === 0}
                className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 disabled:opacity-40"
              >
                Clear
              </button>
            </div>
          </div>

          {error && (
            <div role="alert" className="mb-3 p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          {notice && (
            <div className="mb-3 p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {cart.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
              Scan a barcode or click Add on any medicine to begin billing.
            </div>
          ) : (
            <div className="space-y-2.5">
              {cart.map((line, idx) => {
                const screenLine = screening?.lines.find((l) => l.medicineId === line.medicineId && l.batchId === line.batchId);
                return (
                  <div
                    key={`${line.medicineId}-${line.batchId}-${idx}`}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-medium">{line.brandName}</span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border ${scheduleBadgeClass(line.scheduleClass)}`}>
                            {line.scheduleClass}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {line.saltComposition} | Exp: {formatDate(line.expiryDate)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void openSubstitutes(line)}
                          title="Find bioequivalent / Jan Aushadhi substitute"
                          className="text-[11px] px-2 py-1 rounded border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 inline-flex items-center gap-1"
                        >
                          <ArrowLeftRight className="h-3 w-3" /> Swap
                        </button>
                        <button
                          type="button"
                          onClick={() => setCart((p) => p.filter((_, i) => i !== idx))}
                          className="p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div>
                        <label className="block text-[10px] text-slate-500">Batch (FEFO)</label>
                        <select
                          value={line.batchId}
                          onChange={(e) => {
                            const b = line.batches.find((x) => x.id === e.target.value);
                            if (!b) return;
                            setCart((p) =>
                              p.map((x, i) =>
                                i === idx
                                  ? { ...x, batchId: b.id, batchNo: b.batch_no, expiryDate: b.expiry_date, stripMrpPaise: b.mrp_paise, availableBaseUnits: b.available_base_units }
                                  : x
                              )
                            );
                          }}
                          className="w-full px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                        >
                          {line.batches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.batch_no} ({b.status})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] text-slate-500">Unit</label>
                        <select
                          value={line.sellingUnit}
                          onChange={(e) => {
                            const unit = e.target.value as 'BOX' | 'STRIP' | 'LOOSE';
                            setCart((p) => p.map((x, i) => (i === idx ? { ...x, sellingUnit: unit } : x)));
                          }}
                          className="w-full px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                        >
                          <option value="BOX">Box ({line.stripsPerBox * line.unitsPerStrip})</option>
                          <option value="STRIP">Strip ({line.unitsPerStrip})</option>
                          {line.allowLooseSale && <option value="LOOSE">Loose ({line.baseUnitName})</option>}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] text-slate-500">Qty</label>
                        <input
                          type="number"
                          min={1}
                          value={line.quantity}
                          onChange={(e) => {
                            const q = Math.max(1, parseInt(e.target.value || '1', 10));
                            setCart((p) => p.map((x, i) => (i === idx ? { ...x, quantity: q } : x)));
                          }}
                          className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] text-slate-500">Disc %</label>
                        <input
                          type="number"
                          min={0}
                          max={Math.floor((user?.maxDiscountBps ?? 500) / 100)}
                          value={line.discountBps / 100}
                          onChange={(e) => {
                            const bps = Math.max(0, Math.round(Number(e.target.value || 0) * 100));
                            setCart((p) => p.map((x, i) => (i === idx ? { ...x, discountBps: bps } : x)));
                          }}
                          className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                        />
                      </div>
                    </div>

                    {screenLine && (
                      <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-100 dark:border-slate-800">
                        <span className="text-slate-500">
                          Deducts {screenLine.pricing.baseUnits} {line.baseUnitName}
                          {screenLine.pricing.dpcoCeilingExceeded && (
                            <span className="ml-2 text-red-600 font-semibold">DPCO Ceiling Exceeded</span>
                          )}
                        </span>
                        <span className="font-semibold">{formatInr(screenLine.pricing.lineTotalPaise)}</span>
                      </div>
                    )}
                    {screenLine?.batchBlockedReason && (
                      <div className="text-xs text-red-600 font-medium">{screenLine.batchBlockedReason}</div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right: Patient, Clinical CDS, Statutory & Split Payment */}
      <div className="xl:col-span-3 space-y-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <h2 className="text-sm font-semibold">Patient & Clinical Safety</h2>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Patient (Optional for OTC, Recommended for CDS)</label>
            <select
              value={selectedPatientId}
              onChange={(e) => {
                setSelectedPatientId(e.target.value);
                const p = patients.find((x) => x.id === e.target.value);
                if (p) setPatientNameStat(p.fullName);
              }}
              className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">Walk-in Customer</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName} ({p.uhid}){p.allergies.length > 0 ? ` - Allergies: ${p.allergies.join(', ')}` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Clinical Screening Status */}
          {screening && (
            <div
              className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                screening.cds.warnings.length > 0
                  ? screening.cds.highestSeverity === 1
                    ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
              }`}
            >
              <div className="font-semibold flex items-center gap-1.5">
                {screening.cds.warnings.length > 0 ? <ShieldAlert className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0 text-slate-500" />}
                <span>CDS Status ({screening.cds.screeningCompleteness.replace(/_/g, ' ')})</span>
              </div>
              <p>{screening.cds.statusMessage}</p>
              {screening.cds.warnings.map((w) => (
                <div key={w.id} className="pt-1.5 border-t border-current/15">
                  <div className="font-semibold">
                    Level {w.severity} {w.category}: {w.affectedMedicines.join(' + ')}
                  </div>
                  <div>{w.concern}</div>
                  <div className="opacity-80 mt-0.5">Counseling: {w.counselingPrompt}</div>
                </div>
              ))}
              {screening.cds.requiresPharmacistOverride && (
                <div className="pt-2">
                  <label className="block text-[11px] font-semibold mb-1">Registered Pharmacist Override Reason</label>
                  <input
                    type="text"
                    value={ddiOverrideReason}
                    onChange={(e) => setDdiOverrideReason(e.target.value)}
                    placeholder="Document clinical justification..."
                    className="w-full px-2 py-1.5 rounded border border-red-300 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
            </div>
          )}

          {/* Statutory H/H1/X/NDPS Capture */}
          {needsStatutoryDetails && (
            <div className="p-3 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50/70 dark:bg-sky-950/30 space-y-2 text-xs">
              <div className="font-semibold text-sky-900 dark:text-sky-200">
                Statutory Register Capture (Schedule H/H1/X/NDPS)
              </div>
              <input
                type="text"
                placeholder="Prescribing Doctor Name *"
                value={doctorName}
                onChange={(e) => setDoctorName(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="Doctor Reg. No. (e.g. MMC-2019-14201) *"
                value={doctorRegNo}
                onChange={(e) => setDoctorRegNo(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="Patient Full Name *"
                value={patientNameStat}
                onChange={(e) => setPatientNameStat(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="Patient Address (Required H1/X/NDPS)"
                value={patientAddressStat}
                onChange={(e) => setPatientAddressStat(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="Patient ID Proof / Rx ID *"
                value={patientIdProofStat}
                onChange={(e) => setPatientIdProofStat(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="Verified Rx ID (e.g. rx-seed-001)"
                value={prescriptionId}
                onChange={(e) => setPrescriptionId(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          )}

          {/* Totals & Split Payments */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Gross MRP</span>
              <span>{formatInr(screening?.totals.subtotalPaise ?? 0)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Discount</span>
              <span>-{formatInr(screening?.totals.discountPaise ?? 0)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">GST Included (CGST+SGST)</span>
              <span>{formatInr(screening?.totals.gstPaise ?? 0)}</span>
            </div>
            <div className="flex justify-between text-base font-bold pt-1 border-t border-slate-200 dark:border-slate-800">
              <span>Payable</span>
              <span>{formatInr(screening?.totals.totalPaise ?? 0)}</span>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <select
                value={payMethod1}
                onChange={(e) => setPayMethod1(e.target.value as 'UPI' | 'CASH' | 'CARD' | 'KHATA')}
                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="UPI">UPI QR</option>
                <option value="CASH">Cash</option>
                <option value="CARD">Card</option>
                <option value="KHATA">Store Credit / Khata</option>
              </select>
              <input
                type="number"
                step="0.01"
                value={payAmount1Inr}
                onChange={(e) => setPayAmount1Inr(e.target.value)}
                placeholder="Amount INR"
                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={payMethod2}
                onChange={(e) => setPayMethod2(e.target.value as 'NONE' | 'CASH' | 'CARD' | 'UPI')}
                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="NONE">No split payment</option>
                <option value="CASH">Split: Cash</option>
                <option value="CARD">Split: Card</option>
                <option value="UPI">Split: UPI</option>
              </select>
              {payMethod2 !== 'NONE' && (
                <input
                  type="number"
                  step="0.01"
                  value={payAmount2Inr}
                  onChange={(e) => setPayAmount2Inr(e.target.value)}
                  placeholder="Split INR"
                  className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleCheckout()}
            disabled={cart.length === 0 || submitting}
            className="w-full py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <CreditCard className="h-4 w-4" />
            {submitting ? 'Processing Invoice...' : 'Complete Sale & Print GST'}
          </button>
        </div>
      </div>

      {/* Bioequivalent Substitute Drawer/Modal */}
      {subModalItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Bioequivalent Substitutes for {subModalItem.brandName}</h3>
              <button type="button" onClick={() => setSubModalItem(null)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Matched strictly on exact salt composition, strength, dosage form, route, and release mechanism.
            </p>
            {subModalItem.substitutes.length === 0 ? (
              <div className="text-xs text-slate-500 py-4">No exact therapeutic equivalents found in catalog.</div>
            ) : (
              <div className="space-y-2">
                {subModalItem.substitutes.map((s) => (
                  <div key={String(s.id)} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div>
                      <div className="text-sm font-medium flex items-center gap-2">
                        {String(s.brand_name)}
                        {Boolean(s.is_jan_aushadhi) && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Jan Aushadhi
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {String(s.manufacturer)} | Available: {String(s.available_units)} units | MRP {formatInr(Number(s.fefo_mrp_paise ?? 0))}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!s.fefo_batch_id}
                      onClick={() => swapWithSubstitute(s)}
                      className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-medium disabled:opacity-40"
                    >
                      Swap
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sales Return Confirmation Modal */}
      {returnTargetSaleId && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-5 space-y-3">
            <h3 className="text-sm font-semibold">Process Sales Return</h3>
            <p className="text-xs text-slate-500">
              Clean returns restore sellable stock; recalled or expired batches automatically route to Quarantine.
            </p>
            <input
              type="text"
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              placeholder="Return reason..."
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReturnTargetSaleId(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void processFullReturn(returnTargetSaleId)}
                className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium"
              >
                Confirm Cash Refund
              </button>
            </div>
          </div>
        </div>
      )}

      <InvoicePrintModal invoice={activeInvoice} onClose={() => setActiveInvoice(null)} />
    </div>
  );
}
