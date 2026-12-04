import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initializeSchema } from '../../server/src/db/schema.js';
import { seedDatabaseIfEmpty } from '../../server/src/db/seed.js';

const tmpDbPath = path.join(os.tmpdir(), `pharmaos-bench-${Date.now()}.db`);
const db = new DatabaseSync(tmpDbPath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
initializeSchema(db);
seedDatabaseIfEmpty(db);

// 1. Seed 250,000 synthetic medicines into catalog + FTS5 index
console.log('[Perf] Seeding 250,000-row medicine catalog for RFP scale benchmark...');
const tSeed0 = performance.now();
db.exec('BEGIN IMMEDIATE');
const insMed = db.prepare(
  `INSERT INTO medicines (id, organization_id, sku_code, brand_name, generic_name, salt_composition, strength, dosage_form, manufacturer, barcode)
   VALUES (?, 'org-arogya-01', ?, ?, ?, ?, '500 mg', 'Tablet', 'SynthPharma', ?)`
);
const insFts = db.prepare(
  `INSERT INTO medicines_fts (medicine_id, organization_id, brand_name, generic_name, salt_composition, strength, manufacturer, barcode)
   VALUES (?, 'org-arogya-01', ?, ?, ?, '500 mg', 'SynthPharma', ?)`
);

const salts = ['Metformin', 'Atorvastatin', 'Paracetamol', 'Amlodipine', 'Telmisartan', 'Pantoprazole', 'Azithromycin', 'Cefixime'];
for (let i = 0; i < 250_000; i++) {
  const id = `bench-med-${i}`;
  const salt = salts[i % salts.length];
  const brand = `${salt.slice(0, 4)}Care-${i}`;
  const barcode = `890800${String(i).padStart(7, '0')}`;
  insMed.run(id, `SKU-B-${i}`, brand, salt, salt, barcode);
  insFts.run(id, brand, salt, salt, barcode);
}
db.exec('COMMIT');
const seedSec = ((performance.now() - tSeed0) / 1000).toFixed(2);
console.log(`[Perf] Inserted 250,000 indexed catalog + FTS5 records in ${seedSec}s.`);

// 2. Measure exact Barcode Lookup (<150ms KPI)
const barcodeSamples = ['8908000001234', '8908000125000', '8908000249999', '8901234500011'];
const barcodeLatencies: number[] = [];
const barcodeStmt = db.prepare(`SELECT * FROM medicines WHERE organization_id = 'org-arogya-01' AND barcode = ? LIMIT 10`);
for (const bc of barcodeSamples) {
  const t0 = performance.now();
  const rows = barcodeStmt.all(bc);
  const dt = performance.now() - t0;
  barcodeLatencies.push(dt);
  assert.ok(rows.length >= 1);
}
const maxBarcodeMs = Math.max(...barcodeLatencies);

// 3. Measure Salt / Brand FTS5 Search (<150ms KPI)
const ftsStmt = db.prepare(
  `SELECT m.id, m.brand_name, m.salt_composition FROM medicines_fts f
   JOIN medicines m ON m.id = f.medicine_id
   WHERE f.organization_id = 'org-arogya-01' AND medicines_fts MATCH ? LIMIT 20`
);
const tFts0 = performance.now();
const ftsRows = ftsStmt.all('"Metf"*');
const ftsMs = performance.now() - tFts0;
assert.equal(ftsRows.length, 20);

// 4. Measure Recall Lockout Latency (<5000ms KPI)
const tRec0 = performance.now();
db.prepare(`UPDATE batches SET status = 'RECALLED', quarantined_base_units = quarantined_base_units + available_base_units, available_base_units = 0 WHERE organization_id = 'org-arogya-01' AND batch_no = 'DL-25A'`).run();
const recallMs = performance.now() - tRec0;

db.close();
try {
  fs.unlinkSync(tmpDbPath);
  fs.unlinkSync(`${tmpDbPath}-wal`);
  fs.unlinkSync(`${tmpDbPath}-shm`);
} catch {
  // ignore cleanup errors
}

console.log(`[Perf] 250k Catalog Barcode Lookup max: ${maxBarcodeMs.toFixed(2)} ms (Target < 150 ms)`);
console.log(`[Perf] 250k Catalog FTS5 Salt Search: ${ftsMs.toFixed(2)} ms (Target < 150 ms)`);
console.log(`[Perf] Batch Recall Quarantine Lockout: ${recallMs.toFixed(2)} ms (Target < 5000 ms)`);

assert.ok(maxBarcodeMs < 150, `Barcode latency ${maxBarcodeMs}ms exceeded 150ms`);
assert.ok(ftsMs < 150, `FTS search latency ${ftsMs}ms exceeded 150ms`);
assert.ok(recallMs < 5000, `Recall lockout ${recallMs}ms exceeded 5000ms`);
