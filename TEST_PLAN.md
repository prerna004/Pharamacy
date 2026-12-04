# Test Plan & Quality Assurance Strategy

## 1. Test Pyramid & Coverage Targets
1. **Unit & Property-Based Fuzz Tests (`tests/fuzz/`) — Target: 20,000+ cases**:
   - **Fraction & GST Math Fuzzing (7,000 cases)**: Randomized box/strip/loose quantities, diverse pack sizes (`10s`, `15s`, `6s`, `30s`), GST slabs (`0%`, `5%`, `12%`, `18%`), discounts, and partial returns verifying zero rounding drift (`sum(line_totals) == invoice_total`) and exact integer base-unit conservation.
   - **Clinical DDI & Allergy Fuzzing (5,000 cases)**: Randomized multi-drug carts, duplicate salts, allergy classes, pediatric weights, renal eGFR thresholds, and missing clinical attributes verifying deterministic Severity 1/2/3 detection and zero false-safe outputs.
   - **Statutory & DPCO Fuzzing (4,000 cases)**: Schedule H/H1/X/NDPS/OTC combinations, missing doctor/patient/Rx fields, expired/recalled batches, and NPPA ceiling breaches.
   - **Offline CRDT & Concurrency Fuzzing (4,000+ cases)**: Out-of-order HLC delta events, duplicate idempotency keys, concurrent stock deductions, and multi-terminal offline oversell conflict detection.
2. **API, RBAC & Integration Tests (`tests/integration/`)**:
   - All 14 roles tested against authorized and forbidden endpoints (verifying server-side `403` enforcement).
   - End-to-end checkout idempotency, split payments, purchase inwarding (100-line invoice), Hospital eMAR state machine (`PRESCRIBED -> VERIFIED -> DISPENSED -> ADMINISTERED/RETURNED`), TPA claims lifecycle, and AI agent outputs.
3. **Performance Benchmarks (`tests/perf/`)**:
   - Barcode/salt search latency across 250,000-row catalog (`target < 150ms`).
   - 100-line distributor QR/ASN invoice inwarding (`target < 30s`).
   - Recall block propagation (`target < 5s`).
4. **End-to-End Browser & Accessibility Tests (`tests/e2e/` via Playwright)**:
   - Cashier retail sale & return flow, Pharmacist Rx verification & DDI override, Hospital Pharmacist ward indent & eMAR flow, Owner dashboard & AI Procurement/Expiry agents, Offline mode simulation & sync recovery, light/dark mode & keyboard navigation.
5. **Security Audit**:
   - Static analysis (Semgrep / security lint checks), SQL injection, XSS, CSRF/origin checks, PII encryption verification, and log redaction audit.

## 2. Test Data Policy
- All tests use 100% synthetic patients, synthetic doctor registrations, and synthetic pharmacy licenses. Zero real patient data is used.
