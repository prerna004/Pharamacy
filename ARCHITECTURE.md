# System Architecture — PharmaOS Stage 4

## 1. Architectural Style
A **Modular Monolith with Bounded Engines** in TypeScript/Node.js paired with a **React + Vite PWA Frontend** and an **Electron Desktop Shell**. This preserves clear separation of concerns without brittle microservice overhead while keeping every engine independently testable and deployable on Render or locally on a pharmacy counter PC.

```
+-----------------------------------------------------------------------------+
|                         CLIENTS & HARDWARE PERIPHERALS                      |
|  [Electron Desktop POS]   [Web / Mobile PWA]   [USB/BT HID Scanner, ESC/POS]|
|  - Local SQLite Cache     - IndexedDB Delta Queue - Print Templates (A5/80mm)|
+--------------------------------------+--------------------------------------+
                                       | HTTPS / REST / HL7 FHIR / OpenAPI 3.1
+--------------------------------------v--------------------------------------+
|                      API GATEWAY & SECURITY LAYER (Express)                 |
|  - JWT + Session Store   - RBAC Permission Guard   - Tenant Context (Org/Store)
|  - Rate Limiter          - Zod Schema Validation   - Audit & Idempotency Mw |
+--------------------------------------+--------------------------------------+
                                       |
+--------------------------------------v--------------------------------------+
|                        DOMAIN & SAFETY ENGINES                              |
|  1. Financial & Fraction Engine (Integer Base Units + Integer Paise GST)    |
|  2. Statutory Compliance Engine (Sch H/H1/X/NDPS, DPCO Ceiling, H2 VRS)     |
|  3. Clinical Decision Support Engine (Deterministic DDI, Allergy, Dose)     |
|  4. AI Orchestration & ZDR Proxy (OCR, Procurement, Expiry, Refill, Q&A)    |
|  5. Hospital IPD/OPD & HL7 FHIR Engine (Orders, Indents, eMAR, Narcotics)   |
|  6. Insurance & TPA Adjudication Engine (PM-JAY, CGHS, ECHS, Private TPA)   |
|  7. CRDT Delta-Sync & Conflict Reconciliation Engine                        |
+--------------------------------------+--------------------------------------+
                                       |
+--------------------------------------v--------------------------------------+
|                         PERSISTENCE & KNOWLEDGE GRAPH                       |
|  - Primary Operational DB: SQLite (WAL mode via node:sqlite) / PostgreSQL   |
|    (Multi-tenant RLS schema provided in db/postgres_rls.sql)                |
|  - High-Speed Salt/Brand/DDI Lookup Index (FTS5 / In-Memory Prefix Trie)    |
|  - AES-256-GCM Field Encryption for Patient PII & Prescription Scans        |
+--------------------------------------+--------------------------------------+
                                       |
+--------------------------------------v--------------------------------------+
|                   ECOSYSTEM ADAPTERS (Circuit Breaker + Retries)            |
|  - Module 6 Data Lake (60s Onboarding)  - Module 5 Control Tower (Telemetry)|
|  - Stage 3 Stockist / Pharmarack / Retailio / Marg / Tally                  |
|  - WhatsApp Business Cloud API          - Razorpay / Dynamic UPI QR         |
+-----------------------------------------------------------------------------+
```

## 2. Repository Layout
- `server/`: TypeScript Express API, domain engines, database schema & seeders, AI agents, ecosystem adapters, OpenAPI spec.
- `web/`: React 19 + TypeScript + Vite + Tailwind CSS frontend (POS, Inventory, Purchases, Prescriptions, Patients, Hospital IPD/OPD, Insurance, Reports, Settings, PWA offline CRDT store).
- `electron/`: Cross-platform Electron desktop wrapper (`main.ts`, `preload.ts`) with native print/HID hooks and embedded server launcher.
- `tests/`: Unit tests, 20,000+ deterministic fuzz tests, API/concurrency integration tests, and Playwright E2E suite.
- `db/`: PostgreSQL multi-tenant RLS migration SQL and backup/restore scripts.

## 3. Core Invariants
1. **Exact Integer Arithmetic**:
   - Inventory quantities stored in **base units** (`base_units_qty INTEGER`) where `1 Box = strips_per_box * units_per_strip`, `1 Strip = units_per_strip`.
   - Money stored in **paise** (1 INR = 100 paise, `INTEGER`) with deterministic half-up rounding only at tax-line finalization.
2. **Idempotent Checkout**: Every sale carries a client-generated UUID `idempotency_key` + `offline_seq`. Repeated retries or callbacks return the exact original invoice without double-deducting stock.
3. **Clinical & Statutory Safety Gate**: Dispensing is blocked server-side if required Schedule H1/X/NDPS fields are missing, if a batch is expired/recalled/quarantined, or if a Level 1 (Contraindicated) DDI/allergy lacks explicit pharmacist override + justification.
4. **CRDT Delta-Sync**: Offline events are append-only operations (`SALE_CREATED`, `STOCK_RESERVED`, `STOCK_ADJUSTED`, `RX_VERIFIED`) with `(store_id, terminal_id, hlc_timestamp, seq)`. Conflicts (e.g., concurrent last-strip sales across two offline terminals) generate an explicit `RECONCILIATION_REQUIRED` stock variance task rather than silently dropping sales or corrupting stock.
5. **Privacy-Scrubbed Telemetry & ZDR AI**: Patient names, phone numbers, and IDs are encrypted at rest (AES-256-GCM) and stripped before telemetry emission to Module 5 or external LLM inference.
