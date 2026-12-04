# Implementation Plan

We execute in vertical slices following the RFP's 4 milestones so each module delivers working database persistence, backend business rules, RBAC authorization, UI, and automated tests.

## Milestone 1: Core POS, Database, RBAC & Offline Sync
1. Scaffold monorepo (`package.json`, TypeScript configs, Express API, Vite React Tailwind frontend, Electron desktop shell).
2. Implement SQLite WAL database engine (`node:sqlite`), full normalized schema, migrations, and PostgreSQL RLS DDL export.
3. Implement Password hashing (`scrypt`), session/JWT auth, RBAC permissions matrix across all 14 roles, tenant isolation middleware, and audit logging.
4. Implement Module 6 National Entity Data Lake 60-second store onboarding flow (License Form 20/21/20B/21B/20C, GSTIN, distributor mapping).
5. Implement Medicine Catalog, Salt/Brand knowledge graph (FTS5 + Trie index), batch inventory ledger, box/strip/loose-tablet fraction engine, and integer-paise GST pricing engine.
6. Implement Retail POS (`PosPage`) with `<150ms` scan/search, FEFO batch auto-selection, generic substitute swap, held carts, split payments (Cash/Card/UPI QR/Khata), thermal 80mm & A5 GST invoice printing, and sales returns.
7. Implement Offline-First PWA IndexedDB + CRDT delta-sync queue with conflict detection and reconciliation UI.

## Milestone 2: Statutory Compliance, Anti-Counterfeit & Clinical Safety
1. Implement DPCO/NPPA ceiling price guardrails and Schedule H, H1, X, NDPS statutory capture + immutable Drug Inspector registers + authorized amendment workflow + export.
2. Implement Schedule H2 2D DataMatrix QR / EPCIS VRS verification service and `<5s` batch recall/quarantine propagation.
3. Implement Deterministic Clinical Decision Support (DDI Severity 1/2/3, allergy, duplicate therapy, pediatric/renal/pregnancy, dosage range) with counseling prompts and pharmacist override audit.
4. Implement Prescription Management & AI Prescription OCR (image/PDF upload, vision/local parser, confidence indicators, side-by-side pharmacist review, multilingual Hindi/English/regional dosage labels, manual fallback).

## Milestone 3: Hospital IPD/OPD, Insurance/TPA & Autonomous AI Agents
1. Implement Hospital IPD/OPD module: wards/beds, patient admission/discharge, doctor orders, ward indents, unit-dose kits, eMAR bedside barcode verification, nurse returns, OT/ICU crash-cart & narcotic log, and HL7 FHIR R4 endpoints.
2. Implement Multi-store HQ catalog sync, inter-store stock transfers, and consolidated GST summary.
3. Implement Insurance & TPA engine (PM-JAY, CGHS, ECHS, Private TPA): policy eligibility, pre-auth, split insurer/patient payable, claim submission, rejection/resubmission lifecycle.
4. Implement Zero-Typing QR/ASN 100-line distributor invoice inwarding (`<30s`).
5. Implement Autonomous AI Agents: Multi-Distributor Procurement Agent (`10+1`/CD scheme optimizer), 120-Day Near-Expiry & Dead-Stock Return Agent (debit notes & transfers), Chronic Patient Refill & WhatsApp Copilot, and Contextual AI Assistant.

## Milestone 4: Ecosystem Adapters, Electron Build, Fuzz QA & Security Audit
1. Implement Module 5 Metro-Line Control Tower telemetry stream (privacy-scrubbed), Stage 3/Pharmarack/Retailio/Marg/Tally connectors, WhatsApp Business & Payment adapters with circuit breakers, retries, and webhook HMAC verification.
2. Package Electron desktop app (`electron/`) and verify OpenAPI 3.1 docs + Render deployment configuration (`render.yaml`).
3. Run 20,000+ automated fuzz tests, concurrency/idempotency tests, Playwright E2E role/journey tests, performance benchmarks (`<150ms` scan, `<30s` 100-line inward, `<5s` recall, 250k catalog query), and security checks.
4. Perform Final First-Time User UI/UX Audit and compile complete Delivery Report.
