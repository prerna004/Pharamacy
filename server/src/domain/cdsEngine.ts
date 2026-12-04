export interface CdsMedicineItem {
  medicineId: string;
  brandName: string;
  saltComposition: string;
  strength: string;
  dailyDoseMg?: number | null;
  maxAdultDailyMg?: number | null;
  pediatricMgPerKg?: number | null;
  pregnancyCategory?: string | null;
  renalCaution?: boolean;
}

export interface CdsPatientContext {
  patientId?: string | null;
  ageYears?: number | null;
  weightKg?: number | null;
  isPregnant?: boolean;
  egfr?: number | null;
  allergies?: string[];
  activeMedications?: Array<{ brandName: string; saltComposition: string }>;
}

export interface DdiRuleRecord {
  id: string;
  salt_a: string;
  salt_b: string;
  severity: 1 | 2 | 3;
  summary: string;
  mechanism: string;
  counseling_prompt: string;
  reference_source: string;
}

export interface ClinicalWarning {
  id: string;
  category: 'DDI' | 'ALLERGY' | 'DUPLICATE_THERAPY' | 'PEDIATRIC_DOSE' | 'PREGNANCY' | 'RENAL' | 'DOSAGE_RANGE';
  severity: 1 | 2 | 3; // 1 = Contraindicated/Hard Block, 2 = Major, 3 = Moderate/Counseling
  affectedMedicines: string[];
  concern: string;
  reference: string;
  recommendedAction: string;
  counselingPrompt: string;
  requiresPharmacistOverride: boolean;
}

export interface CdsScreeningResult {
  screeningCompleteness: 'COMPLETE' | 'INCOMPLETE_CLINICAL_CONTEXT';
  missingClinicalContext: string[];
  highestSeverity: 0 | 1 | 2 | 3;
  requiresPharmacistOverride: boolean;
  warnings: ClinicalWarning[];
  statusMessage: string;
}

function tokenizeSalts(saltComposition: string): string[] {
  return saltComposition
    .toLowerCase()
    .split(/[+,/&]+/)
    .map((s) => s.replace(/\([^)]*\)/g, '').replace(/\d+\s*(mg|mcg|g|ml|iu)/gi, '').trim())
    .filter(Boolean);
}

/**
 * Deterministic Clinical Decision Support (CDS) screening engine.
 * Never returns "No interactions found" when clinical context is incomplete.
 */
