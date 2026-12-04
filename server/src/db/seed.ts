import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { encryptPII, hashPassword } from '../security/crypto.js';
import { Role } from '../security/rbac.js';

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function phoneHash(phone: string): string {
  return crypto.createHash('sha256').update(phone.replace(/[^\d]/g, '')).digest('hex');
}

export const DEMO_USERS: Array<{
  id: string;
  email: string;
  fullName: string;
  role: Role;
  storeId: string;
  pharmacistRegNo?: string;
  doctorRegNo?: string;
  patientId?: string;
}> = [
  { id: 'usr-admin', email: 'admin@pharmaos.in', fullName: 'Aarav Mehta', role: 'ORG_ADMIN', storeId: 'store-retail-01' },
  { id: 'usr-owner', email: 'owner@pharmaos.in', fullName: 'Prerna Chotwani', role: 'PHARMACY_OWNER', storeId: 'store-retail-01' },
  { id: 'usr-mgr', email: 'manager@pharmaos.in', fullName: 'Rohan Kulkarni', role: 'STORE_MANAGER', storeId: 'store-retail-01' },
  { id: 'usr-pharm', email: 'pharmacist@pharmaos.in', fullName: 'Dr. Neha Joshi, RPh', role: 'REGISTERED_PHARMACIST', storeId: 'store-retail-01', pharmacistRegNo: 'MH-PCI-44821' },
  { id: 'usr-cashier', email: 'cashier@pharmaos.in', fullName: 'Suresh Patil', role: 'CASHIER', storeId: 'store-retail-01' },
  { id: 'usr-inv', email: 'inventory@pharmaos.in', fullName: 'Pooja Nair', role: 'INVENTORY_MANAGER', storeId: 'store-retail-01' },
  { id: 'usr-proc', email: 'procurement@pharmaos.in', fullName: 'Vikram Rao', role: 'PROCUREMENT_MANAGER', storeId: 'store-retail-01' },
  { id: 'usr-hpharm', email: 'hpharm@pharmaos.in', fullName: 'Ananya Verma, RPh', role: 'HOSPITAL_PHARMACIST', storeId: 'store-hosp-01', pharmacistRegNo: 'MH-PCI-51209' },
  { id: 'usr-doc', email: 'doctor@pharmaos.in', fullName: 'Dr. Siddharth Iyer', role: 'DOCTOR', storeId: 'store-hosp-01', doctorRegNo: 'MMC-2016-08914' },
  { id: 'usr-nurse', email: 'nurse@pharmaos.in', fullName: 'Sr. Meera Thomas', role: 'NURSE', storeId: 'store-hosp-01' },
  { id: 'usr-ins', email: 'billing@pharmaos.in', fullName: 'Rajesh Bansal', role: 'INSURANCE_EXEC', storeId: 'store-hosp-01' },
  { id: 'usr-audit', email: 'auditor@pharmaos.in', fullName: 'Sunita Kapoor', role: 'AUDITOR', storeId: 'store-retail-01' },
  { id: 'usr-deliv', email: 'delivery@pharmaos.in', fullName: 'Imran Shaikh', role: 'DELIVERY_PERSONNEL', storeId: 'store-retail-01' },
  { id: 'usr-patient', email: 'patient@pharmaos.in', fullName: 'Ramesh Sharma', role: 'PATIENT', storeId: 'store-retail-01', patientId: 'pat-001' },
];

