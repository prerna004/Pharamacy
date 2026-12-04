import { DatabaseSync } from 'node:sqlite';

export const SCHEMA_SQL = `
-- Organizations & Multi-Store Tenants
CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  legal_entity_name TEXT NOT NULL,
  gstin TEXT NOT NULL,
  pan TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  store_type TEXT NOT NULL CHECK (store_type IN ('RETAIL', 'HOSPITAL', 'CHAIN_HQ', 'WAREHOUSE')),
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  pincode TEXT NOT NULL,
  phone TEXT NOT NULL,
  gstin TEXT NOT NULL,
  drug_license_20 TEXT,
  drug_license_21 TEXT,
  drug_license_20b TEXT,
  drug_license_21b TEXT,
  drug_license_20c TEXT,
  license_valid_until TEXT,
  module6_entity_id TEXT,
  onboarded_via_module6 INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, code)
);

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  name TEXT NOT NULL,
  dept_type TEXT NOT NULL CHECK (dept_type IN ('OPD', 'IPD', 'ICU', 'OT', 'WARD', 'RETAIL_COUNTER')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Users, Sessions & Audit
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  default_store_id TEXT REFERENCES stores(id),
  department_id TEXT REFERENCES departments(id),
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL,
  pharmacist_reg_no TEXT,
  doctor_reg_no TEXT,
  password_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  patient_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  token_jti TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT,
  user_id TEXT,
  user_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details_json TEXT,
  ip_address TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_org_time ON audit_logs(organization_id, created_at DESC);

-- Medicine Catalog & Salt Knowledge Graph (250k+ capable)
CREATE TABLE IF NOT EXISTS medicines (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  sku_code TEXT NOT NULL,
  brand_name TEXT NOT NULL,
  generic_name TEXT NOT NULL,
  salt_composition TEXT NOT NULL,
  strength TEXT NOT NULL,
  dosage_form TEXT NOT NULL,
  route TEXT NOT NULL DEFAULT 'ORAL',
  release_mechanism TEXT NOT NULL DEFAULT 'IR',
  manufacturer TEXT NOT NULL,
  barcode TEXT,
  strips_per_box INTEGER NOT NULL DEFAULT 10,
  units_per_strip INTEGER NOT NULL DEFAULT 10,
  base_unit_name TEXT NOT NULL DEFAULT 'TABLET',
  allow_loose_sale INTEGER NOT NULL DEFAULT 1,
  hsn_code TEXT NOT NULL DEFAULT '30049099',
  gst_bps INTEGER NOT NULL DEFAULT 1200,
  schedule_class TEXT NOT NULL DEFAULT 'OTC' CHECK (schedule_class IN ('OTC', 'H', 'H1', 'X', 'NDPS', 'H2')),
  is_jan_aushadhi INTEGER NOT NULL DEFAULT 0,
  is_narcotic INTEGER NOT NULL DEFAULT 0,
  is_cold_chain INTEGER NOT NULL DEFAULT 0,
  storage_temp TEXT DEFAULT 'Store below 25C',
  nppa_ceiling_paise INTEGER,
  min_stock_base_units INTEGER NOT NULL DEFAULT 200,
  max_adult_daily_mg REAL,
  pediatric_mg_per_kg REAL,
  pregnancy_category TEXT DEFAULT 'C',
  renal_caution INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, sku_code)
);
CREATE INDEX IF NOT EXISTS idx_med_barcode ON medicines(organization_id, barcode);
CREATE INDEX IF NOT EXISTS idx_med_salt ON medicines(organization_id, salt_composition, strength);
CREATE INDEX IF NOT EXISTS idx_med_brand ON medicines(organization_id, brand_name);

CREATE VIRTUAL TABLE IF NOT EXISTS medicines_fts USING fts5(
  medicine_id UNINDEXED,
  organization_id UNINDEXED,
  brand_name,
  generic_name,
  salt_composition,
  strength,
  manufacturer,
  barcode,
  tokenize='unicode61',
  prefix='2 3'
);

-- Batches & Immutable Stock Movement Ledger
CREATE TABLE IF NOT EXISTS distributors (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  gstin TEXT NOT NULL,
  drug_license_no TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  city TEXT NOT NULL,
  credit_limit_paise INTEGER NOT NULL DEFAULT 50000000,
  credit_used_paise INTEGER NOT NULL DEFAULT 0,
  avg_delivery_hours INTEGER NOT NULL DEFAULT 12,
  default_scheme TEXT DEFAULT '10+1',
  cash_discount_bps INTEGER NOT NULL DEFAULT 200,
  connector_type TEXT NOT NULL DEFAULT 'STAGE3_ERP',
  is_verified INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  medicine_id TEXT NOT NULL REFERENCES medicines(id),
  distributor_id TEXT REFERENCES distributors(id),
  batch_no TEXT NOT NULL,
  gtin TEXT,
  serial_no TEXT,
  mfg_date TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  mrp_paise INTEGER NOT NULL,
  ptr_paise INTEGER NOT NULL,
  pts_paise INTEGER NOT NULL,
  gst_bps INTEGER NOT NULL,
  available_base_units INTEGER NOT NULL DEFAULT 0,
  reserved_base_units INTEGER NOT NULL DEFAULT 0,
  quarantined_base_units INTEGER NOT NULL DEFAULT 0,
  damaged_base_units INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RECALLED', 'QUARANTINED', 'EXPIRED', 'DEPLETED')),
  vrs_status TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (vrs_status IN ('VERIFIED', 'UNVERIFIED', 'FAILED', 'RECALLED')),
  recall_reason TEXT,
  cold_chain_breach INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(store_id, medicine_id, batch_no)
);
CREATE INDEX IF NOT EXISTS idx_batch_fefo ON batches(store_id, medicine_id, status, expiry_date);
CREATE INDEX IF NOT EXISTS idx_batch_expiry ON batches(store_id, expiry_date);

CREATE TABLE IF NOT EXISTS stock_ledger (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  medicine_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'INWARD', 'SALE', 'RETURN_RESTOCK', 'RETURN_QUARANTINE', 'ADJUSTMENT',
    'TRANSFER_OUT', 'TRANSFER_IN', 'RECALL_QUARANTINE', 'DAMAGE', 'EXPIRY_WRITE_OFF',
    'WARD_DISPENSE', 'NURSE_RETURN'
  )),
  delta_base_units INTEGER NOT NULL,
  balance_after_base_units INTEGER NOT NULL,
  reference_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  reason TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ledger_store_med ON stock_ledger(store_id, medicine_id, created_at DESC);

-- Patients, Consents & Doctors
CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  uhid TEXT NOT NULL,
  full_name_enc TEXT NOT NULL,
  phone_enc TEXT NOT NULL,
  phone_hash TEXT NOT NULL,
  address_enc TEXT,
  id_proof_enc TEXT,
  age_years INTEGER,
  weight_kg REAL,
  sex TEXT CHECK (sex IN ('M', 'F', 'O')),
  is_pregnant INTEGER NOT NULL DEFAULT 0,
  egfr REAL DEFAULT 90,
  allergies_json TEXT NOT NULL DEFAULT '[]',
  chronic_conditions_json TEXT NOT NULL DEFAULT '[]',
  khata_balance_paise INTEGER NOT NULL DEFAULT 0,
  whatsapp_opt_in INTEGER NOT NULL DEFAULT 0,
  refill_consent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, uhid)
);
CREATE INDEX IF NOT EXISTS idx_patient_phone_hash ON patients(organization_id, phone_hash);

CREATE TABLE IF NOT EXISTS doctors (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  full_name TEXT NOT NULL,
  registration_no TEXT NOT NULL,
  specialty TEXT,
  clinic_or_hospital TEXT,
  phone TEXT,
  is_verified INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(organization_id, registration_no)
);

-- Prescriptions & OCR
CREATE TABLE IF NOT EXISTS prescriptions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  patient_id TEXT REFERENCES patients(id),
  doctor_id TEXT REFERENCES doctors(id),
  doctor_name_snapshot TEXT,
  doctor_reg_snapshot TEXT,
  patient_name_snapshot_enc TEXT,
  rx_date TEXT NOT NULL,
  image_data_enc TEXT,
  image_mime TEXT,
  ocr_raw_json TEXT,
  extracted_items_json TEXT NOT NULL DEFAULT '[]',
  overall_confidence REAL DEFAULT 1.0,
  status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status IN ('PENDING_REVIEW', 'VERIFIED', 'DISPENSED', 'PARTIAL', 'REJECTED', 'EXPIRED')),
  verified_by TEXT REFERENCES users(id),
  verified_at TEXT,
  counseling_notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Retail POS: Held Carts, Sales, Invoices, Payments & Returns
CREATE TABLE IF NOT EXISTS held_carts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  cashier_id TEXT NOT NULL,
  label TEXT NOT NULL,
  patient_id TEXT,
  cart_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  invoice_no TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  terminal_id TEXT NOT NULL DEFAULT 'POS-01',
  cashier_id TEXT NOT NULL REFERENCES users(id),
  pharmacist_id TEXT REFERENCES users(id),
  patient_id TEXT REFERENCES patients(id),
  prescription_id TEXT REFERENCES prescriptions(id),
  subtotal_paise INTEGER NOT NULL,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  gst_paise INTEGER NOT NULL,
  cgst_paise INTEGER NOT NULL,
  sgst_paise INTEGER NOT NULL,
  round_off_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('PENDING_PAYMENT', 'COMPLETED', 'PARTIAL_RETURN', 'RETURNED', 'CANCELLED')),
  is_offline_sale INTEGER NOT NULL DEFAULT 0,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED' CHECK (sync_status IN ('SYNCED', 'PENDING_SYNC', 'CONFLICT')),
  ddi_override_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(store_id, invoice_no)
);
CREATE INDEX IF NOT EXISTS idx_sales_store_date ON sales(store_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  medicine_id TEXT NOT NULL REFERENCES medicines(id),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  selling_unit TEXT NOT NULL CHECK (selling_unit IN ('BOX', 'STRIP', 'LOOSE')),
  quantity INTEGER NOT NULL,
  base_units_deducted INTEGER NOT NULL,
  returned_base_units INTEGER NOT NULL DEFAULT 0,
  mrp_paise INTEGER NOT NULL,
  unit_price_paise INTEGER NOT NULL,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  taxable_paise INTEGER NOT NULL,
  gst_bps INTEGER NOT NULL,
  gst_paise INTEGER NOT NULL,
  line_total_paise INTEGER NOT NULL,
  hsn_code TEXT NOT NULL,
  dpco_ceiling_exceeded INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('CASH', 'CARD', 'UPI', 'KHATA', 'INSURANCE')),
  amount_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'SETTLED' CHECK (status IN ('PENDING', 'SETTLED', 'FAILED', 'REFUNDED')),
  provider_ref TEXT,
  upi_qr_payload TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sales_returns (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  processed_by TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  refund_method TEXT NOT NULL CHECK (refund_method IN ('CASH', 'UPI', 'CARD', 'KHATA')),
  total_refund_paise INTEGER NOT NULL,
  items_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Statutory Registers (Schedule H, H1, X, NDPS) - Append-Only with Amendment Log
CREATE TABLE IF NOT EXISTS statutory_registers (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  sale_item_id TEXT NOT NULL REFERENCES sale_items(id),
  schedule_class TEXT NOT NULL CHECK (schedule_class IN ('H', 'H1', 'X', 'NDPS')),
  medicine_id TEXT NOT NULL,
  medicine_name TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  quantity_base_units INTEGER NOT NULL,
  doctor_name TEXT NOT NULL,
  doctor_reg_no TEXT NOT NULL,
  patient_name_enc TEXT NOT NULL,
  patient_address_enc TEXT NOT NULL,
  patient_id_proof_enc TEXT NOT NULL,
  prescription_id TEXT,
  dispensed_by TEXT NOT NULL,
  dispensed_at TEXT NOT NULL DEFAULT (datetime('now')),
  amendment_note TEXT,
  amended_by TEXT,
  amended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_stat_reg_store ON statutory_registers(store_id, schedule_class, dispensed_at DESC);

-- Clinical Knowledge Graph (DDI Rules & Alerts)
CREATE TABLE IF NOT EXISTS ddi_rules (
  id TEXT PRIMARY KEY,
  salt_a TEXT NOT NULL,
  salt_b TEXT NOT NULL,
  severity INTEGER NOT NULL CHECK (severity IN (1, 2, 3)),
  summary TEXT NOT NULL,
  mechanism TEXT NOT NULL,
  counseling_prompt TEXT NOT NULL,
  reference_source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ddi_salts ON ddi_rules(salt_a, salt_b);

CREATE TABLE IF NOT EXISTS clinical_alerts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  sale_id TEXT,
  patient_id TEXT,
  alert_type TEXT NOT NULL,
  severity INTEGER NOT NULL,
  affected_medicines TEXT NOT NULL,
  message TEXT NOT NULL,
  counseling_prompt TEXT,
  overridden_by TEXT,
  override_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Purchases, QR/ASN Inwarding, Debit Notes & Inter-Store Transfers
CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  distributor_id TEXT NOT NULL REFERENCES distributors(id),
  po_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'RECEIVED', 'CANCELLED')),
  source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'AI_PROCUREMENT')),
  total_paise INTEGER NOT NULL,
  items_json TEXT NOT NULL,
  rationale TEXT,
  created_by TEXT NOT NULL,
  approved_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_invoices (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  distributor_id TEXT NOT NULL REFERENCES distributors(id),
  supplier_invoice_no TEXT NOT NULL,
  invoice_date TEXT NOT NULL,
  inward_mode TEXT NOT NULL CHECK (inward_mode IN ('QR_ASN', 'API_BRIDGE', 'MANUAL')),
  line_count INTEGER NOT NULL,
  total_paise INTEGER NOT NULL,
  inwarded_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(store_id, distributor_id, supplier_invoice_no)
);

CREATE TABLE IF NOT EXISTS debit_notes (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  distributor_id TEXT NOT NULL REFERENCES distributors(id),
  debit_note_no TEXT NOT NULL UNIQUE,
  reason TEXT NOT NULL,
  total_paise INTEGER NOT NULL,
  items_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'GENERATED' CHECK (status IN ('GENERATED', 'SENT', 'SETTLED')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stock_transfers (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  from_store_id TEXT NOT NULL REFERENCES stores(id),
  to_store_id TEXT NOT NULL REFERENCES stores(id),
  medicine_id TEXT NOT NULL REFERENCES medicines(id),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  quantity_base_units INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('REQUESTED', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED')),
  initiated_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Hospital IPD/OPD Pharmacy & eMAR
CREATE TABLE IF NOT EXISTS hospital_wards (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  name TEXT NOT NULL,
  ward_type TEXT NOT NULL CHECK (ward_type IN ('GENERAL', 'ICU', 'OT', 'PEDIATRIC', 'MATERNITY', 'EMERGENCY')),
  total_beds INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS hospital_admissions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL REFERENCES stores(id),
  patient_id TEXT NOT NULL REFERENCES patients(id),
  ward_id TEXT NOT NULL REFERENCES hospital_wards(id),
  bed_no TEXT NOT NULL,
  attending_doctor_id TEXT NOT NULL REFERENCES doctors(id),
  admission_no TEXT NOT NULL UNIQUE,
  diagnosis TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ADMITTED' CHECK (status IN ('ADMITTED', 'TRANSFERRED', 'DISCHARGED')),
  admitted_at TEXT NOT NULL DEFAULT (datetime('now')),
  discharged_at TEXT
);

CREATE TABLE IF NOT EXISTS medication_orders (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  admission_id TEXT NOT NULL REFERENCES hospital_admissions(id),
  patient_id TEXT NOT NULL REFERENCES patients(id),
  doctor_id TEXT NOT NULL REFERENCES doctors(id),
  medicine_id TEXT NOT NULL REFERENCES medicines(id),
  dose_text TEXT NOT NULL,
  route TEXT NOT NULL,
  frequency TEXT NOT NULL,
  total_base_units INTEGER NOT NULL,
  dispensed_base_units INTEGER NOT NULL DEFAULT 0,
  returned_base_units INTEGER NOT NULL DEFAULT 0,
  is_urgent INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PRESCRIBED' CHECK (status IN ('PRESCRIBED', 'VERIFIED', 'DISPENSED', 'PARTIAL', 'ADMINISTERED', 'RETURNED', 'CANCELLED')),
  verified_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS emar_administrations (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES medication_orders(id),
  admission_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  nurse_id TEXT NOT NULL REFERENCES users(id),
  scanned_patient_wristband TEXT NOT NULL,
  scanned_unit_barcode TEXT NOT NULL,
  administered_units INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ADMINISTERED', 'MISSED', 'HELD', 'RETURNED')),
  notes TEXT,
  administered_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS crash_carts (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  ward_id TEXT NOT NULL REFERENCES hospital_wards(id),
  cart_code TEXT NOT NULL,
  seal_no TEXT NOT NULL,
  last_checked_at TEXT NOT NULL,
  items_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS narcotic_logs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  ward_id TEXT,
  admission_id TEXT,
  medicine_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('ISSUE', 'ADMINISTER', 'WASTE', 'RETURN')),
  quantity_base_units INTEGER NOT NULL,
  witnessed_by TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Insurance & TPA Claims
CREATE TABLE IF NOT EXISTS insurance_policies (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  scheme_type TEXT NOT NULL CHECK (scheme_type IN ('PMJAY', 'CGHS', 'ECHS', 'PRIVATE_TPA')),
  insurer_name TEXT NOT NULL,
  policy_no TEXT NOT NULL,
  member_id TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  sum_insured_paise INTEGER NOT NULL,
  copay_bps INTEGER NOT NULL DEFAULT 1000,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'SUSPENDED'))
);

CREATE TABLE IF NOT EXISTS insurance_claims (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  policy_id TEXT NOT NULL REFERENCES insurance_policies(id),
  patient_id TEXT NOT NULL REFERENCES patients(id),
  sale_id TEXT,
  admission_id TEXT,
  claim_no TEXT NOT NULL UNIQUE,
  scheme_type TEXT NOT NULL,
  preauth_no TEXT,
  claimed_paise INTEGER NOT NULL,
  approved_paise INTEGER NOT NULL DEFAULT 0,
  patient_payable_paise INTEGER NOT NULL,
  insurer_payable_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PREAUTH_PENDING', 'SUBMITTED', 'PARTIAL_APPROVED', 'APPROVED', 'REJECTED', 'SETTLED')),
  rejection_reason TEXT,
  documents_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- AI Recommendations, Refill Schedules & Deliveries
CREATE TABLE IF NOT EXISTS ai_recommendations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  agent_type TEXT NOT NULL CHECK (agent_type IN ('PROCUREMENT', 'NEAR_EXPIRY', 'CHRONIC_REFILL')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  impact_paise INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'DISMISSED', 'EXECUTED')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  sale_id TEXT REFERENCES sales(id),
  patient_id TEXT REFERENCES patients(id),
  rider_id TEXT REFERENCES users(id),
  address_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ASSIGNED' CHECK (status IN ('ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED')),
  eta_minutes INTEGER DEFAULT 35,
  otp_code TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Offline CRDT Sync Events & Ecosystem Integration Events
CREATE TABLE IF NOT EXISTS sync_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  terminal_id TEXT NOT NULL,
  hlc_timestamp TEXT NOT NULL,
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'APPLIED' CHECK (status IN ('APPLIED', 'CONFLICT', 'RESOLVED')),
  conflict_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(store_id, terminal_id, seq)
);

CREATE TABLE IF NOT EXISTS integration_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  store_id TEXT,
  adapter_name TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('OUTBOUND', 'INBOUND')),
  idempotency_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'SANDBOX_SIMULATED', 'FAILED', 'RETRYING')),
  http_status INTEGER,
  payload_summary TEXT NOT NULL,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

export function initializeSchema(db: DatabaseSync): void {
  db.exec(SCHEMA_SQL);
}
