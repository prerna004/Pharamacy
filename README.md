# PharmaOS Stage 4 — Autonomous AI-Native Retail Pharmacy & Hospital Dispensary OS

A complete, offline-first, multi-tenant Retail Pharmacy and Hospital Dispensary Operating System (`RFP-PHARMA-STG4-V3`) built with Node.js/TypeScript, SQLite (WAL) + PostgreSQL RLS schema, React 19 + Tailwind CSS PWA, and Electron Desktop shell.

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment (Optional)
Copy `.env.example` to `.env` and fill in optional keys (`AI_PROVIDER_URL`, `AI_API_KEY`, `WHATSAPP_CLOUD_TOKEN`, `RAZORPAY_KEY_ID`, `MODULE6_DATALAKE_URL`, `MODULE5_CONTROL_TOWER_URL`, `VRS_ENDPOINT_URL`). When external credentials are omitted, adapters operate in explicitly labeled Sandbox/Deterministic Fallback mode.

### 3. Build & Run Web + API Server
```bash
npm run build
npm run start
```
- **Web App**: `http://localhost:4000`
- **OpenAPI 3.1 Docs**: `http://localhost:4000/api/v1/docs`
- **OpenAPI JSON**: `http://localhost:4000/api/v1/openapi.json`
- **HL7 FHIR R4 CapabilityStatement**: `http://localhost:4000/api/v1/fhir/metadata`

### 4. Run Electron Desktop POS App
```bash
npm run electron
```

### 5. Run All Verification Suites
```bash
npm run test:fuzz   # 21,000 deterministic fuzz tests (fractions, GST, DDI, statutory, CRDT)
npm run test:unit   # Vitest API, RBAC, POS, Hospital eMAR, AI Agent integration suite
npm run test:perf   # 250,000-row catalog FTS5/barcode & recall lockout benchmark
npm run test:e2e    # Playwright Chrome end-to-end UI suite
```

## Seeded Demo Accounts (Synthetic Data Only)
All seeded accounts share the synthetic demo password `PharmaOS@2026`:
- `owner@pharmaos.in` (`PHARMACY_OWNER`)
- `pharmacist@pharmaos.in` (`REGISTERED_PHARMACIST`)
- `cashier@pharmaos.in` (`CASHIER`)
- `hpharm@pharmaos.in` (`HOSPITAL_PHARMACIST` — Hospital Store)
- `doctor@pharmaos.in` (`DOCTOR` — Hospital Store)
- `nurse@pharmaos.in` (`NURSE` — Hospital Store)
- `billing@pharmaos.in` (`INSURANCE_EXEC` — Hospital Store)
- `inventory@pharmaos.in` (`INVENTORY_MANAGER`)
- `procurement@pharmaos.in` (`PROCUREMENT_MANAGER`)
- `auditor@pharmaos.in` (`AUDITOR`)
- `delivery@pharmaos.in` (`DELIVERY_PERSONNEL`)
- `patient@pharmaos.in` (`PATIENT`)
- `admin@pharmaos.in` (`ORG_ADMIN`)
- `manager@pharmaos.in` (`STORE_MANAGER`)
