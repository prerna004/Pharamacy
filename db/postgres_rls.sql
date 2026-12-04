-- PostgreSQL Multi-Tenant Row-Level Security (RLS) Migration Script
-- Designed for Stage 4 PharmaOS multi-store cloud deployment (2 to 500+ outlets).
-- Set session context per request: SET LOCAL app.current_org_id = '<org_uuid>';

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  legal_entity_name TEXT NOT NULL,
  gstin TEXT NOT NULL,
  pan TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  store_type TEXT NOT NULL CHECK (store_type IN ('RETAIL', 'HOSPITAL', 'CHAIN_HQ', 'WAREHOUSE')),
  gstin TEXT NOT NULL,
  drug_license_20 TEXT,
  drug_license_21 TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(organization_id, code)
);

CREATE TABLE IF NOT EXISTS sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  store_id UUID NOT NULL REFERENCES stores(id),
  invoice_no TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  total_paise BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS statutory_registers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  store_id UUID NOT NULL REFERENCES stores(id),
  schedule_class TEXT NOT NULL CHECK (schedule_class IN ('H', 'H1', 'X', 'NDPS')),
  medicine_name TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  quantity_base_units INTEGER NOT NULL,
  doctor_reg_no TEXT NOT NULL,
  dispensed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable Row-Level Security on tenant tables
ALTER TABLE stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE statutory_registers ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_stores ON stores
  USING (organization_id::text = current_setting('app.current_org_id', true));

CREATE POLICY tenant_isolation_sales ON sales
  USING (organization_id::text = current_setting('app.current_org_id', true));

CREATE POLICY tenant_isolation_statutory ON statutory_registers
  USING (organization_id::text = current_setting('app.current_org_id', true));

-- Prevent DELETE on immutable statutory registers
CREATE OR REPLACE FUNCTION prevent_statutory_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Statutory register records cannot be deleted; use authorized amendment workflow.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_statutory_delete ON statutory_registers;
CREATE TRIGGER trg_prevent_statutory_delete
  BEFORE DELETE ON statutory_registers
  FOR EACH ROW EXECUTE FUNCTION prevent_statutory_delete();
