# Requirements Traceability Matrix (`RFP-PHARMA-STG4-V3`)

| Req ID | RFP / Prompt Section | Requirement Summary | Backend Module | Frontend / Client | Verification Method |
|---|---|---|---|---|---|
| REQ-001 | Sec 4 (RBAC) | 14 granular roles, multi-tenant org/store/dept isolation, server-side permission enforcement | `auth`, `rbac`, `tenantMiddleware` | Role-gated sidebar, route guards | Auth API & RBAC unit/E2E tests |
| REQ-002 | Sec 5 (UI/UX) | Healthcare-minimal UI, light/dark mode, no emojis, collapsible nav, global search, WCAG 2.2 AA | N/A | `AppShell`, `ThemeContext`, `GlobalSearch` | Playwright UI & keyboard audit |
| REQ-003 | Sec 6 (Dashboards) | Role-specific live DB-driven dashboards (Owner, Pharmacist, Hospital, Cashier, etc.) | `reports`, `dashboard` | `OverviewPage` | API & Playwright tests |
| REQ-004 | Mod 4.1 (POS) | `<150ms` barcode/GS1/salt search, keyboard-first flow, FEFO batch selection, held carts | `pos`, `catalog` | `PosPage` | Performance benchmark + E2E |
| REQ-005 | Mod 4.1 (Fractions) | Exact base-unit integer math (Box -> Strip -> Loose Tablet), loose-sale eligibility flag | `domain/fractionMath` | `PosPage` unit selector | 5,000+ fuzz tests |
| REQ-006 | Mod 4.1 (Tax/Pay) | Fixed-precision integer paise currency/GST/HSN math, split payments (Cash/Card/UPI/Khata), thermal & A5 GST print | `domain/pricing`, `pos/checkout` | `CheckoutDrawer`, `InvoicePrintView` | 5,000+ fuzz tests + idempotency test |
| REQ-007 | Mod 4.1 (Inwarding) | QR/ASN distributor invoice inwarding (`<30s` for 100 lines), scheme qty, PTR/PTS/MRP | `purchases/inward` | `PurchasesPage` | 100-line benchmark test |
| REQ-008 | Sec 8 (Catalog/Inv) | 250k-capable catalog, CSV import, deduplication, stock ledger, adjustments, transfers, cold-chain | `catalog`, `inventory` | `InventoryPage` | Integration + 250k index benchmark |
| REQ-009 | Mod 4.2 (Statutory) | Schedule H/H1/X/NDPS registers with doctor reg, patient ID, Rx scan; immutable audit trail | `compliance/registers` | `ComplianceTab` | Register validation & fuzz tests |
| REQ-010 | Mod 4.2 (Anti-Counterfeit) | Schedule H2 2D DataMatrix QR/EPCIS VRS verification, `<5s` recall/quarantine block, unverified fallback | `compliance/vrs`, `recalls` | `PosPage` scan alerts, `RecallsView` | VRS/Recall integration & latency test |
| REQ-011 | Mod 4.2 (DPCO/NPPA) | Real-time NPPA ceiling price guardrail alert & enforcement | `compliance/dpco` | `PosPage` price warning | Unit + checkout tests |
| REQ-012 | Mod 4.3 (CDS) | Deterministic DDI (Sev 1/2/3), allergy, duplicate therapy, pediatric/renal/pregnancy, dosage checks | `clinical/cdsEngine` | `ClinicalAlertsPanel` | 5,000+ clinical rule & fuzz tests |
| REQ-013 | Mod 4.3 (Substitutes) | Exact salt/strength/route generic & Jan Aushadhi substitute engine, no margin-only unsafe swap | `catalog/substitutes` | `SubstituteDrawer` | API & unit tests |
| REQ-014 | Mod 4.3 (Rx OCR) | Image/PDF/Camera upload, vision AI + fallback extraction, confidence flags, pharmacist review, multilingual labels | `clinical/ocr` | `PrescriptionsPage` | Upload validation & E2E tests |
| REQ-015 | Mod 4.4 (Hospital) | IPD/OPD patient/ward/bed, doctor orders, ward indents, unit-dose kits, eMAR bedside scan, nurse returns, OT/ICU crash-cart & narcotics, HL7 FHIR | `hospital`, `fhir` | `HospitalPage` | State-machine & FHIR API tests |
| REQ-016 | Mod 4.4 (Multi-store & TPA) | Multi-store catalog/transfers/consolidated GST; TPA/PM-JAY/CGHS/ECHS eligibility & claims lifecycle | `insurance`, `stores` | `InsuranceTab`, `StoresTab` | Claims state machine & API tests |
| REQ-017 | Mod 4.5 (AI Agents) | Procurement Agent (`10+1`/CD), Near-Expiry 120-day Agent, Chronic Refill WhatsApp Agent, Contextual Assistant | `ai/agents` | `AiCopilotDrawer`, `AgentsTab` | Agent logic & guardrail unit tests |
| REQ-018 | Mod 4.6 (Ecosystem) | Adapters for Stage 3/Pharmarack/Retailio/Marg/Tally, Module 5 Control Tower, Module 6 Data Lake (60s onboarding), WhatsApp, Payment | `integrations` | `IntegrationsSettings` | Adapter retry/circuit-breaker/HMAC tests |
| REQ-019 | Sec 16 (Offline/CRDT) | SQLite + IndexedDB offline billing, immutable delta-sync events, vector-clock/CRDT conflict resolution, safe stock reservation | `sync`, `offlineQueue` | `ConnectivityBanner`, `SyncQueueModal` | Offline/reconnect & conflict fuzz tests |
| REQ-020 | Sec 17 (Desktop/API) | Electron Desktop app + PWA + OpenAPI 3.1 REST APIs + HL7 FHIR endpoints | `electron/main`, `openapi` | Desktop + Web + Mobile PWA | Desktop build + OpenAPI spec validation |
| REQ-021 | Sec 19 (Security) | Scrypt/Argon2 password hashing, JWT/session revocation, AES-256-GCM Rx/PII encryption, ZDR AI proxy, rate limiting, CSRF/XSS/SQLi protection | `security/*` | Secure auth & consent UI | Security tests + static audit |
| REQ-022 | Sec 22 (QA) | 20,000+ fuzz tests, Playwright E2E across roles, concurrency & financial reconciliation tests | `tests/fuzz`, `tests/e2e` | Full app | Automated test suite execution |
