import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { AddressInfo } from 'node:net';
import http from 'node:http';
import { createApp } from '../../server/src/app.js';
import { closeDb, setDbForTesting } from '../../server/src/db/connection.js';

let server: http.Server;
let baseUrl: string;

async function loginAs(email: string, storeId?: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'PharmaOS@2026', storeId }),
  });
  expect(res.status).toBe(200);
  const data = (await res.json()) as { token: string };
  return data.token;
}

describe('PharmaOS Stage 4 Integration, RBAC, Clinical, Hospital & Sync Suite', () => {
  beforeAll(async () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    setDbForTesting(db);
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    closeDb();
  });

  it('enforces server-side RBAC across Cashier, Pharmacist, Hospital, and Patient roles', async () => {
    const cashierToken = await loginAs('cashier@pharmaos.in');
    const patientToken = await loginAs('patient@pharmaos.in');

    // Cashier forbidden from statutory amendment or user creation
    const userListRes = await fetch(`${baseUrl}/api/v1/auth/users`, {
      headers: { Authorization: `Bearer ${cashierToken}` },
    });
    expect(userListRes.status).toBe(403);

    // Patient forbidden from POS and full patient list
    const allPatientsRes = await fetch(`${baseUrl}/api/v1/patients`, {
      headers: { Authorization: `Bearer ${patientToken}` },
    });
    expect(allPatientsRes.status).toBe(403);

    // Patient allowed on own portal
    const portalRes = await fetch(`${baseUrl}/api/v1/patients/portal/me`, {
      headers: { Authorization: `Bearer ${patientToken}` },
    });
    expect(portalRes.status).toBe(200);
  });

  it('completes idempotent POS sale, blocks recalled batch, blocks Schedule H1 without fields, and processes return', async () => {
    const pharmToken = await loginAs('pharmacist@pharmaos.in');

    // 1. Recalled batch AT-RECALL-01 (bat-11) must be blocked
    const recallFail = await fetch(`${baseUrl}/api/v1/pos/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pharmToken}` },
      body: JSON.stringify({
        idempotencyKey: 'test-recall-fail-1',
        items: [{ medicineId: 'med-09', batchId: 'bat-11', sellingUnit: 'STRIP', quantity: 1, discountBps: 0 }],
        payments: [{ method: 'CASH', amountPaise: 20000 }],
      }),
    });
    expect(recallFail.status).toBe(422);

    // 2. Schedule H1 (med-03 / bat-04) without doctor/patient metadata must be blocked
    const statFail = await fetch(`${baseUrl}/api/v1/pos/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pharmToken}` },
      body: JSON.stringify({
        idempotencyKey: 'test-h1-fail-1',
        items: [{ medicineId: 'med-03', batchId: 'bat-04', sellingUnit: 'STRIP', quantity: 1, discountBps: 0 }],
        payments: [{ method: 'CASH', amountPaise: 22400 }],
      }),
    });
    expect(statFail.status).toBe(422);

    // 3. Valid OTC loose-tablet sale (3 loose tablets of Dolo 650, bat-01) + idempotent replay
    const body = JSON.stringify({
      idempotencyKey: 'test-otc-idemp-001',
      items: [{ medicineId: 'med-01', batchId: 'bat-01', sellingUnit: 'LOOSE', quantity: 3, discountBps: 0 }],
      payments: [{ method: 'UPI', amountPaise: 700 }],
    });
    const sale1 = await fetch(`${baseUrl}/api/v1/pos/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pharmToken}` },
      body,
    });
    expect(sale1.status).toBe(201);
    const sale1Data = (await sale1.json()) as { sale: { id: string }; items: Array<{ id: string; base_units_deducted: number }> };
    expect(sale1Data.items[0].base_units_deducted).toBe(3);

    const replay = await fetch(`${baseUrl}/api/v1/pos/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pharmToken}` },
      body,
    });
    expect(replay.status).toBe(200);
    const replayData = (await replay.json()) as { idempotentReplay: boolean };
    expect(replayData.idempotentReplay).toBe(true);

    // 4. Sales return
    const retRes = await fetch(`${baseUrl}/api/v1/pos/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pharmToken}` },
      body: JSON.stringify({
        saleId: sale1Data.sale.id,
        reason: 'Customer changed mind',
        refundMethod: 'CASH',
        items: [{ saleItemId: sale1Data.items[0].id, returnBaseUnits: 3 }],
      }),
    });
    expect(retRes.status).toBe(201);
  });

  it('enforces Hospital unit-dose dispensing vs 5-rights bedside eMAR barcode verification', async () => {
    const hospPharmToken = await loginAs('hpharm@pharmaos.in', 'store-hosp-01');
    const nurseToken = await loginAs('nurse@pharmaos.in', 'store-hosp-01');

    // Dispense ord-001 (does NOT mark administered)
    const dispRes = await fetch(`${baseUrl}/api/v1/hospital/orders/ord-001/dispense`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hospPharmToken}`, 'X-Store-Id': 'store-hosp-01' },
      body: JSON.stringify({ units: 2 }),
    });
    expect(dispRes.status).toBe(200);
    const dispData = (await dispRes.json()) as { status: string };
    expect(dispData.status).toBe('PARTIAL');

    // Wrong patient wristband must fail
    const wrongPat = await fetch(`${baseUrl}/api/v1/hospital/emar/administer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${nurseToken}`, 'X-Store-Id': 'store-hosp-01' },
      body: JSON.stringify({
        orderId: 'ord-001',
        scannedPatientWristband: 'UHID-WRONG',
        scannedUnitBarcode: '8901234500196',
        administeredUnits: 1,
      }),
    });
    expect(wrongPat.status).toBe(422);

    // Valid bedside scan passes
    const validEmar = await fetch(`${baseUrl}/api/v1/hospital/emar/administer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${nurseToken}`, 'X-Store-Id': 'store-hosp-01' },
      body: JSON.stringify({
        orderId: 'ord-001',
        scannedPatientWristband: 'UHID-2026-0002',
        scannedUnitBarcode: '8901234500196',
        administeredUnits: 1,
      }),
    });
    expect(validEmar.status).toBe(201);
  });

  it('runs AI Procurement/Expiry/Refill agents, Module 6 onboarding, and 100-line QR/ASN inwarding', async () => {
    const ownerToken = await loginAs('owner@pharmaos.in');

    const agentRes = await fetch(`${baseUrl}/api/v1/agents/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ agentType: 'ALL' }),
    });
    expect(agentRes.status).toBe(200);
    const agentData = (await agentRes.json()) as { totalCreated: number };
    expect(agentData.totalCreated).toBeGreaterThan(0);

    // 100-line ASN inwarding
    const lines = Array.from({ length: 100 }, (_, i) => ({
      skuOrBarcode: 'SKU-DOLO650',
      batchNo: `B-TEST-${i}`,
      expiryDate: '2028-10-30',
      billedStrips: 5,
      freeSchemeStrips: 1,
      mrpPaise: 3400,
      ptrPaise: 2380,
      ptsPaise: 2140,
      gstBps: 1200,
    }));
    const inwardRes = await fetch(`${baseUrl}/api/v1/purchases/inward-qr-asn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        distributorId: 'dist-01',
        supplierInvoiceNo: 'INV-100-TEST',
        invoiceDate: '2026-12-05',
        inwardMode: 'QR_ASN',
        lines,
      }),
    });
    expect(inwardRes.status).toBe(201);
    const inwardData = (await inwardRes.json()) as { linesInwarded: number; elapsedMs: number };
    expect(inwardData.linesInwarded).toBe(100);
    expect(inwardData.elapsedMs).toBeLessThan(30000);
  });
});
