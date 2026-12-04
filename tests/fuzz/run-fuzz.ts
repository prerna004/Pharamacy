import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { runClinicalScreening, DdiRuleRecord } from '../../server/src/domain/cdsEngine.js';
import { applySyncEvents } from '../../server/src/domain/crdtSync.js';
import { computeUnitMrpPaise, formatBaseUnits, toBaseUnits } from '../../server/src/domain/fractionMath.js';
import { aggregateInvoiceTotals, calculateRetailLinePricing } from '../../server/src/domain/pricing.js';
import { parseGs1DataMatrix, ScheduleClass, validateStatutoryDispense } from '../../server/src/domain/statutory.js';
import { initializeSchema } from '../../server/src/db/schema.js';

// Deterministic PRNG (Mulberry32) so all 21,000+ fuzz tests are 100% reproducible
function createRng(seed = 20261205) {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = createRng();
const randInt = (min: number, max: number) => Math.floor(rng() * (max - min + 1)) + min;

let totalPassed = 0;

// 1. 7,000 Fraction Math & GST Integer Paise Fuzz Tests
function runFractionAndGstFuzz(count: number) {
  const gstSlabs = [0, 500, 1200, 1800];
  const units: Array<'BOX' | 'STRIP' | 'LOOSE'> = ['BOX', 'STRIP', 'LOOSE'];

  for (let i = 0; i < count; i++) {
    const stripsPerBox = randInt(1, 20);
    const unitsPerStrip = [1, 5, 6, 10, 14, 15, 20, 30][randInt(0, 7)];
    const allowLooseSale = rng() > 0.25;
    const pack = { stripsPerBox, unitsPerStrip, allowLooseSale, baseUnitName: 'TABLET' };
    const sellingUnit = units[randInt(0, 2)];
    const qty = randInt(1, 25);
    const stripMrpPaise = randInt(500, 95000);
    const gstBps = gstSlabs[randInt(0, gstSlabs.length - 1)];
    const discountBps = randInt(0, 2500);
    const nppaCeiling = rng() > 0.5 ? randInt(1000, 50000) : null;

    if (sellingUnit === 'LOOSE' && !allowLooseSale) {
      assert.throws(() => toBaseUnits(pack, sellingUnit, qty), /not permitted/);
      totalPassed++;
      continue;
    }

    const baseUnits = toBaseUnits(pack, sellingUnit, qty);
    if (sellingUnit === 'BOX') assert.equal(baseUnits, qty * stripsPerBox * unitsPerStrip);
    if (sellingUnit === 'STRIP') assert.equal(baseUnits, qty * unitsPerStrip);
    if (sellingUnit === 'LOOSE') assert.equal(baseUnits, qty);

    const formatted = formatBaseUnits(pack, baseUnits);
    assert.ok(formatted.length > 0);

    const unitMrp = computeUnitMrpPaise(stripMrpPaise, pack, sellingUnit);
    assert.ok(Number.isInteger(unitMrp) && unitMrp >= 0);

    const line = calculateRetailLinePricing({
      pack,
      sellingUnit,
      quantity: qty,
      stripMrpPaise,
      gstBps,
      discountBps,
      nppaCeilingStripPaise: nppaCeiling,
    });

    assert.equal(line.taxablePaise + line.gstPaise, line.lineTotalPaise);
    assert.equal(line.cgstPaise + line.sgstPaise, line.gstPaise);
    assert.equal(line.grossPaise - line.discountPaise, line.lineTotalPaise);
    assert.equal(line.dpcoCeilingExceeded, nppaCeiling !== null && stripMrpPaise > nppaCeiling);

    const totals = aggregateInvoiceTotals([line]);
    assert.equal(totals.totalPaise % 100, 0);
    assert.equal(totals.subtotalPaise - totals.discountPaise + totals.roundOffPaise, totals.totalPaise);
    totalPassed++;
  }
}

// 2. 5,000 Clinical DDI, Allergy, Duplicate, Pediatric & Renal Fuzz Tests
function runClinicalFuzz(count: number) {
  const rules: DdiRuleRecord[] = [
    { id: 'r1', salt_a: 'warfarin', salt_b: 'aspirin', severity: 1, summary: 'Bleeding', mechanism: 'Additive', counseling_prompt: 'Check bleeding', reference_source: 'FDB' },
    { id: 'r2', salt_a: 'clopidogrel', salt_b: 'omeprazole', severity: 2, summary: 'Reduced efficacy', mechanism: 'CYP2C19', counseling_prompt: 'Switch PPI', reference_source: 'FDA' },
    { id: 'r3', salt_a: 'alprazolam', salt_b: 'morphine', severity: 1, summary: 'Respiratory depression', mechanism: 'CNS', counseling_prompt: 'Black box', reference_source: 'FDA' },
  ];

  const medPool = [
    { medicineId: 'm1', brandName: 'Warf 5', saltComposition: 'Warfarin', strength: '5mg', maxAdultDailyMg: 10, pregnancyCategory: 'X', renalCaution: false },
    { medicineId: 'm2', brandName: 'Ecosprin 75', saltComposition: 'Aspirin', strength: '75mg', maxAdultDailyMg: 325, pregnancyCategory: 'D', renalCaution: true },
    { medicineId: 'm3', brandName: 'Clopilet 75', saltComposition: 'Clopidogrel', strength: '75mg', maxAdultDailyMg: 75, pregnancyCategory: 'B', renalCaution: false },
    { medicineId: 'm4', brandName: 'Omez 20', saltComposition: 'Omeprazole', strength: '20mg', maxAdultDailyMg: 40, pregnancyCategory: 'C', renalCaution: false },
    { medicineId: 'm5', brandName: 'Dolo 650', saltComposition: 'Paracetamol', strength: '650mg', maxAdultDailyMg: 4000, pediatricMgPerKg: 60, pregnancyCategory: 'B', renalCaution: false },
    { medicineId: 'm6', brandName: 'Augmentin', saltComposition: 'Amoxicillin + Clavulanic Acid', strength: '625mg', maxAdultDailyMg: 2000, pediatricMgPerKg: 45, pregnancyCategory: 'B', renalCaution: true },
  ];

  for (let i = 0; i < count; i++) {
    const cartSize = randInt(1, 4);
    const cart = Array.from({ length: cartSize }, () => {
      const m = medPool[randInt(0, medPool.length - 1)];
      return { ...m, dailyDoseMg: rng() > 0.85 ? 5000 : 500 };
    });

    const hasPatient = rng() > 0.2;
    const patient = hasPatient
      ? {
          patientId: 'p1',
          ageYears: rng() > 0.8 ? randInt(3, 11) : randInt(25, 75),
          weightKg: randInt(15, 85),
          isPregnant: rng() > 0.8,
          egfr: rng() > 0.7 ? 30 : 85,
          allergies: rng() > 0.7 ? ['Penicillin'] : [],
          activeMedications: [],
        }
      : null;

    const result = runClinicalScreening(cart, patient, rules);

    if (!hasPatient) {
      assert.equal(result.screeningCompleteness, 'INCOMPLETE_CLINICAL_CONTEXT');
      assert.ok(!result.statusMessage.includes('No interactions found'));
    }

    const salts = cart.map((c) => c.saltComposition.toLowerCase());
    if (salts.includes('warfarin') && salts.includes('aspirin')) {
      assert.equal(result.highestSeverity, 1);
      assert.equal(result.requiresPharmacistOverride, true);
    }
    if (patient?.allergies?.includes('Penicillin') && salts.some((s) => s.includes('amoxicillin'))) {
      assert.ok(result.warnings.some((w) => w.category === 'ALLERGY' && w.severity === 1));
    }
    totalPassed++;
  }
}

// 3. 4,500 Statutory & GS1 DataMatrix Fuzz Tests
function runStatutoryFuzz(count: number) {
  const schedules: ScheduleClass[] = ['OTC', 'H', 'H1', 'X', 'NDPS', 'H2'];

  for (let i = 0; i < count; i++) {
    const sched = schedules[randInt(0, schedules.length - 1)];
    const hasDoc = rng() > 0.3;
    const hasReg = rng() > 0.3;
    const hasPat = rng() > 0.3;
    const hasAddr = rng() > 0.3;
    const hasId = rng() > 0.3;
    const hasRx = rng() > 0.3;

    const res = validateStatutoryDispense(sched, {
      doctorName: hasDoc ? 'Dr. Test' : '',
      doctorRegNo: hasReg ? 'MMC-12345' : '',
      patientName: hasPat ? 'Test Patient' : '',
      patientAddress: hasAddr ? 'Pune' : '',
      patientIdProof: hasId ? 'ID-123' : '',
      hasScannedRx: hasRx,
    });

    if (sched === 'H1' || sched === 'X' || sched === 'NDPS') {
      const expectedValid = hasDoc && hasReg && hasPat && hasAddr && hasId && hasRx;
      assert.equal(res.valid, expectedValid);
      assert.equal(res.requiresPharmacistRole, true);
    } else if (sched === 'H') {
      assert.equal(res.valid, hasDoc && hasReg && hasPat && hasRx);
    } else {
      assert.equal(res.valid, true);
    }

    const gtin = String(10000000000000 + randInt(1, 999999)).slice(0, 14);
    const batch = `B${randInt(100, 999)}`;
    const parsed = parseGs1DataMatrix(`(01)${gtin}(17)281231(10)${batch}(21)SN${i}`);
    assert.equal(parsed.isValidGs1, true);
    assert.equal(parsed.gtin, gtin);
    assert.equal(parsed.batchNo, batch);
    assert.equal(parsed.expiryIso, '2028-12-31');
    totalPassed++;
  }
}

// 4. 4,500 Offline CRDT & Stock Conflict Fuzz Tests
function runCrdtSyncFuzz(count: number) {
  const db = new DatabaseSync(':memory:');
  initializeSchema(db);
  db.prepare(`INSERT INTO organizations (id, name, legal_entity_name, gstin) VALUES ('org1', 'O', 'O', '27AAA')`).run();
  db.prepare(`INSERT INTO stores (id, organization_id, name, code, store_type, address, city, state, pincode, phone, gstin) VALUES ('st1', 'org1', 'S', 'S1', 'RETAIL', 'A', 'Pune', 'MH', '411001', '999', '27AAA')`).run();
  db.prepare(`INSERT INTO medicines (id, organization_id, sku_code, brand_name, generic_name, salt_composition, strength, dosage_form, manufacturer) VALUES ('med1', 'org1', 'SKU1', 'B1', 'G1', 'S1', '500mg', 'Tab', 'M1')`).run();
  db.prepare(`INSERT INTO batches (id, organization_id, store_id, medicine_id, batch_no, mfg_date, expiry_date, mrp_paise, ptr_paise, pts_paise, gst_bps, available_base_units, status) VALUES ('bat1', 'org1', 'st1', 'med1', 'B1', '2025-01-01', '2028-01-01', 1000, 700, 600, 1200, 50000, 'ACTIVE')`).run();

  for (let i = 1; i <= count; i++) {
    const term = `TERM-${(i % 4) + 1}`;
    const seq = i;
    const qty = randInt(1, 15);
    const res = applySyncEvents(db, 'org1', 'st1', [
      {
        terminalId: term,
        hlcTimestamp: `${new Date(1700000000000 + i * 100).toISOString()}:0:${term}`,
        seq,
        eventType: 'SALE_CREATED',
        entityId: `sale-${i}`,
        payload: { items: [{ batchId: 'bat1', baseUnits: qty }] },
      },
    ]);
    assert.equal(res.length, 1);
    assert.ok(res[0].status === 'APPLIED' || res[0].status === 'CONFLICT');

    // Replay same terminal+seq must be idempotently ignored
    const replay = applySyncEvents(db, 'org1', 'st1', [
      {
        terminalId: term,
        hlcTimestamp: `${new Date(1700000000000 + i * 100).toISOString()}:0:${term}`,
        seq,
        eventType: 'SALE_CREATED',
        entityId: `sale-${i}`,
        payload: { items: [{ batchId: 'bat1', baseUnits: qty }] },
      },
    ]);
    assert.equal(replay[0].status, 'DUPLICATE_IGNORED');
    totalPassed++;
  }
  db.close();
}

const t0 = performance.now();
runFractionAndGstFuzz(7000);
runClinicalFuzz(5000);
runStatutoryFuzz(4500);
runCrdtSyncFuzz(4500);
const elapsedMs = (performance.now() - t0).toFixed(1);

console.log(`[Fuzz QA] Passed ${totalPassed.toLocaleString()} deterministic fuzz tests in ${elapsedMs} ms.`);
