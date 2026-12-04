# Project Understanding — Autonomous AI-Native Retail Pharmacy & Hospital Dispensary OS (Stage 4)

## 1. Executive Context
- **RFP Document ID**: `RFP-PHARMA-STG4-V3` (Stage 4 of 4 — Standalone-Yet-Linked Enterprise Suite)
- **Target Segment**: 850,000+ Retail Chemists, Pharmacy Chains (2–500+ outlets), and Hospital IPD/OPD Pharmacies.
- **Core Mandate**: Build an end-to-end, offline-first, multi-tenant, role-secured Retail Pharmacy and Hospital Dispensary Operating System that unifies Indian statutory pharmacy workflows (Schedule H/H1/X/NDPS, DPCO/NPPA, H2 QR/VRS, GST/HSN, TPA/PM-JAY/CGHS/ECHS) with U.S.-grade clinical decision support (DDI, allergy, duplicate therapy, pediatric/renal/pregnancy safety) and hospital eMAR/unit-dose dispensing.
- **Deployment Targets**:
  1. **Desktop POS Application**: Cross-platform Electron desktop app (Windows/macOS/Linux) with local SQLite persistence, HID barcode scanner input, and ESC/POS thermal receipt printing support.
  2. **Web & PWA Application**: Cloud-deployable web application (Render-compatible) with Progressive Web App (PWA) offline support via IndexedDB + CRDT delta-sync queue, plus responsive mobile workflows for owners, delivery personnel, and patients.
  3. **Public & Partner APIs**: Versioned REST + HL7 FHIR R4 APIs with OpenAPI 3.1 specification so external systems and third-party builders can integrate cleanly.

## 2. Ecosystem Architecture & Entity Relationships
```
[Stage 2 Manufacturer Serialization] ---> (VRS / EPCIS H2 2D DataMatrix) ---> [Stage 4 Pharmacy OS]
[Stage 3 Stockist ERP / Pharmarack / Retailio / Marg / Tally] <---> (QR/ASN Inwarding, POs, Debit Notes)
[Module 6 National Entity Data Lake] ---> (60-sec Onboarding: Profile, Drug License, GSTIN, 250k+ Salt Graph)
[Module 5 Metro-Line Control Tower] <--- (Anonymized Dispensing Telemetry, Epidemic Spikes, Recall Quarantine)
[Hospital HIS / EMR] <---> (HL7 FHIR / REST: Ward Indents, Orders, eMAR, Billing)
[Patients / Insurers] <---> (WhatsApp Refills, Patient Refill Portal, TPA / PM-JAY / CGHS / ECHS Claims)
```

## 3. Confirmed Requirements vs. Implementation Assumptions

### Confirmed from RFP & Prompt
1. **14 User Roles** with strict RBAC and multi-tenant isolation (`organization_id`, `store_id`, `department_id`):
   - Organization Administrator, Pharmacy Owner, Store Manager, Registered Pharmacist, Cashier, Inventory Manager, Procurement Manager, Hospital Pharmacist, Doctor, Nurse, Insurance & Billing Executive, Auditor, Delivery Personnel, Patient.
2. **Sub-Module 4.1 (Retail POS & Margin Engine)**:
   - Keyboard-first + touch POS, `<150ms` barcode/salt search, GS1/EAN scanning, FEFO batch selection, multiple held carts, box/strip/loose-tablet fraction math (integer base units), fixed-precision integer paise/decimal math for GST/MRP/discounts, split payments (cash, card, UPI QR, store credit/khata), thermal & A5 GST invoices, returns/refunds, QR/ASN invoice inwarding (`<30s` for 100 lines).
3. **Sub-Module 4.2 (Statutory & Anti-Counterfeit)**:
   - Schedule H, H1, X, NDPS registers (doctor name/reg no, patient name/address/ID, scanned Rx image), Schedule H2 2D DataMatrix QR/EPCIS VRS verification, `<5s` recall/quarantine block, DPCO/NPPA ceiling price guardrail, Drug License (Form 20/21/20B/21B/20C) verification.
