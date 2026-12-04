import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, FileText, Languages, Plus, Printer, Upload, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

interface RxItem {
  rawText?: string;
  matchedMedicineId?: string | null;
  medicineName: string;
  strength: string;
  frequency: string;
  durationDays: number;
  suggestedBaseUnits: number;
  confidence: number;
  uncertainFields: string[];
  multilingualLabels?: { en: string; hi: string; mr: string };
}

interface PrescriptionRecord {
  id: string;
  doctorName: string;
  doctorRegNo: string;
  patientName: string;
  rxDate: string;
  imagePreviewDataUrl: string | null;
  items: RxItem[];
  overallConfidence: number;
  status: string;
  verifiedByName?: string | null;
  counselingNotes?: string | null;
}

export function PrescriptionsPage() {
  const { can } = useAuth();
  const [list, setList] = useState<PrescriptionRecord[]>([]);
  const [selected, setSelected] = useState<PrescriptionRecord | null>(null);
  const [rawTextHint, setRawTextHint] = useState(
    'Dr. Priya Gokhale (Reg: MMC-2019-14201)\nPatient: Ramesh Sharma\nTab Glycomet 500 SR BD x 15 days\nTab Telma 40 OD x 15 days'
  );
  const [file, setFile] = useState<File | null>(null);
  const [editDoctor, setEditDoctor] = useState('');
  const [editRegNo, setEditRegNo] = useState('');
  const [editPatient, setEditPatient] = useState('');
  const [counselingNotes, setCounselingNotes] = useState('');
  const [editItems, setEditItems] = useState<RxItem[]>([]);

  const [manualOpen, setManualOpen] = useState(false);
  const [manualDoc, setManualDoc] = useState('');
  const [manualReg, setManualReg] = useState('');
  const [manualPat, setManualPat] = useState('');
  const [manualMed, setManualMed] = useState('Augmentin 625 Duo');
  const [manualStrength, setManualStrength] = useState('625 mg');
  const [manualFreq, setManualFreq] = useState('BD');
  const [manualDays, setManualDays] = useState(5);

  const [labelLang, setLabelLang] = useState<'en' | 'hi' | 'mr'>('hi');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadPrescriptions = useCallback(async () => {
    try {
      const res = await apiRequest<{ prescriptions: PrescriptionRecord[] }>('/prescriptions');
      setList(res.prescriptions);
      if (res.prescriptions.length > 0 && !selected) {
        selectRx(res.prescriptions[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load prescriptions.');
    }
  }, []);

  useEffect(() => {
    void loadPrescriptions();
  }, [loadPrescriptions]);

  const selectRx = (rx: PrescriptionRecord) => {
    setSelected(rx);
    setEditDoctor(rx.doctorName || '');
    setEditRegNo(rx.doctorRegNo || '');
    setEditPatient(rx.patientName || '');
    setCounselingNotes(rx.counselingNotes || '');
    setEditItems(rx.items);
  };

  const runOcrUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const fd = new FormData();
      if (file) fd.append('file', file);
      fd.append('rawTextHint', rawTextHint);
      const res = await apiRequest<{ id: string }>('/prescriptions/ocr', {
        method: 'POST',
        body: fd,
      });
      setMessage(`Prescription ${res.id} extracted and queued for pharmacist verification.`);
      setFile(null);
      const refreshed = await apiRequest<{ prescriptions: PrescriptionRecord[] }>('/prescriptions');
      setList(refreshed.prescriptions);
      const found = refreshed.prescriptions.find((r) => r.id === res.id);
      if (found) selectRx(found);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OCR extraction failed.');
    }
  };

  const submitVerify = async (decision: 'VERIFIED' | 'REJECTED') => {
    if (!selected) return;
    setError('');
    try {
      await apiRequest(`/prescriptions/${selected.id}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          doctorName: editDoctor,
          doctorRegNo: editRegNo,
          patientName: editPatient,
          counselingNotes,
          items: editItems.map((i) => ({
            matchedMedicineId: i.matchedMedicineId ?? null,
            medicineName: i.medicineName,
            strength: i.strength,
            frequency: i.frequency,
            durationDays: Number(i.durationDays) || 5,
            suggestedBaseUnits: Number(i.suggestedBaseUnits) || 5,
          })),
        }),
      });
      setMessage(`Prescription ${selected.id} marked ${decision}.`);
      const refreshed = await apiRequest<{ prescriptions: PrescriptionRecord[] }>('/prescriptions');
      setList(refreshed.prescriptions);
      const updated = refreshed.prescriptions.find((r) => r.id === selected.id);
      if (updated) selectRx(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  const submitManualRx = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const perDay = manualFreq === 'BD' ? 2 : manualFreq === 'TDS' ? 3 : 1;
      await apiRequest('/prescriptions/manual', {
        method: 'POST',
        body: JSON.stringify({
          patientName: manualPat,
          doctorName: manualDoc,
          doctorRegNo: manualReg,
          rxDate: new Date().toISOString().slice(0, 10),
          items: [
            {
              medicineName: manualMed,
              strength: manualStrength,
              frequency: manualFreq,
              durationDays: manualDays,
              suggestedBaseUnits: perDay * manualDays,
            },
          ],
        }),
      });
      setManualOpen(false);
      setMessage('Manual prescription recorded.');
      void loadPrescriptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save manual prescription.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Prescriptions & AI OCR Verification</h1>
          <p className="text-xs text-slate-500">Side-by-side handwriting extraction, confidence flags, pharmacist sign-off, and multilingual labels</p>
        </div>
        <button
          type="button"
          onClick={() => setManualOpen(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <Plus className="h-3.5 w-3.5" /> Manual Prescription Entry
        </button>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Upload & Queue */}
        <div className="lg:col-span-4 space-y-4">
          <form onSubmit={(e) => void runOcrUpload(e)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Upload className="h-4 w-4 text-teal-700" /> Upload Rx Image / PDF
            </h2>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="w-full text-xs"
            />
            <div>
              <label className="block text-slate-500 mb-1">OCR / Handwriting Text Hint (Fallback / Camera)</label>
              <textarea
                rows={4}
                value={rawTextHint}
                onChange={(e) => setRawTextHint(e.target.value)}
                className="w-full p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
              />
            </div>
            <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 text-white font-medium hover:bg-teal-800">
              Extract Prescription
            </button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2">
            <div className="text-xs font-semibold text-slate-500">Prescription Queue ({list.length})</div>
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {list.map((rx) => (
                <button
                  key={rx.id}
                  type="button"
                  onClick={() => selectRx(rx)}
                  className={`w-full text-left p-2.5 rounded-lg border text-xs ${
                    selected?.id === rx.id
                      ? 'border-teal-600 bg-teal-50/50 dark:bg-teal-950/30'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex justify-between font-medium">
                    <span>{rx.patientName}</span>
                    <span className={rx.status === 'VERIFIED' ? 'text-emerald-600' : 'text-amber-600'}>{rx.status}</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {rx.doctorName} | Conf: {Math.round((rx.overallConfidence ?? 1) * 100)}%
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Side-by-side Verification & Multilingual Labels */}
        <div className="lg:col-span-8">
          {!selected ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-sm text-slate-500">
              Select a prescription from the queue to review.
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <h2 className="text-sm font-semibold flex items-center gap-2">
                    <FileText className="h-4 w-4 text-teal-700" />
                    Review Prescription: {selected.id}
                  </h2>
                  <p className="text-slate-500">
                    OCR Confidence: {Math.round((selected.overallConfidence ?? 1) * 100)}% | Status: {selected.status}
                  </p>
                </div>
                {can('rx:verify') && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void submitVerify('VERIFIED')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 text-white font-medium hover:bg-teal-800"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Verify & Lock
                    </button>
                    <button
                      type="button"
                      onClick={() => void submitVerify('REJECTED')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Reject
                    </button>
                  </div>
                )}
              </div>

              {selected.imagePreviewDataUrl && (
                <div className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                  <div className="text-[11px] font-medium text-slate-500 mb-1">Original Uploaded Scan</div>
                  <img src={selected.imagePreviewDataUrl} alt="Uploaded Prescription" className="max-h-56 object-contain mx-auto" />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-slate-500 mb-1">Patient Name</label>
                  <input value={editPatient} onChange={(e) => setEditPatient(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Doctor Name</label>
                  <input value={editDoctor} onChange={(e) => setEditDoctor(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Doctor Reg. No.</label>
                  <input value={editRegNo} onChange={(e) => setEditRegNo(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-semibold">Extracted Medication Lines</div>
                {editItems.map((it, idx) => (
                  <div
                    key={idx}
                    className={`p-3 rounded-lg border space-y-2 ${
                      it.uncertainFields?.length > 0
                        ? 'border-amber-300 bg-amber-50/40 dark:bg-amber-950/20'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex justify-between items-center">
                      <span className="font-medium">
                        Line {idx + 1} (Confidence: {Math.round((it.confidence ?? 1) * 100)}%)
                      </span>
                      {it.uncertainFields?.length > 0 && (
                        <span className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                          Uncertain: {it.uncertainFields.join(', ')}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <input
                        value={it.medicineName}
                        onChange={(e) => setEditItems((p) => p.map((x, i) => (i === idx ? { ...x, medicineName: e.target.value } : x)))}
                        placeholder="Medicine"
                        className="sm:col-span-2 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                      <input
                        value={it.strength}
                        onChange={(e) => setEditItems((p) => p.map((x, i) => (i === idx ? { ...x, strength: e.target.value } : x)))}
                        placeholder="Strength"
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                      <input
                        value={it.frequency}
                        onChange={(e) => setEditItems((p) => p.map((x, i) => (i === idx ? { ...x, frequency: e.target.value } : x)))}
                        placeholder="OD/BD/TDS"
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                      <input
                        type="number"
                        value={it.suggestedBaseUnits}
                        onChange={(e) => setEditItems((p) => p.map((x, i) => (i === idx ? { ...x, suggestedBaseUnits: Number(e.target.value) } : x)))}
                        placeholder="Qty"
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Multilingual Dosage Labels */}
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-semibold flex items-center gap-1.5">
                    <Languages className="h-4 w-4 text-teal-700" /> Multilingual Patient Dosage Labels
                  </div>
                  <div className="flex gap-1">
                    {(['en', 'hi', 'mr'] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setLabelLang(lang)}
                        className={`px-2 py-0.5 rounded border ${labelLang === lang ? 'bg-teal-700 text-white border-teal-700' : 'border-slate-300 dark:border-slate-600'}`}
                      >
                        {lang === 'en' ? 'English' : lang === 'hi' ? 'Hindi' : 'Marathi'}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-slate-600"
                    >
                      <Printer className="h-3 w-3" /> Print Labels
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  {editItems.map((it, idx) => (
                    <div key={idx} className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                      {it.multilingualLabels?.[labelLang] ?? `${it.medicineName}: ${it.frequency} x ${it.durationDays}d`}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Manual Fallback Modal */}
      {manualOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form onSubmit={(e) => void submitManualRx(e)} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-5 space-y-2.5 text-xs">
            <h3 className="text-sm font-semibold">Manual Prescription Entry</h3>
            <input placeholder="Patient Name *" value={manualPat} onChange={(e) => setManualPat(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="Doctor Name *" value={manualDoc} onChange={(e) => setManualDoc(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="Doctor Reg. No. *" value={manualReg} onChange={(e) => setManualReg(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <input placeholder="Medicine Name *" value={manualMed} onChange={(e) => setManualMed(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" required />
            <div className="grid grid-cols-3 gap-2">
              <input placeholder="Strength" value={manualStrength} onChange={(e) => setManualStrength(e.target.value)} className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
              <select value={manualFreq} onChange={(e) => setManualFreq(e.target.value)} className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                <option value="OD">OD</option>
                <option value="BD">BD</option>
                <option value="TDS">TDS</option>
              </select>
              <input type="number" min={1} value={manualDays} onChange={(e) => setManualDays(Number(e.target.value))} className="px-2 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setManualOpen(false)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded bg-teal-700 text-white font-medium">Save Rx</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
