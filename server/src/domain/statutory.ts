export type ScheduleClass = 'OTC' | 'H' | 'H1' | 'X' | 'NDPS' | 'H2';

export interface StatutoryMetadataInput {
  doctorName?: string;
  doctorRegNo?: string;
  patientName?: string;
  patientAddress?: string;
  patientIdProof?: string;
  prescriptionId?: string;
  hasScannedRx?: boolean;
}

export interface StatutoryValidationResult {
  valid: boolean;
  requiresRegisterEntry: boolean;
  requiresPharmacistRole: boolean;
  missingFields: string[];
  legalNote: string;
}

/**
 * Deterministic Indian Drugs & Cosmetics Rules statutory validation.
 * Schedule H1, X, and NDPS require complete prescriber, patient, and Rx documentation.
 */
export function validateStatutoryDispense(
  scheduleClass: ScheduleClass,
  meta: StatutoryMetadataInput
): StatutoryValidationResult {
  if (scheduleClass === 'OTC' || scheduleClass === 'H2') {
    return {
      valid: true,
      requiresRegisterEntry: false,
      requiresPharmacistRole: false,
      missingFields: [],
      legalNote: scheduleClass === 'H2'
        ? 'Schedule H2 pack requires 2D DataMatrix VRS authenticity verification.'
        : 'OTC medicine: standard retail billing permitted.',
    };
  }

  const missingFields: string[] = [];
  if (!meta.doctorName?.trim()) missingFields.push('doctorName');
  if (!meta.doctorRegNo?.trim()) missingFields.push('doctorRegNo');
  if (!meta.patientName?.trim()) missingFields.push('patientName');

  if (scheduleClass === 'H1' || scheduleClass === 'X' || scheduleClass === 'NDPS') {
    if (!meta.patientAddress?.trim()) missingFields.push('patientAddress');
    if (!meta.patientIdProof?.trim()) missingFields.push('patientIdProof');
    if (!meta.prescriptionId?.trim() && !meta.hasScannedRx) {
      missingFields.push('prescriptionScanOrId');
    }
  } else if (scheduleClass === 'H') {
    if (!meta.prescriptionId?.trim() && !meta.hasScannedRx) {
      missingFields.push('prescriptionScanOrId');
    }
  }

  return {
    valid: missingFields.length === 0,
    requiresRegisterEntry: true,
    requiresPharmacistRole: scheduleClass === 'H1' || scheduleClass === 'X' || scheduleClass === 'NDPS',
    missingFields,
    legalNote:
      scheduleClass === 'X' || scheduleClass === 'NDPS'
        ? 'Schedule X/NDPS controlled substance: duplicate prescription retention & inspector register mandatory.'
        : scheduleClass === 'H1'
        ? 'Schedule H1 antibiotic/habit-forming drug: 3-year Drug Inspector register entry mandatory.'
        : 'Schedule H prescription drug: prescriber and Rx reference required.',
  };
}

export interface ParsedGs1DataMatrix {
  raw: string;
  gtin: string | null;
  expiryYYMMDD: string | null;
  expiryIso: string | null;
  batchNo: string | null;
  serialNo: string | null;
  isValidGs1: boolean;
}

/**
 * Parses a GS1 2D DataMatrix payload (either parenthesized human-readable
 * `(01)...(17)...(10)...(21)...` or FNC1/GS-delimited machine barcode).
 */
export function parseGs1DataMatrix(rawInput: string): ParsedGs1DataMatrix {
  const raw = rawInput.trim();
  if (!raw) {
    return { raw, gtin: null, expiryYYMMDD: null, expiryIso: null, batchNo: null, serialNo: null, isValidGs1: false };
  }

  let gtin: string | null = null;
  let expiryYYMMDD: string | null = null;
  let batchNo: string | null = null;
  let serialNo: string | null = null;

  // Format 1: (01)14digits(17)6digits(10)batch(21)serial
  if (raw.includes('(01)')) {
    const m01 = /\(01\)(\d{14})/.exec(raw);
    const m17 = /\(17\)(\d{6})/.exec(raw);
    const m10 = /\(10\)([^(]+)/.exec(raw);
    const m21 = /\(21\)([^(]+)/.exec(raw);
    gtin = m01?.[1] ?? null;
    expiryYYMMDD = m17?.[1] ?? null;
    batchNo = m10?.[1]?.trim() ?? null;
    serialNo = m21?.[1]?.trim() ?? null;
  } else {
    // Format 2: compact GS1 string starting with 01<14 digits>
    const gs = '\u001d';
    const compact = raw.replace(/^\]d2/, '');
    if (/^01\d{14}/.test(compact)) {
      gtin = compact.slice(2, 16);
      let rest = compact.slice(16);
      while (rest.length > 0) {
        if (rest.startsWith('17') && /^\d{6}/.test(rest.slice(2, 8))) {
          expiryYYMMDD = rest.slice(2, 8);
          rest = rest.slice(8);
        } else if (rest.startsWith('10')) {
          const idx = rest.indexOf(gs, 2);
          if (idx >= 0) {
            batchNo = rest.slice(2, idx);
            rest = rest.slice(idx + 1);
          } else {
            const split21 = rest.slice(2).split('21');
            batchNo = split21[0];
            if (split21.length > 1) serialNo = split21.slice(1).join('21');
            break;
          }
        } else if (rest.startsWith('21')) {
          const idx = rest.indexOf(gs, 2);
          if (idx >= 0) {
            serialNo = rest.slice(2, idx);
            rest = rest.slice(idx + 1);
          } else {
            serialNo = rest.slice(2);
            break;
          }
        } else {
          break;
        }
      }
    }
  }

  let expiryIso: string | null = null;
  if (expiryYYMMDD && /^\d{6}$/.test(expiryYYMMDD)) {
    const yy = Number(expiryYYMMDD.slice(0, 2));
    const mm = Number(expiryYYMMDD.slice(2, 4));
    const dd = Number(expiryYYMMDD.slice(4, 6));
    if (mm >= 1 && mm <= 12) {
      const year = 2000 + yy;
      const day = dd === 0 ? new Date(year, mm, 0).getDate() : Math.min(dd, 31);
      expiryIso = `${year}-${String(mm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return {
    raw,
    gtin,
    expiryYYMMDD,
    expiryIso,
    batchNo,
    serialNo,
    isValidGs1: Boolean(gtin && batchNo),
  };
}
