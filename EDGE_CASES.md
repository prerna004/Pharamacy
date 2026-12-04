# Edge Cases & Residual Risk Register

## 1. Retail POS, Inventory & Financial Edge Cases
| ID | Scenario | Detection / Guardrail | Recovery / Handling |
|---|---|---|---|
| EC-01 | Unknown or damaged barcode | Lookup returns miss in `<50ms` | Prompt immediate brand/salt search or manual entry; never fail silently |
| EC-02 | Duplicate barcode scan / double submit | Client debounce + server `idempotency_key` unique index | Duplicate checkout returns cached invoice (HTTP 200 idempotent replay) |
| EC-03 | Concurrent billing on last strip/tablets | SQLite `BEGIN IMMEDIATE` atomic conditional update (`available_base_units >= req`) | Rejects second counter with clear remaining qty; offers alternate batch/store |
| EC-04 | Loose-tablet sale on non-divisible pack (syrup, inhaler, vial, blister-locked) | `allow_loose_sale` boolean flag on medicine | Blocks loose unit selection in UI & API (`422 INVALID_SELLING_UNIT`) |
| EC-05 | Expired, recalled, or quarantined batch | Batch `expiry_date <= today` or `status IN ('RECALLED','QUARANTINED')` | Hard server-side block; highlights alternate clean FEFO batch |
| EC-06 | Different MRP / GST across batches of same SKU | Batch-level MRP, PTR, PTS, GST slab | Cart line binds to exact `batch_id`; never mixes batches in one line |
| EC-07 | Unauthorized discount or DPCO ceiling breach | Role max discount % + NPPA ceiling table | Blocks unauthorized discount (`403`); warns/blocks MRP > NPPA ceiling |
| EC-08 | Payment partial failure / UPI pending / browser refresh | Explicit `PENDING_PAYMENT` -> `PAID` -> `INVOICED` state machine; persisted draft | Draft & payment intent survive refresh; manual retry or split-pay adjustment |
| EC-09 | Invoice saved but printer offline | Invoice persisted prior to print dispatch | Allows instant reprint from invoice history or local PDF/A5 fallback |
| EC-10 | Return of recalled product or partial fraction return | Return references original `sale_item_id` & `batch_id` | Recalled returns route straight to `QUARANTINED` bucket, never `AVAILABLE` |

## 2. Statutory, Anti-Counterfeit & Clinical Edge Cases
| ID | Scenario | Detection / Guardrail | Recovery / Handling |
|---|---|---|---|
| EC-11 | Schedule H1/X/NDPS sale missing doctor reg, patient ID, or Rx image | Mandatory server validation by `schedule_class` | Dispensing blocked (`422 STATUTORY_FIELDS_REQUIRED`) until captured |
| EC-12 | VRS / EPCIS service offline during Schedule H2 QR scan | Circuit breaker trips or adapter offline | Displays `UNVERIFIED (VRS UNAVAILABLE)` status; never fakes `VERIFIED` |
| EC-13 | Missing patient allergy/renal/weight data during CDS | Engine returns `INCOMPLETE_CLINICAL_CONTEXT` | Displays explicit caveat; never claims "No interactions found" when unscreened |
| EC-14 | Level 1 (Contraindicated) DDI or direct allergy match | Deterministic CDS rule check at cart & checkout | Hard block requiring Registered Pharmacist override + clinical reason |
| EC-15 | Blurred/corrupt/malicious Rx upload or OCR failure | MIME/magic-byte & size checks; prompt-injection isolation | Rejects invalid files; provides side-by-side manual Rx entry fallback |

## 3. Hospital IPD/OPD, Insurance & Offline Sync Edge Cases
| ID | Scenario | Detection / Guardrail | Recovery / Handling |
|---|---|---|---|
| EC-16 | Patient transferred or discharged while ward indent pending | Order checks active admission status at dispense | Blocks ward dispense for discharged patient; prompts discharge Rx flow |
| EC-17 | Bedside eMAR barcode mismatch (wrong patient/drug/dose) | Scan compares wristband + unit-dose barcode vs active order | Hard stop alert (`WRONG_PATIENT` / `WRONG_MEDICATION`) logged to audit |
| EC-18 | Nurse return exceeds dispensed qty or damaged vial | Ledger checks `returned_qty <= dispensed_qty - already_returned` | Rejects excess return; damaged items route to `DAMAGED` quarantine |
| EC-19 | Offline multi-terminal oversell or clock skew | HLC timestamp + immutable delta events; server stock check on sync | Flags `CONFLICT_NEEDS_RECONCILIATION` alert instead of silent overwrite |
| EC-20 | Insurance policy expired or claim rejected | Policy `valid_to < service_date` check; claim status state machine | Prevents invalid submission; supports edit & resubmission with rejection log |

## 4. Residual Risk Register
1. **Unlicensed Clinical Dataset**: Starter clinical rules & salt graph require commercial licensing (e.g., FDB/Medi-Span/CDSCO master) prior to real patient dispensing.
2. **Regulatory & Legal Sign-off**: Indian Schedule H1/X/NDPS digital register formats and DISHA/HIPAA controls require State FDA / Drug Inspector & legal counsel validation before production go-live.
3. **Live Payment/VRS/HIS Credentials**: Without live Razorpay, WhatsApp Business, VRS, or hospital HL7 FHIR endpoints, adapters run in explicitly labeled Sandbox mode.