export function runClinicalScreening(
  cartItems: CdsMedicineItem[],
  patient: CdsPatientContext | null,
  ddiRules: DdiRuleRecord[]
): CdsScreeningResult {
  const warnings: ClinicalWarning[] = [];
  const missingClinicalContext: string[] = [];

  if (!patient) {
    missingClinicalContext.push('patientProfile', 'allergies', 'medicationHistory', 'renalFunction');
  } else {
    if (!patient.allergies) missingClinicalContext.push('allergies');
    if (patient.ageYears === null || patient.ageYears === undefined) missingClinicalContext.push('ageYears');
    if (patient.ageYears !== null && patient.ageYears !== undefined && patient.ageYears < 14 && !patient.weightKg) {
      missingClinicalContext.push('pediatricWeightKg');
    }
    if (patient.egfr === null || patient.egfr === undefined) missingClinicalContext.push('renalFunction(eGFR)');
  }

  // Combine cart salts + active patient medication salts
  const combinedMeds: Array<{ brandName: string; salts: string[]; inCart: boolean }> = cartItems.map((m) => ({
    brandName: m.brandName,
    salts: tokenizeSalts(m.saltComposition),
    inCart: true,
  }));

  for (const active of patient?.activeMedications ?? []) {
    combinedMeds.push({
      brandName: `${active.brandName} (Active History)`,
      salts: tokenizeSalts(active.saltComposition),
      inCart: false,
    });
  }

  // 1. Drug-Drug Interactions (pairwise across cart and active history)
  const seenDdiKeys = new Set<string>();
  for (let i = 0; i < combinedMeds.length; i++) {
    for (let j = i + 1; j < combinedMeds.length; j++) {
      const medA = combinedMeds[i];
      const medB = combinedMeds[j];
      if (!medA.inCart && !medB.inCart) continue; // at least one must be in current cart

      for (const sA of medA.salts) {
        for (const sB of medB.salts) {
          for (const rule of ddiRules) {
            const rA = rule.salt_a.toLowerCase();
            const rB = rule.salt_b.toLowerCase();
            const matched =
              (sA.includes(rA) && sB.includes(rB)) || (sA.includes(rB) && sB.includes(rA));
            if (matched) {
              const key = `${rule.id}:${[medA.brandName, medB.brandName].sort().join('|')}`;
              if (seenDdiKeys.has(key)) continue;
              seenDdiKeys.add(key);
              warnings.push({
                id: `ddi-${key}`,
                category: 'DDI',
                severity: rule.severity,
                affectedMedicines: [medA.brandName, medB.brandName],
                concern: `${rule.summary} (${rule.mechanism})`,
                reference: rule.reference_source,
                recommendedAction:
                  rule.severity === 1
                    ? 'Contraindicated combination. Consult prescriber or obtain Registered Pharmacist clinical override.'
                    : 'Review therapeutic necessity and monitor patient parameters.',
                counselingPrompt: rule.counseling_prompt,
                requiresPharmacistOverride: rule.severity <= 2,
              });
            }
          }
        }
      }
    }
  }

  // 2. Duplicate Therapy Detection
  const saltToBrands = new Map<string, string[]>();
  for (const med of combinedMeds) {
    for (const salt of med.salts) {
      const list = saltToBrands.get(salt) ?? [];
      if (!list.includes(med.brandName)) list.push(med.brandName);
      saltToBrands.set(salt, list);
    }
  }
  for (const [salt, brands] of saltToBrands.entries()) {
    if (brands.length > 1) {
      warnings.push({
        id: `dup-${salt}`,
        category: 'DUPLICATE_THERAPY',
        severity: 2,
        affectedMedicines: brands,
        concern: `Duplicate active ingredient detected (${salt}) across multiple products.`,
        reference: 'Deterministic Therapeutic Duplication Rule',
        recommendedAction: 'Confirm whether dual therapy is intentional or consolidate to avoid overdose.',
        counselingPrompt: `Verify the patient is not doubling doses of ${salt}.`,
        requiresPharmacistOverride: true,
      });
    }
  }

  // 3. Allergy Screening
  const allergies = (patient?.allergies ?? []).map((a) => a.toLowerCase().trim()).filter(Boolean);
  for (const item of cartItems) {
    const salts = tokenizeSalts(item.saltComposition);
    for (const allergy of allergies) {
      const betaLactamCross =
        allergy.includes('penicillin') &&
        salts.some((s) => s.includes('amoxicillin') || s.includes('ampicillin') || s.includes('piperacillin'));
      const sulfaCross =
        allergy.includes('sulfa') &&
        salts.some((s) => s.includes('sulfamethoxazole') || s.includes('furosemide'));
      const directMatch =
        salts.some((s) => s.includes(allergy) || allergy.includes(s)) ||
        item.brandName.toLowerCase().includes(allergy);

      if (directMatch || betaLactamCross || sulfaCross) {
        warnings.push({
          id: `allergy-${item.medicineId}-${allergy}`,
          category: 'ALLERGY',
          severity: 1,
          affectedMedicines: [item.brandName],
          concern: `Documented patient allergy to "${allergy}" matches ${item.saltComposition}.`,
          reference: 'Patient Allergy Profile + Cross-Sensitivity Rules',
          recommendedAction: 'Do NOT dispense without prescriber consultation and explicit pharmacist override.',
          counselingPrompt: `Confirm allergy history regarding ${allergy} before handing over medication.`,
          requiresPharmacistOverride: true,
        });
      }
    }

    // 4. Pregnancy Contraindication
    if (patient?.isPregnant && (item.pregnancyCategory === 'X' || item.pregnancyCategory === 'D')) {
      warnings.push({
        id: `preg-${item.medicineId}`,
        category: 'PREGNANCY',
        severity: item.pregnancyCategory === 'X' ? 1 : 2,
        affectedMedicines: [item.brandName],
        concern: `Pregnancy Category ${item.pregnancyCategory} risk (${item.saltComposition}).`,
        reference: 'FDA / CDSCO Teratogenicity Classification',
        recommendedAction: 'Hold dispensing and verify safer pregnancy alternative with obstetrician.',
        counselingPrompt: 'Advise patient to consult their physician before taking during pregnancy.',
        requiresPharmacistOverride: true,
      });
    }

    // 5. Renal Caution
    if (
      patient?.egfr !== null &&
      patient?.egfr !== undefined &&
      patient.egfr < 45 &&
      item.renalCaution
    ) {
      warnings.push({
        id: `renal-${item.medicineId}`,
        category: 'RENAL',
        severity: 2,
        affectedMedicines: [item.brandName],
        concern: `Renal impairment caution (eGFR ${patient.egfr} mL/min) for ${item.saltComposition}.`,
        reference: 'KDIGO / Renal Dosing Guidelines',
        recommendedAction: 'Verify renal dose adjustment with prescribing physician.',
        counselingPrompt: 'Advise patient to report decreased urine output or swelling immediately.',
        requiresPharmacistOverride: true,
      });
    }

    // 6. Adult Max Daily Dose Check
    if (
      item.dailyDoseMg &&
      item.maxAdultDailyMg &&
      item.dailyDoseMg > item.maxAdultDailyMg
    ) {
      warnings.push({
        id: `dose-${item.medicineId}`,
        category: 'DOSAGE_RANGE',
        severity: 1,
        affectedMedicines: [item.brandName],
        concern: `Prescribed daily dose (${item.dailyDoseMg} mg/day) exceeds adult maximum (${item.maxAdultDailyMg} mg/day).`,
        reference: 'National Formulary Dosage Bounds',
        recommendedAction: 'Verify frequency/strength with prescriber before dispensing.',
        counselingPrompt: 'Confirm exact dosing schedule and warn against exceeding daily limit.',
        requiresPharmacistOverride: true,
      });
    }

    // 7. Pediatric Weight-Based Safety
    if (
      patient?.ageYears !== null &&
      patient?.ageYears !== undefined &&
      patient.ageYears < 14 &&
      patient.weightKg &&
      item.pediatricMgPerKg &&
      item.dailyDoseMg
    ) {
      const maxPedMg = patient.weightKg * item.pediatricMgPerKg;
      if (item.dailyDoseMg > maxPedMg) {
        warnings.push({
          id: `ped-${item.medicineId}`,
          category: 'PEDIATRIC_DOSE',
          severity: 1,
          affectedMedicines: [item.brandName],
          concern: `Pediatric dose (${item.dailyDoseMg} mg/day) exceeds weight-based ceiling (${Math.round(maxPedMg)} mg/day for ${patient.weightKg} kg).`,
          reference: 'IAP Pediatric Dosing Guidelines',
          recommendedAction: 'Recalculate weight-based pediatric dose and confirm with pediatrician.',
          counselingPrompt: 'Use calibrated oral syringe/dropper and verify child weight.',
          requiresPharmacistOverride: true,
        });
      }
    }
  }

  warnings.sort((a, b) => a.severity - b.severity);
  const highestSeverity = (warnings[0]?.severity ?? 0) as 0 | 1 | 2 | 3;
  const requiresPharmacistOverride = warnings.some((w) => w.requiresPharmacistOverride);
  const completeness =
    missingClinicalContext.length === 0 ? 'COMPLETE' : 'INCOMPLETE_CLINICAL_CONTEXT';

  let statusMessage = '';
  if (warnings.length > 0) {
    statusMessage = `${warnings.length} clinical safety alert(s) detected (highest severity: Level ${highestSeverity}).`;
  } else if (completeness === 'INCOMPLETE_CLINICAL_CONTEXT') {
    statusMessage = `Cart screened against ${cartItems.length} item(s), but patient context is incomplete (${missingClinicalContext.join(', ')}). Missing data is not proof of safety.`;
  } else {
    statusMessage = 'All screened clinical checks passed with complete patient context.';
  }

  return {
    screeningCompleteness: completeness,
    missingClinicalContext,
    highestSeverity,
    requiresPharmacistOverride,
    warnings,
    statusMessage,
  };
}