4. **Sub-Module 4.3 (Clinical Decision Support & Prescription OCR)**:
   - Deterministic rules engine for Drug-Drug Interactions (DDI Severity 1/2/3), drug-allergy screening, duplicate therapy, pediatric/renal/pregnancy contraindications, dosage range validation, counseling prompts, exact salt/generic substitution (without margin-biased unsafe swaps), and multimodal AI prescription OCR with mandatory pharmacist verification + multilingual (English/Hindi/regional) dosage labels + full manual fallback.
5. **Sub-Module 4.4 (Hospital IPD/OPD & TPA/Insurance)**:
   - Patient/ward/bed management, doctor medication orders, ward indents, unit-dose kits, bedside barcode eMAR (dispensed != administered), nurse returns, OT/ICU crash-cart & narcotic tracking, discharge e-prescriptions, HL7 FHIR/REST integration, multi-store HQ transfers & consolidated GST, TPA/PM-JAY/CGHS/ECHS claim lifecycle.
6. **Sub-Module 4.5 (Autonomous Operational AI Agents)**:
   - Multi-Distributor Procurement Agent (velocity, seasonality, credit limits, `10+1`/CD scheme math, split POs with approval guardrails).
   - Dead-Stock & Near-Expiry Agent (120-day flag, safe substitute prioritization, return debit notes before cutoff).
   - Chronic Patient Refill & WhatsApp Copilot (depletion math, consent-gated reminders, one-tap delivery checkout).
   - Contextual AI Assistant grounded strictly in authorized tenant DB records, plus modular LLM/ZDR provider abstraction with deterministic local fallback.
7. **Sub-Module 4.6 & Offline-First Architecture**:
   - Bidirectional adapters for Stage 3/Pharmarack/Retailio/Marg/Tally, Module 5 Control Tower (privacy-scrubbed telemetry), Module 6 Data Lake (60-sec onboarding), WhatsApp, Razorpay/UPI, ESC/POS, HID scanners.
   - Embedded local storage (SQLite) + CRDT delta-sync with immutable event log, idempotent checkout, and safe offline inventory reservation.
8. **QA & Security**:
   - 20,000+ automated fuzz tests (fraction math, GST rounding, DDI, H1/X, concurrent stock, offline sync), Playwright E2E, Semgrep/static security checks, AES-256 encryption at rest for sensitive patient/Rx data, zero PII in telemetry/AI logs.

### Explicit Implementation Assumptions & Environmental Boundaries
1. **Database Engine**: Local runtime has Node.js v26.13.0 with built-in `node:sqlite`, while Docker/PostgreSQL is not installed locally. We will implement a dual-compatible SQL persistence layer using SQLite (`node:sqlite` WAL mode) as the zero-config embedded/offline/demo runtime AND ship complete PostgreSQL multi-tenant Row-Level Security (RLS) migrations + `pg` adapter support for cloud PostgreSQL deployments.
2. **Desktop Runtime**: Rust/Cargo is not installed on this Windows host, so **Electron** (explicitly approved in RFP Section 5: *"Tauri (Rust) or Electron cross-platform desktop POS"*) is selected for the cross-platform desktop application build.
3. **External Credentials & Licensed Clinical Datasets**: Live external API keys (Stage 2/3/5/6, Pharmarack, Retailio, WhatsApp Cloud API, Razorpay, Pine Labs, First Databank/Medi-Span, OpenAI/DeepSeek) are not provided in the workspace. All external connectors will implement real HTTP/webhook client logic with circuit breakers, retries, HMAC verification, and idempotency keys, alongside clearly labeled **Sandbox Adapters** when live credentials are absent. Clinical rules and the medicine/salt knowledge graph will be seeded with a rich, deterministic, evidence-aligned starter dataset (expandable via CSV/JSON bulk loader to 250,000+ mappings, and benchmarked at 250,000 synthetic rows).
4. **AI Provider Runtime**: Supports configurable ZDR-compliant OpenAI-compatible/DeepSeek/Qwen/Gemini API endpoints via `.env`, automatically falling back to deterministic local parsing, TF-IDF/rule-based OCR & NLP, and linear optimization engines when no API key is configured, with transparent runtime mode indicators.