export function seedDatabaseIfEmpty(db: DatabaseSync): void {
  const existingOrg = db.prepare(`SELECT COUNT(*) AS cnt FROM organizations`).get() as { cnt: number };
  if (existingOrg.cnt > 0) return;

  const orgId = 'org-arogya-01';
  db.prepare(
    `INSERT INTO organizations (id, name, legal_entity_name, gstin, pan)
     VALUES (?, ?, ?, ?, ?)`
  ).run(orgId, 'ArogyaCare Pharmacy Network', 'ArogyaCare Healthcare Retail Pvt Ltd', '27AABCA9012B1Z5', 'AABCA9012B');

  // Stores: Retail Flagship + Hospital IPD/OPD Dispensary
  db.prepare(
    `INSERT INTO stores (id, organization_id, name, code, store_type, address, city, state, pincode, phone, gstin, drug_license_20, drug_license_21, drug_license_20b, drug_license_21b, license_valid_until, module6_entity_id, onboarded_via_module6)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'store-retail-01', orgId, 'ArogyaCare Retail — Shivajinagar', 'RET-PUN-01', 'RETAIL',
    '118 Jangli Maharaj Road, Shivajinagar', 'Pune', 'Maharashtra', '411005', '+91-20-25531100',
    '27AABCA9012B1Z5', 'MH-PZ4-20-112233', 'MH-PZ4-21-112234', 'MH-PZ4-20B-112235', 'MH-PZ4-21B-112236',
    '2029-12-31', 'M6-ENT-PUN01', 1
  );

  db.prepare(
    `INSERT INTO stores (id, organization_id, name, code, store_type, address, city, state, pincode, phone, gstin, drug_license_20, drug_license_21, drug_license_20c, license_valid_until, module6_entity_id, onboarded_via_module6)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'store-hosp-01', orgId, 'Sancheti Memorial Hospital Dispensary', 'HOSP-PUN-01', 'HOSPITAL',
    '16 Shivajinagar Hospital Campus', 'Pune', 'Maharashtra', '411005', '+91-20-25539900',
    '27AABCA9012B1Z5', 'MH-PZ4-20-998801', 'MH-PZ4-21-998802', 'MH-PZ4-20C-998803',
    '2030-06-30', 'M6-ENT-HOSP01', 1
  );

  db.prepare(`INSERT INTO departments (id, store_id, name, dept_type) VALUES (?, ?, ?, ?)`).run(
    'dept-ret-01', 'store-retail-01', 'Main Counter POS', 'RETAIL_COUNTER'
  );
  db.prepare(`INSERT INTO departments (id, store_id, name, dept_type) VALUES (?, ?, ?, ?)`).run(
    'dept-hosp-ipd', 'store-hosp-01', 'IPD Central Dispensary', 'IPD'
  );

  // Seed all 14 roles with secure scrypt password hash (Demo pass: PharmaOS@2026)
  const defaultHash = hashPassword('PharmaOS@2026');
  const insUser = db.prepare(
    `INSERT INTO users (id, organization_id, default_store_id, department_id, email, full_name, role, pharmacist_reg_no, doctor_reg_no, password_hash, patient_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const u of DEMO_USERS) {
    insUser.run(
      u.id,
      orgId,
      u.storeId,
      u.storeId === 'store-hosp-01' ? 'dept-hosp-ipd' : 'dept-ret-01',
      u.email,
      u.fullName,
      u.role,
      u.pharmacistRegNo ?? null,
      u.doctorRegNo ?? null,
      defaultHash,
      u.patientId ?? null
    );
  }

  // Distributors
  const distributors = [
    ['dist-01', 'Sahyadri Pharma Distributors', '27AADCS9981K1Z5', 'MH-DIST-20B-8812', '+91-9822011122', 'Pune', 80000000, 14000000, 8, '10+1', 250, 'STAGE3_ERP'],
    ['dist-02', 'MedLink Wholesale Stockists', '27AAACM5112R1Z2', 'MH-DIST-21B-8819', '+91-9822033344', 'Pune', 100000000, 22000000, 12, '10+2', 200, 'PHARMARACK'],
    ['dist-03', 'Jan Aushadhi Kendra Supply Hub', '27AAAJJ1010K1Z9', 'MH-BPPI-20B-1009', '+91-9822055566', 'Mumbai', 50000000, 5000000, 24, '10+0', 300, 'RETAILIO'],
  ] as const;

  const insDist = db.prepare(
    `INSERT INTO distributors (id, organization_id, name, gstin, drug_license_no, phone, city, credit_limit_paise, credit_used_paise, avg_delivery_hours, default_scheme, cash_discount_bps, connector_type)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const d of distributors) {
    insDist.run(d[0], orgId, d[1], d[2], d[3], d[4], d[5], d[6], d[7], d[8], d[9], d[10], d[11]);
  }

  // Medicines Catalog (Brand + Jan Aushadhi generics + Schedules + Cold Chain + DPCO)
  const medicines: Array<{
    id: string; sku: string; brand: string; generic: string; salt: string; strength: string;
    form: string; route: string; mfg: string; barcode: string; stripsPerBox: number; unitsPerStrip: number;
    unitName: string; allowLoose: number; hsn: string; gstBps: number; schedule: string;
    janAushadhi: number; narcotic: number; coldChain: number; nppaPaise: number | null;
    minStock: number; maxDailyMg: number | null; pedMgKg: number | null; preg: string; renal: number;
  }> = [
    { id: 'med-01', sku: 'SKU-DOLO650', brand: 'Dolo 650 Tablet', generic: 'Paracetamol', salt: 'Paracetamol', strength: '650 mg', form: 'Tablet', route: 'ORAL', mfg: 'Micro Labs Ltd', barcode: '8901234500011', stripsPerBox: 10, unitsPerStrip: 15, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'OTC', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 3600, minStock: 300, maxDailyMg: 4000, pedMgKg: 60, preg: 'B', renal: 0 },
    { id: 'med-02', sku: 'SKU-JAPCM650', brand: 'Jan Aushadhi Paracetamol 650', generic: 'Paracetamol', salt: 'Paracetamol', strength: '650 mg', form: 'Tablet', route: 'ORAL', mfg: 'BPPI Jan Aushadhi', barcode: '8901234500028', stripsPerBox: 10, unitsPerStrip: 15, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'OTC', janAushadhi: 1, narcotic: 0, coldChain: 0, nppaPaise: 3600, minStock: 300, maxDailyMg: 4000, pedMgKg: 60, preg: 'B', renal: 0 },
    { id: 'med-03', sku: 'SKU-AUG625', brand: 'Augmentin 625 Duo', generic: 'Amoxicillin + Clavulanic Acid', salt: 'Amoxicillin + Clavulanic Acid', strength: '500mg + 125mg', form: 'Tablet', route: 'ORAL', mfg: 'GlaxoSmithKline', barcode: '8901234500035', stripsPerBox: 10, unitsPerStrip: 10, unitName: 'TABLET', allowLoose: 1, hsn: '30041090', gstBps: 1200, schedule: 'H1', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 24000, minStock: 200, maxDailyMg: 2000, pedMgKg: 45, preg: 'B', renal: 1 },
    { id: 'med-04', sku: 'SKU-JAAUG625', brand: 'Jan Aushadhi Co-Amoxiclav 625', generic: 'Amoxicillin + Clavulanic Acid', salt: 'Amoxicillin + Clavulanic Acid', strength: '500mg + 125mg', form: 'Tablet', route: 'ORAL', mfg: 'BPPI Jan Aushadhi', barcode: '8901234500042', stripsPerBox: 10, unitsPerStrip: 10, unitName: 'TABLET', allowLoose: 1, hsn: '30041090', gstBps: 1200, schedule: 'H1', janAushadhi: 1, narcotic: 0, coldChain: 0, nppaPaise: 24000, minStock: 150, maxDailyMg: 2000, pedMgKg: 45, preg: 'B', renal: 1 },
    { id: 'med-05', sku: 'SKU-ECOSP75', brand: 'Ecosprin 75 Tablet', generic: 'Aspirin', salt: 'Aspirin', strength: '75 mg', form: 'Tablet', route: 'ORAL', mfg: 'USV Pvt Ltd', barcode: '8901234500059', stripsPerBox: 20, unitsPerStrip: 14, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'H', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 1200, minStock: 280, maxDailyMg: 325, pedMgKg: null, preg: 'D', renal: 1 },
    { id: 'med-06', sku: 'SKU-WARF5', brand: 'Warf 5 Tablet', generic: 'Warfarin', salt: 'Warfarin', strength: '5 mg', form: 'Tablet', route: 'ORAL', mfg: 'Cipla Ltd', barcode: '8901234500066', stripsPerBox: 10, unitsPerStrip: 30, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'H', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 9500, minStock: 120, maxDailyMg: 10, pedMgKg: null, preg: 'X', renal: 0 },
    { id: 'med-07', sku: 'SKU-MET500', brand: 'Glycomet 500 SR', generic: 'Metformin', salt: 'Metformin', strength: '500 mg', form: 'Tablet SR', route: 'ORAL', mfg: 'USV Pvt Ltd', barcode: '8901234500073', stripsPerBox: 10, unitsPerStrip: 20, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'H', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 4600, minStock: 400, maxDailyMg: 2550, pedMgKg: null, preg: 'B', renal: 1 },
    { id: 'med-08', sku: 'SKU-JAMET500', brand: 'Jan Aushadhi Metformin 500 SR', generic: 'Metformin', salt: 'Metformin', strength: '500 mg', form: 'Tablet SR', route: 'ORAL', mfg: 'BPPI Jan Aushadhi', barcode: '8901234500080', stripsPerBox: 10, unitsPerStrip: 20, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'H', janAushadhi: 1, narcotic: 0, coldChain: 0, nppaPaise: 4600, minStock: 200, maxDailyMg: 2550, pedMgKg: null, preg: 'B', renal: 1 },
    { id: 'med-09', sku: 'SKU-ATOR20', brand: 'Atorva 20 Tablet', generic: 'Atorvastatin', salt: 'Atorvastatin', strength: '20 mg', form: 'Tablet', route: 'ORAL', mfg: 'Zydus Cadila', barcode: '8901234500097', stripsPerBox: 10, unitsPerStrip: 15, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'H2', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 21000, minStock: 200, maxDailyMg: 80, pedMgKg: null, preg: 'X', renal: 0 },
    { id: 'med-10', sku: 'SKU-AZI500', brand: 'Azithral 500 Tablet', generic: 'Azithromycin', salt: 'Azithromycin', strength: '500 mg', form: 'Tablet', route: 'ORAL', mfg: 'Alembic Pharma', barcode: '8901234500103', stripsPerBox: 10, unitsPerStrip: 5, unitName: 'TABLET', allowLoose: 1, hsn: '30042099', gstBps: 1200, schedule: 'H1', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 12500, minStock: 150, maxDailyMg: 500, pedMgKg: 10, preg: 'B', renal: 0 },
    { id: 'med-11', sku: 'SKU-ALPRA05', brand: 'Alprax 0.5 Tablet', generic: 'Alprazolam', salt: 'Alprazolam', strength: '0.5 mg', form: 'Tablet', route: 'ORAL', mfg: 'Torrent Pharma', barcode: '8901234500110', stripsPerBox: 10, unitsPerStrip: 15, unitName: 'TABLET', allowLoose: 0, hsn: '30049099', gstBps: 1200, schedule: 'X', janAushadhi: 0, narcotic: 1, coldChain: 0, nppaPaise: 6500, minStock: 90, maxDailyMg: 4, pedMgKg: null, preg: 'D', renal: 0 },
    { id: 'med-12', sku: 'SKU-MORPH10', brand: 'Morcontin 10 CR (NDPS)', generic: 'Morphine Sulfate', salt: 'Morphine', strength: '10 mg', form: 'Tablet', route: 'ORAL', mfg: 'Modi Mundipharma', barcode: '8901234500127', stripsPerBox: 5, unitsPerStrip: 10, unitName: 'TABLET', allowLoose: 0, hsn: '30044990', gstBps: 1200, schedule: 'NDPS', janAushadhi: 0, narcotic: 1, coldChain: 0, nppaPaise: null, minStock: 30, maxDailyMg: 120, pedMgKg: null, preg: 'C', renal: 1 },
    { id: 'med-13', sku: 'SKU-PAN40', brand: 'Pan 40 Tablet', generic: 'Pantoprazole', salt: 'Pantoprazole', strength: '40 mg', form: 'Tablet', route: 'ORAL', mfg: 'Alkem Laboratories', barcode: '8901234500134', stripsPerBox: 10, unitsPerStrip: 15, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'H2', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 15500, minStock: 300, maxDailyMg: 80, pedMgKg: null, preg: 'B', renal: 0 },
    { id: 'med-14', sku: 'SKU-LANTUS', brand: 'Lantus SoloStar Pen', generic: 'Insulin Glargine', salt: 'Insulin Glargine', strength: '100 IU/mL', form: 'Injection Pen', route: 'SC', mfg: 'Sanofi India', barcode: '8901234500141', stripsPerBox: 5, unitsPerStrip: 1, unitName: 'PEN', allowLoose: 0, hsn: '30043110', gstBps: 500, schedule: 'H', janAushadhi: 0, narcotic: 0, coldChain: 1, nppaPaise: null, minStock: 15, maxDailyMg: null, pedMgKg: null, preg: 'C', renal: 0 },
    { id: 'med-15', sku: 'SKU-TELMA40', brand: 'Telma 40 Tablet', generic: 'Telmisartan', salt: 'Telmisartan', strength: '40 mg', form: 'Tablet', route: 'ORAL', mfg: 'Glenmark Pharma', barcode: '8901234500158', stripsPerBox: 10, unitsPerStrip: 15, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'H', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 19500, minStock: 250, maxDailyMg: 80, pedMgKg: null, preg: 'D', renal: 1 },
    { id: 'med-16', sku: 'SKU-CLOP75', brand: 'Clopilet 75 Tablet', generic: 'Clopidogrel', salt: 'Clopidogrel', strength: '75 mg', form: 'Tablet', route: 'ORAL', mfg: 'Sun Pharma', barcode: '8901234500165', stripsPerBox: 10, unitsPerStrip: 15, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'H', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 14500, minStock: 180, maxDailyMg: 75, pedMgKg: null, preg: 'B', renal: 0 },
    { id: 'med-17', sku: 'SKU-OMEP20', brand: 'Omez 20 Capsule', generic: 'Omeprazole', salt: 'Omeprazole', strength: '20 mg', form: 'Capsule', route: 'ORAL', mfg: 'Dr. Reddys Labs', barcode: '8901234500172', stripsPerBox: 10, unitsPerStrip: 20, unitName: 'CAPSULE', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'H', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 6200, minStock: 200, maxDailyMg: 40, pedMgKg: null, preg: 'C', renal: 0 },
    { id: 'med-18', sku: 'SKU-AMLO5', brand: 'Amlokind 5 Tablet', generic: 'Amlodipine', salt: 'Amlodipine', strength: '5 mg', form: 'Tablet', route: 'ORAL', mfg: 'Mankind Pharma', barcode: '8901234500189', stripsPerBox: 10, unitsPerStrip: 15, unitName: 'TABLET', allowLoose: 1, hsn: '30049099', gstBps: 1200, schedule: 'H', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: 3200, minStock: 250, maxDailyMg: 10, pedMgKg: null, preg: 'C', renal: 0 },
    { id: 'med-19', sku: 'SKU-PIPTAZ', brand: 'Tazact 4.5g Injection', generic: 'Piperacillin + Tazobactam', salt: 'Piperacillin + Tazobactam', strength: '4.5 g', form: 'IV Vial', route: 'IV', mfg: 'Cipla Ltd', barcode: '8901234500196', stripsPerBox: 10, unitsPerStrip: 1, unitName: 'VIAL', allowLoose: 0, hsn: '30041090', gstBps: 1200, schedule: 'H1', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: null, minStock: 30, maxDailyMg: 18000, pedMgKg: null, preg: 'B', renal: 1 },
    { id: 'med-20', sku: 'SKU-ADREN', brand: 'Adrenaline 1mg/mL Ampoule', generic: 'Epinephrine', salt: 'Epinephrine', strength: '1 mg/mL', form: 'Ampoule', route: 'IV', mfg: 'Hindustan Antibiotics', barcode: '8901234500202', stripsPerBox: 10, unitsPerStrip: 10, unitName: 'AMPOULE', allowLoose: 1, hsn: '30043990', gstBps: 1200, schedule: 'H', janAushadhi: 0, narcotic: 0, coldChain: 0, nppaPaise: null, minStock: 40, maxDailyMg: null, pedMgKg: null, preg: 'C', renal: 0 },
  ];

  const insMed = db.prepare(
    `INSERT INTO medicines (id, organization_id, sku_code, brand_name, generic_name, salt_composition, strength, dosage_form, route, manufacturer, barcode, strips_per_box, units_per_strip, base_unit_name, allow_loose_sale, hsn_code, gst_bps, schedule_class, is_jan_aushadhi, is_narcotic, is_cold_chain, storage_temp, nppa_ceiling_paise, min_stock_base_units, max_adult_daily_mg, pediatric_mg_per_kg, pregnancy_category, renal_caution)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insFts = db.prepare(
    `INSERT INTO medicines_fts (medicine_id, organization_id, brand_name, generic_name, salt_composition, strength, manufacturer, barcode)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const m of medicines) {
    insMed.run(
      m.id, orgId, m.sku, m.brand, m.generic, m.salt, m.strength, m.form, m.route, m.mfg, m.barcode,
      m.stripsPerBox, m.unitsPerStrip, m.unitName, m.allowLoose, m.hsn, m.gstBps, m.schedule,
      m.janAushadhi, m.narcotic, m.coldChain, m.coldChain ? '2C to 8C Cold Chain' : 'Store below 25C',
      m.nppaPaise, m.minStock, m.maxDailyMg, m.pedMgKg, m.preg, m.renal
    );
    insFts.run(m.id, orgId, m.brand, m.generic, m.salt, m.strength, m.mfg, m.barcode);
  }

  // Batches across Retail & Hospital stores (including FEFO multi-batch, near-expiry, low-stock, and 1 recalled batch)
  const insBatch = db.prepare(
    `INSERT INTO batches (id, organization_id, store_id, medicine_id, distributor_id, batch_no, gtin, serial_no, mfg_date, expiry_date, mrp_paise, ptr_paise, pts_paise, gst_bps, available_base_units, status, vrs_status, recall_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const batchRows: Array<[string, string, string, string, string, string, string, string, number, number, number, number, number, string, string, string | null]> = [
    ['bat-01', 'store-retail-01', 'med-01', 'dist-01', 'DL-25A', '08901234500011', addDaysIso(-200), addDaysIso(420), 3400, 2380, 2140, 1200, 600, 'ACTIVE', 'VERIFIED', null],
    ['bat-02', 'store-retail-01', 'med-01', 'dist-02', 'DL-24K', '08901234500011', addDaysIso(-380), addDaysIso(85), 3300, 2310, 2080, 1200, 180, 'ACTIVE', 'VERIFIED', null], // Near-expiry <120d
    ['bat-03', 'store-retail-01', 'med-02', 'dist-03', 'JA-901', '08901234500028', addDaysIso(-120), addDaysIso(540), 1200, 840, 760, 1200, 450, 'ACTIVE', 'VERIFIED', null],
    ['bat-04', 'store-retail-01', 'med-03', 'dist-01', 'AG-771', '08901234500035', addDaysIso(-150), addDaysIso(390), 22400, 15680, 14100, 1200, 320, 'ACTIVE', 'VERIFIED', null],
    ['bat-05', 'store-retail-01', 'med-04', 'dist-03', 'JA-AUG2', '08901234500042', addDaysIso(-100), addDaysIso(480), 8500, 5950, 5350, 1200, 250, 'ACTIVE', 'VERIFIED', null],
    ['bat-06', 'store-retail-01', 'med-05', 'dist-01', 'EC-402', '08901234500059', addDaysIso(-180), addDaysIso(410), 900, 630, 560, 1200, 420, 'ACTIVE', 'VERIFIED', null],
    ['bat-07', 'store-retail-01', 'med-06', 'dist-02', 'WF-512', '08901234500066', addDaysIso(-120), addDaysIso(460), 8800, 6160, 5540, 1200, 240, 'ACTIVE', 'VERIFIED', null],
    ['bat-08', 'store-retail-01', 'med-07', 'dist-01', 'GM-110', '08901234500073', addDaysIso(-210), addDaysIso(360), 4200, 2940, 2650, 1200, 140, 'ACTIVE', 'VERIFIED', null], // Below min stock 400 -> triggers Procurement Agent
    ['bat-09', 'store-retail-01', 'med-08', 'dist-03', 'JA-MT9', '08901234500080', addDaysIso(-90), addDaysIso(510), 1600, 1120, 1000, 1200, 340, 'ACTIVE', 'VERIFIED', null],
    ['bat-10', 'store-retail-01', 'med-09', 'dist-01', 'AT-209', '08901234500097', addDaysIso(-140), addDaysIso(440), 19800, 13860, 12470, 1200, 300, 'ACTIVE', 'VERIFIED', null],
    ['bat-11', 'store-retail-01', 'med-09', 'dist-02', 'AT-RECALL-01', '08901234500097', addDaysIso(-200), addDaysIso(320), 19800, 13860, 12470, 1200, 75, 'RECALLED', 'RECALLED', 'CDSCO Class II Recall: dissolution variance'],
    ['bat-12', 'store-retail-01', 'med-10', 'dist-02', 'AZ-305', '08901234500103', addDaysIso(-160), addDaysIso(52), 11800, 8260, 7430, 1200, 90, 'ACTIVE', 'VERIFIED', null], // Near-expiry <=60d -> Debit Note rec
    ['bat-13', 'store-retail-01', 'med-11', 'dist-01', 'AX-051', '08901234500110', addDaysIso(-100), addDaysIso(500), 6100, 4270, 3840, 1200, 180, 'ACTIVE', 'VERIFIED', null],
    ['bat-14', 'store-retail-01', 'med-13', 'dist-01', 'PN-880', '08901234500134', addDaysIso(-90), addDaysIso(490), 14800, 10360, 9320, 1200, 450, 'ACTIVE', 'VERIFIED', null],
    ['bat-15', 'store-retail-01', 'med-14', 'dist-02', 'LN-771', '08901234500141', addDaysIso(-60), addDaysIso(340), 64500, 48000, 43500, 500, 22, 'ACTIVE', 'VERIFIED', null],
    ['bat-16', 'store-retail-01', 'med-15', 'dist-01', 'TM-402', '08901234500158', addDaysIso(-130), addDaysIso(400), 18200, 12740, 11460, 1200, 90, 'ACTIVE', 'VERIFIED', null], // Below min stock 250 -> triggers Procurement Agent
    ['bat-17', 'store-retail-01', 'med-16', 'dist-01', 'CP-751', '08901234500165', addDaysIso(-140), addDaysIso(430), 13500, 9450, 8500, 1200, 240, 'ACTIVE', 'VERIFIED', null],
    ['bat-18', 'store-retail-01', 'med-17', 'dist-02', 'OM-201', '08901234500172', addDaysIso(-110), addDaysIso(460), 5900, 4130, 3720, 1200, 320, 'ACTIVE', 'VERIFIED', null],
    ['bat-19', 'store-retail-01', 'med-18', 'dist-01', 'AM-505', '08901234500189', addDaysIso(-120), addDaysIso(470), 2900, 2030, 1830, 1200, 360, 'ACTIVE', 'VERIFIED', null],
    // Hospital Dispensary Stock
    ['bat-h01', 'store-hosp-01', 'med-01', 'dist-01', 'H-DL25', '08901234500011', addDaysIso(-100), addDaysIso(520), 3400, 2380, 2140, 1200, 900, 'ACTIVE', 'VERIFIED', null],
    ['bat-h02', 'store-hosp-01', 'med-03', 'dist-01', 'H-AG77', '08901234500035', addDaysIso(-90), addDaysIso(410), 22400, 15680, 14100, 1200, 400, 'ACTIVE', 'VERIFIED', null],
    ['bat-h03', 'store-hosp-01', 'med-12', 'dist-01', 'H-MR10', '08901234500127', addDaysIso(-80), addDaysIso(540), 42000, 29400, 26500, 1200, 60, 'ACTIVE', 'VERIFIED', null],
    ['bat-h04', 'store-hosp-01', 'med-19', 'dist-02', 'H-PT45', '08901234500196', addDaysIso(-70), addDaysIso(430), 38500, 24000, 21500, 1200, 60, 'ACTIVE', 'VERIFIED', null],
    ['bat-h05', 'store-hosp-01', 'med-20', 'dist-01', 'H-AD01', '08901234500202', addDaysIso(-60), addDaysIso(490), 4800, 3300, 2900, 1200, 120, 'ACTIVE', 'VERIFIED', null],
  ];

  for (const b of batchRows) {
    insBatch.run(
      b[0], orgId, b[1], b[2], b[3], b[4], b[5], `SN-${b[4]}-001`, b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    );
  }

  // Clinical DDI Rules (Deterministic Evidence-Aligned Knowledge Graph)
  const ddiRules: Array<[string, string, string, number, string, string, string, string]> = [
    ['ddi-01', 'warfarin', 'aspirin', 1, 'Severe Bleeding Risk (Warfarin + Aspirin)', 'Additive antiplatelet + anticoagulant effect markedly elevates GI/intracranial hemorrhage risk.', 'Ask patient about unexplained bruising, dark stools, or bleeding gums; confirm dual therapy with cardiologist.', 'Lexicomp / FDB Severity 1'],
    ['ddi-02', 'clopidogrel', 'omeprazole', 2, 'Reduced Antiplatelet Efficacy (Clopidogrel + Omeprazole)', 'CYP2C19 inhibition by omeprazole impairs conversion of clopidogrel to its active metabolite.', 'Discuss switching PPI to Pantoprazole with prescriber if clinically appropriate.', 'FDA Boxed Warning / Medi-Span'],
    ['ddi-03', 'warfarin', 'azithromycin', 2, 'Elevated INR / Bleeding Risk (Warfarin + Azithromycin)', 'Macrolides inhibit warfarin metabolism and alter gut flora vitamin K production.', 'Advise INR monitoring within 3–5 days of starting azithromycin.', 'First Databank (FDB) Major'],
    ['ddi-04', 'alprazolam', 'morphine', 1, 'Profound Respiratory Depression (Benzodiazepine + Opioid)', 'Synergistic CNS depression can cause fatal sedation, respiratory arrest, and coma.', 'BLACK BOX WARNING: Avoid concurrent use unless no alternatives exist and close monitoring is active.', 'FDA Boxed Warning / CDSCO'],
    ['ddi-05', 'metformin', 'telmisartan', 3, 'Monitor Renal Function & Blood Glucose', 'ACEi/ARBs can alter renal perfusion; advise hydration and periodic creatinine checks.', 'Counsel patient to report dizziness or persistent vomiting.', 'Lexicomp Moderate'],
    ['ddi-06', 'aspirin', 'telmisartan', 2, 'Blunted Antihypertensive Effect & Renal Strain', 'NSAID/high-dose salicylate may reduce renal prostaglandin vasodilatation.', 'Monitor blood pressure and renal function during concurrent therapy.', 'Medi-Span Major'],
    ['ddi-07', 'atorvastatin', 'azithromycin', 3, 'Mild Statin Exposure Increase (Monitor Myopathy)', 'Additive myopathy risk with macrolides; counsel on unexplained muscle pain.', 'Advise patient to report muscle soreness or dark urine.', 'FDB Moderate'],
    ['ddi-08', 'insulin glargine', 'telmisartan', 3, 'Enhanced Hypoglycemic Effect', 'ARBs may improve insulin sensitivity; monitor capillary blood glucose.', 'Advise patient to recognize hypoglycemia symptoms (sweating, tremor).', 'Lexicomp Moderate'],
  ];

  const insDdi = db.prepare(
    `INSERT INTO ddi_rules (id, salt_a, salt_b, severity, summary, mechanism, counseling_prompt, reference_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const r of ddiRules) {
    insDdi.run(...r);
  }

  // Doctors
  db.prepare(
    `INSERT INTO doctors (id, organization_id, full_name, registration_no, specialty, clinic_or_hospital, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run('doc-01', orgId, 'Dr. Siddharth Iyer', 'MMC-2016-08914', 'Internal Medicine', 'Sancheti Memorial Hospital', '+91-9823011220');
  db.prepare(
    `INSERT INTO doctors (id, organization_id, full_name, registration_no, specialty, clinic_or_hospital, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run('doc-02', orgId, 'Dr. Priya Gokhale', 'MMC-2019-14201', 'Cardiology', 'Deccan Heart Clinic', '+91-9823044550');

  // Synthetic Patients (with PII AES-256-GCM encrypted)
  const insPat = db.prepare(
    `INSERT INTO patients (id, organization_id, uhid, full_name_enc, phone_enc, phone_hash, address_enc, id_proof_enc, age_years, weight_kg, sex, is_pregnant, egfr, allergies_json, chronic_conditions_json, khata_balance_paise, whatsapp_opt_in, refill_consent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  insPat.run(
    'pat-001', orgId, 'UHID-2026-0001',
    encryptPII('Ramesh Sharma'), encryptPII('+919820010001'), phoneHash('9820010001'),
    encryptPII('14 Prabhat Road, Deccan Gymkhana, Pune'), encryptPII('AADHAAR-XXXX-4412'),
    58, 74, 'M', 0, 68, JSON.stringify(['Penicillin']), JSON.stringify(['Type 2 Diabetes', 'Hypertension']),
    25000, 1, 1
  );
  insPat.run(
    'pat-002', orgId, 'UHID-2026-0002',
    encryptPII('Meenakshi Deshpande'), encryptPII('+919820010002'), phoneHash('9820010002'),
    encryptPII('22 Kothrud Stand, Pune'), encryptPII('DL-MH12-9012'),
    64, 61, 'F', 0, 38, JSON.stringify(['Sulfa']), JSON.stringify(['Atrial Fibrillation', 'CKD Stage 3b']),
    0, 1, 1
  );
  insPat.run(
    'pat-003', orgId, 'UHID-2026-0003',
    encryptPII('Aarohi Deshmukh'), encryptPII('+919820010003'), phoneHash('9820010003'),
    encryptPII('7 Model Colony, Pune'), encryptPII('PAN-XXXX-991A'),
    7, 22, 'F', 0, 95, JSON.stringify([]), JSON.stringify([]),
    0, 0, 0
  );

  // Sample completed sale for pat-001 (12 days ago for chronic refill agent trigger)
  const pastSaleId = 'sale-seed-001';
  const twelveDaysAgo = new Date(Date.now() - 25 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO sales (id, organization_id, store_id, invoice_no, idempotency_key, terminal_id, cashier_id, pharmacist_id, patient_id, subtotal_paise, discount_paise, gst_paise, cgst_paise, sgst_paise, total_paise, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?)`
  ).run(
    pastSaleId, orgId, 'store-retail-01', 'INV-RET-0001', 'seed-idemp-001', 'POS-01',
    'usr-cashier', 'usr-pharm', 'pat-001', 18200, 0, 1950, 975, 975, 18200, twelveDaysAgo
  );
  db.prepare(
    `INSERT INTO sale_items (id, sale_id, medicine_id, batch_id, selling_unit, quantity, base_units_deducted, mrp_paise, unit_price_paise, discount_paise, taxable_paise, gst_bps, gst_paise, line_total_paise, hsn_code)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('si-seed-001', pastSaleId, 'med-15', 'bat-16', 'STRIP', 1, 15, 18200, 18200, 0, 16250, 1200, 1950, 18200, '30049099');
  db.prepare(
    `INSERT INTO payments (id, sale_id, organization_id, store_id, method, amount_paise, status, provider_ref)
     VALUES (?, ?, ?, ?, 'UPI', 18200, 'SETTLED', 'UPI-SEED-001')`
  ).run('pay-seed-001', pastSaleId, orgId, 'store-retail-01');

  // Pending Prescription for OCR Review
  db.prepare(
    `INSERT INTO prescriptions (id, organization_id, store_id, patient_id, doctor_id, doctor_name_snapshot, doctor_reg_snapshot, patient_name_snapshot_enc, rx_date, extracted_items_json, overall_confidence, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_REVIEW')`
  ).run(
    'rx-seed-001', orgId, 'store-retail-01', 'pat-001', 'doc-02',
    'Dr. Priya Gokhale', 'MMC-2019-14201', encryptPII('Ramesh Sharma'), addDaysIso(0),
    JSON.stringify([
      {
        rawText: 'Tab Glycomet 500 SR BD x 15 days',
        matchedMedicineId: 'med-07',
        medicineName: 'Glycomet 500 SR',
        strength: '500 mg',
        frequency: 'BD',
        durationDays: 15,
        suggestedBaseUnits: 30,
        confidence: 0.94,
        uncertainFields: [],
        multilingualLabels: {
          en: 'Glycomet 500 SR: Take 1 dose twice daily (morning & night) for 15 day(s).',
          hi: 'Glycomet 500 SR: दिन में 2 बार (सुबह और रात), 15 दिन तक लें।',
          mr: 'Glycomet 500 SR: दिवसातून २ वेळा (सकाळी व रात्री), 15 दिवस घ्या.',
        },
      },
      {
        rawText: 'Tab Telma 40 OD x 15 days',
        matchedMedicineId: 'med-15',
        medicineName: 'Telma 40 Tablet',
        strength: '40 mg',
        frequency: 'OD',
        durationDays: 15,
        suggestedBaseUnits: 15,
        confidence: 0.89,
        uncertainFields: [],
        multilingualLabels: {
          en: 'Telma 40 Tablet: Take 1 dose once daily for 15 day(s).',
          hi: 'Telma 40 Tablet: दिन में 1 बार, 15 दिन तक लें।',
          mr: 'Telma 40 Tablet: दिवसातून १ वेळा, 15 दिवस घ्या.',
        },
      },
    ]),
    0.92
  );

  // Hospital Wards, Admissions, Orders & Crash Carts
  db.prepare(`INSERT INTO hospital_wards (id, store_id, name, ward_type, total_beds) VALUES (?, ?, ?, ?, ?)`).run(
    'ward-icu-01', 'store-hosp-01', 'Surgical ICU - Level 3', 'ICU', 16
  );
  db.prepare(`INSERT INTO hospital_wards (id, store_id, name, ward_type, total_beds) VALUES (?, ?, ?, ?, ?)`).run(
    'ward-gen-01', 'store-hosp-01', 'General Medicine Ward B', 'GENERAL', 40
  );
  db.prepare(
    `INSERT INTO hospital_admissions (id, organization_id, store_id, patient_id, ward_id, bed_no, attending_doctor_id, admission_no, diagnosis, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ADMITTED')`
  ).run('adm-001', orgId, 'store-hosp-01', 'pat-002', 'ward-icu-01', 'ICU-04', 'doc-01', 'IPD-2026-4401', 'Urosepsis with CKD Stage 3b');

  db.prepare(
    `INSERT INTO medication_orders (id, organization_id, store_id, admission_id, patient_id, doctor_id, medicine_id, dose_text, route, frequency, total_base_units, is_urgent, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PRESCRIBED')`
  ).run('ord-001', orgId, 'store-hosp-01', 'adm-001', 'pat-002', 'doc-01', 'med-19', '4.5 g in 100mL NS', 'IV', 'TDS', 6);

  db.prepare(
    `INSERT INTO crash_carts (id, store_id, ward_id, cart_code, seal_no, last_checked_at, items_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'cc-icu-01', 'store-hosp-01', 'ward-icu-01', 'CRASH-ICU-01', 'SEAL-88410', new Date().toISOString(),
    JSON.stringify([{ medicineId: 'med-20', brandName: 'Adrenaline 1mg/mL Ampoule', qty: 10, expiry: addDaysIso(490) }])
  );

  // Insurance Policy & Claim
  db.prepare(
    `INSERT INTO insurance_policies (id, organization_id, patient_id, scheme_type, insurer_name, policy_no, member_id, valid_from, valid_to, sum_insured_paise, copay_bps, status)
     VALUES (?, ?, ?, 'PMJAY', 'Ayushman Bharat PM-JAY Maharashtra', 'PMJAY-MH-2026-88120', 'ABHA-91-4402-8811', ?, ?, 50000000, 0, 'ACTIVE')`
  ).run('pol-001', orgId, 'pat-002', addDaysIso(-120), addDaysIso(245));

  db.prepare(
    `INSERT INTO insurance_claims (id, organization_id, store_id, policy_id, patient_id, admission_id, claim_no, scheme_type, preauth_no, claimed_paise, approved_paise, patient_payable_paise, insurer_payable_paise, status, documents_json)
     VALUES (?, ?, ?, ?, ?, ?, 'CLM-PMJAY-001', 'PMJAY', 'PRE-MH-9012', 425000, 0, 0, 425000, 'PREAUTH_PENDING', '["Admission Note","Doctor Order","Lab Culture"]')`
  ).run('clm-001', orgId, 'store-hosp-01', 'pol-001', 'pat-002', 'adm-001');

  // Delivery Job for Delivery Personnel Role
  db.prepare(
    `INSERT INTO deliveries (id, organization_id, store_id, sale_id, patient_id, rider_id, address_enc, status, eta_minutes, otp_code)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'OUT_FOR_DELIVERY', 20, '4821')`
  ).run('del-001', orgId, 'store-retail-01', pastSaleId, 'pat-001', 'usr-deliv', encryptPII('14 Prabhat Road, Deccan Gymkhana, Pune'));
}
