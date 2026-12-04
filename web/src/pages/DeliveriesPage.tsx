import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, MapPin, Phone, Truck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatInr } from '../lib/format';

export function DeliveriesPage() {
  const [deliveries, setDeliveries] = useState<Array<Record<string, unknown>>>([]);
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ deliveries: Array<Record<string, unknown>> }>('/patients/deliveries');
      setDeliveries(res.deliveries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load deliveries.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const markDelivered = async (id: string) => {
    setError('');
    try {
      await apiRequest(`/patients/deliveries/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'DELIVERED', otpCode: otpInputs[id] ?? '' }),
      });
      setMessage('Delivery marked DELIVERED.');
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    }
  };

  return (
    <div className="space-y-4 max-w-2xl mx-auto">
      <div>
        <h1 className="text-xl font-semibold flex items-center gap-2"><Truck className="h-5 w-5 text-teal-700" /> Home Delivery Dispatch</h1>
        <p className="text-xs text-slate-500">Mobile-optimized delivery confirmation with patient OTP verification</p>
      </div>
      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
      {message && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">{message}</div>}

      <div className="space-y-3">
        {deliveries.map((d) => (
          <div key={String(d.id)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 text-xs">
            <div className="flex justify-between font-semibold text-sm">
              <span>{String(d.patientName)} ({String(d.invoiceNo ?? d.id)})</span>
              <span className="text-teal-700">{String(d.status)}</span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <MapPin className="h-3.5 w-3.5" /> {String(d.address)}
            </div>
            <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <Phone className="h-3.5 w-3.5" /> {String(d.phone)} | Amount: {formatInr(Number(d.totalPaise ?? 0))}
            </div>
            {d.status !== 'DELIVERED' && (
              <div className="flex gap-2 pt-2">
                <input
                  placeholder="Enter 4-digit delivery OTP"
                  value={otpInputs[String(d.id)] ?? ''}
                  onChange={(e) => setOtpInputs({ ...otpInputs, [String(d.id)]: e.target.value })}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <button
                  type="button"
                  onClick={() => void markDelivered(String(d.id))}
                  className="px-3 py-2 rounded-lg bg-teal-700 text-white font-medium inline-flex items-center gap-1"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Complete
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
