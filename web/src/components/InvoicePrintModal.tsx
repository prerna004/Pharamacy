import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Printer, X } from 'lucide-react';
import { formatDate, formatInr } from '../lib/format';

export interface PrintableInvoice {
  sale: {
    id: string;
    invoice_no: string;
    created_at: string;
    store_name?: string;
    store_address?: string;
    store_gstin?: string;
    drug_license_20?: string;
    drug_license_21?: string;
    patient_name?: string;
    subtotal_paise: number;
    discount_paise: number;
    cgst_paise: number;
    sgst_paise: number;
    round_off_paise: number;
    total_paise: number;
  };
  items: Array<{
    id: string;
    brand_name: string;
    batch_no: string;
    expiry_date: string;
    hsn_code: string;
    selling_unit: string;
    quantity: number;
    mrp_paise: number;
    gst_bps: number;
    line_total_paise: number;
  }>;
  payments: Array<{
    method: string;
    amount_paise: number;
    upi_qr_payload?: string | null;
  }>;
}

export function InvoicePrintModal({
  invoice,
  onClose,
}: {
  invoice: PrintableInvoice | null;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<'A5' | 'THERMAL'>('A5');
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string>('');

  useEffect(() => {
    const upiPay = invoice?.payments.find((p) => p.upi_qr_payload);
    if (upiPay?.upi_qr_payload) {
      QRCode.toDataURL(upiPay.upi_qr_payload, { width: 120, margin: 1 })
        .then(setUpiQrDataUrl)
        .catch(() => setUpiQrDataUrl(''));
    } else {
      setUpiQrDataUrl('');
    }
  }, [invoice]);

  if (!invoice) return null;

  const triggerPrint = () => {
    const electronBridge = (window as unknown as { pharmaElectron?: { printSilent?: () => void } }).pharmaElectron;
    if (electronBridge?.printSilent) {
      electronBridge.printSilent();
    } else {
      window.print();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-2xl w-full max-h-[90vh] flex flex-col">
        <div className="no-print p-3 sm:p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">GST Tax Invoice: {invoice.sale.invoice_no}</h3>
            <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setFormat('A5')}
                className={`px-2.5 py-1 ${format === 'A5' ? 'bg-teal-700 text-white' : 'bg-white dark:bg-slate-800'}`}
              >
                A5 GST
              </button>
              <button
                type="button"
                onClick={() => setFormat('THERMAL')}
                className={`px-2.5 py-1 ${format === 'THERMAL' ? 'bg-teal-700 text-white' : 'bg-white dark:bg-slate-800'}`}
              >
                80mm Thermal
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={triggerPrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button type="button" onClick={onClose} aria-label="Close invoice modal" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-3 sm:p-6 overflow-y-auto bg-slate-50 dark:bg-slate-950 flex justify-center">
          <div
            className={`bg-white text-slate-900 border border-slate-200 p-5 ${
              format === 'THERMAL' ? 'w-[320px] font-mono text-xs' : 'w-full text-xs'
            }`}
          >
            <div className="border-b border-slate-300 pb-3 mb-3 flex justify-between items-start gap-2">
              <div>
                <div className="text-base font-bold">{invoice.sale.store_name ?? 'ArogyaCare Pharmacy'}</div>
                <div>{invoice.sale.store_address ?? 'Shivajinagar, Pune'}</div>
                <div>GSTIN: {invoice.sale.store_gstin ?? '27AABCA9012B1Z5'}</div>
                <div>DL No: {invoice.sale.drug_license_20 ?? 'MH-PZ4-20-112233'}</div>
              </div>
              <div className="text-right">
                <div className="font-bold">TAX INVOICE</div>
                <div>No: {invoice.sale.invoice_no}</div>
                <div>Date: {formatDate(invoice.sale.created_at)}</div>
                <div>Patient: {invoice.sale.patient_name ?? 'Walk-in'}</div>
              </div>
            </div>

            <div className="overflow-x-auto">
            <table className="w-full border-collapse mb-3">
              <thead>
                <tr className="border-b border-slate-300 text-left">
                  <th className="py-1">Item / Batch</th>
                  <th className="py-1 text-right">Qty</th>
                  <th className="py-1 text-right">GST</th>
                  <th className="py-1 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {invoice.items.map((it) => (
                  <tr key={it.id} className="border-b border-slate-100">
                    <td className="py-1.5">
                      <div className="font-semibold">{it.brand_name}</div>
                      <div className="text-[10px] text-slate-500">
                        Batch: {it.batch_no} | Exp: {formatDate(it.expiry_date)} | HSN: {it.hsn_code}
                      </div>
                    </td>
                    <td className="py-1.5 text-right">
                      {it.quantity} {it.selling_unit}
                    </td>
                    <td className="py-1.5 text-right">{(it.gst_bps / 100).toFixed(0)}%</td>
                    <td className="py-1.5 text-right font-medium">{formatInr(it.line_total_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>

            <div className="border-t border-slate-300 pt-2 flex justify-between items-start gap-4">
              <div>
                <div className="font-semibold mb-1">Payments</div>
                {invoice.payments.map((p, idx) => (
                  <div key={idx}>
                    {p.method}: {formatInr(p.amount_paise)}
                  </div>
                ))}
                {upiQrDataUrl && (
                  <div className="mt-2">
                    <img src={upiQrDataUrl} alt="UPI Payment QR" className="w-24 h-24 border border-slate-200" />
                  </div>
                )}
              </div>
              <div className="w-48 space-y-1">
                <div className="flex justify-between">
                  <span>Gross MRP:</span>
                  <span>{formatInr(invoice.sale.subtotal_paise)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Discount:</span>
                  <span>-{formatInr(invoice.sale.discount_paise)}</span>
                </div>
                <div className="flex justify-between">
                  <span>CGST + SGST (incl.):</span>
                  <span>{formatInr(invoice.sale.cgst_paise + invoice.sale.sgst_paise)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Round Off:</span>
                  <span>{formatInr(invoice.sale.round_off_paise)}</span>
                </div>
                <div className="flex justify-between font-bold text-sm border-t border-slate-300 pt-1">
                  <span>Net Payable:</span>
                  <span>{formatInr(invoice.sale.total_paise)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
