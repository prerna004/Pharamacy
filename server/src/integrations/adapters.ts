import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { signHmac } from '../security/crypto.js';
import { CircuitBreaker } from './circuitBreaker.js';

const breakers = {
  module6: new CircuitBreaker('module6-datalake'),
  module5: new CircuitBreaker('module5-control-tower'),
  vrs: new CircuitBreaker('stage2-vrs-epcis'),
  stage3: new CircuitBreaker('stage3-stockist-erp'),
  whatsapp: new CircuitBreaker('whatsapp-business-cloud'),
  payments: new CircuitBreaker('upi-razorpay'),
};

function logIntegrationEvent(
  db: DatabaseSync,
  params: {
    organizationId: string;
    storeId?: string;
    adapterName: string;
    direction: 'OUTBOUND' | 'INBOUND';
    idempotencyKey?: string;
    status: 'SUCCESS' | 'SANDBOX_SIMULATED' | 'FAILED' | 'RETRYING';
    httpStatus?: number;
    payloadSummary: string;
    errorMessage?: string;
  }
): void {
  db.prepare(
    `INSERT INTO integration_events
      (id, organization_id, store_id, adapter_name, direction, idempotency_key, status, http_status, payload_summary, error_message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.organizationId,
    params.storeId ?? null,
    params.adapterName,
    params.direction,
    params.idempotencyKey ?? null,
    params.status,
    params.httpStatus ?? null,
    params.payloadSummary,
    params.errorMessage ?? null
  );
}

export function getAdaptersHealth() {
  return [
    {
      ...breakers.module6.getStatus(),
      name: 'Module 6 National Entity Data Lake',
      mode: config.module6DataLakeUrl ? 'LIVE' : 'SANDBOX_ADAPTER',
    },
    {
      ...breakers.module5.getStatus(),
      name: 'Module 5 Metro-Line Control Tower',
      mode: config.module5ControlTowerUrl ? 'LIVE' : 'SANDBOX_ADAPTER',
    },
    {
      ...breakers.vrs.getStatus(),
      name: 'Stage 2 EPCIS / VRS Verification',
      mode: config.vrsEndpointUrl ? 'LIVE' : 'SANDBOX_ADAPTER',
    },
    {
      ...breakers.stage3.getStatus(),
      name: 'Stage 3 Stockist / Pharmarack / Retailio',
      mode: 'SANDBOX_ADAPTER',
    },
    {
      ...breakers.whatsapp.getStatus(),
      name: 'WhatsApp Business Cloud API',
      mode: config.whatsappCloudToken ? 'LIVE' : 'SANDBOX_ADAPTER',
    },
    {
      ...breakers.payments.getStatus(),
      name: 'Razorpay / Dynamic UPI QR',
      mode: config.razorpayKeyId ? 'LIVE' : 'SANDBOX_ADAPTER',
    },
  ];
}

export interface Module6Profile {
  entityId: string;
  legalName: string;
  storeName: string;
  gstin: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  drugLicense20: string;
  drugLicense21: string;
  drugLicense20b: string;
  drugLicense21b: string;
  drugLicense20c: string;
  licenseValidUntil: string;
  mappedDistributors: Array<{ name: string; gstin: string; drugLicenseNo: string; city: string; defaultScheme: string }>;
  sourceMode: 'LIVE' | 'SANDBOX_ADAPTER';
}

export async function fetchModule6OnboardingProfile(
  db: DatabaseSync,
  organizationId: string,
  gstinOrEntityId: string
): Promise<Module6Profile> {
  const idempKey = `m6-${gstinOrEntityId}`;
  if (config.module6DataLakeUrl) {
    try {
      const data = await breakers.module6.execute(async () => {
        const res = await fetch(`${config.module6DataLakeUrl}/entities/${encodeURIComponent(gstinOrEntityId)}`, {
          signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) throw new Error(`Module 6 HTTP ${res.status}`);
        return (await res.json()) as Module6Profile;
      });
      logIntegrationEvent(db, {
        organizationId,
        adapterName: 'MODULE6_DATALAKE',
        direction: 'INBOUND',
        idempotencyKey: idempKey,
        status: 'SUCCESS',
        httpStatus: 200,
        payloadSummary: `Fetched verified entity ${gstinOrEntityId}`,
      });
      return { ...data, sourceMode: 'LIVE' };
    } catch (err) {
      logIntegrationEvent(db, {
        organizationId,
        adapterName: 'MODULE6_DATALAKE',
        direction: 'INBOUND',
        idempotencyKey: idempKey,
        status: 'FAILED',
        payloadSummary: `Failed live fetch for ${gstinOrEntityId}`,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  // Clearly labeled Sandbox Adapter response for Module 6 60-sec onboarding demo
  const cleanGstin = gstinOrEntityId.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15) || '27AABCS1429B1ZS';
  const profile: Module6Profile = {
    entityId: `M6-ENT-${cleanGstin.slice(-6)}`,
    legalName: 'Arogya Seva Chemists & Druggists Pvt Ltd',
    storeName: `Arogya Seva Pharmacy (${cleanGstin.slice(0, 2) === '29' ? 'Bengaluru' : 'Pune'})`,
    gstin: cleanGstin,
    address: 'Plot 42, Medical Square, FC Road',
    city: cleanGstin.slice(0, 2) === '29' ? 'Bengaluru' : 'Pune',
    state: cleanGstin.slice(0, 2) === '29' ? 'Karnataka' : 'Maharashtra',
    pincode: cleanGstin.slice(0, 2) === '29' ? '560001' : '411004',
    phone: '+91-9820011223',
    drugLicense20: 'MH-PZ4-20-448910',
    drugLicense21: 'MH-PZ4-21-448911',
    drugLicense20b: 'MH-PZ4-20B-448912',
    drugLicense21b: 'MH-PZ4-21B-448913',
    drugLicense20c: 'MH-PZ4-20C-448914',
    licenseValidUntil: '2029-12-31',
    mappedDistributors: [
      { name: 'Sahyadri Pharma Distributors', gstin: '27AADCS9981K1Z5', drugLicenseNo: 'MH-DIST-20B-8812', city: 'Pune', defaultScheme: '10+1' },
      { name: 'MedLink Wholesale Stockists', gstin: '27AAACM5112R1Z2', drugLicenseNo: 'MH-DIST-21B-8819', city: 'Mumbai', defaultScheme: '10+2' },
    ],
    sourceMode: 'SANDBOX_ADAPTER',
  };

  logIntegrationEvent(db, {
    organizationId,
    adapterName: 'MODULE6_DATALAKE',
    direction: 'INBOUND',
    idempotencyKey: idempKey,
    status: 'SANDBOX_SIMULATED',
    httpStatus: 200,
    payloadSummary: `Sandbox 60s onboarding profile loaded for ${cleanGstin}`,
  });

  return profile;
}

/**
 * Emits strictly privacy-scrubbed dispensing velocity telemetry to Module 5 Metro-Line Control Tower.
 * Zero patient PII (no names, phones, addresses, or patient IDs) is ever transmitted.
 */
export async function emitModule5Telemetry(
  db: DatabaseSync,
  organizationId: string,
  storeId: string,
  event: {
    eventType: 'DISPENSE_VELOCITY' | 'RECALL_ACK' | 'EPIDEMIC_SIGNAL';
    city: string;
    items: Array<{ saltComposition: string; therapeuticClass?: string; baseUnits: number }>;
    batchNo?: string;
  }
): Promise<{ delivered: boolean; mode: 'LIVE' | 'SANDBOX_ADAPTER'; payloadHash: string }> {
  const scrubbedPayload = {
    schema: 'module5.telemetry.v1',
    storeId,
    city: event.city,
    eventType: event.eventType,
    batchNo: event.batchNo ?? null,
    timestamp: new Date().toISOString(),
    molecules: event.items.map((i) => ({
      salt: i.saltComposition,
      units: i.baseUnits,
    })),
  };
  const body = JSON.stringify(scrubbedPayload);
  const signature = signHmac(body);
  const payloadHash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 16);

  if (config.module5ControlTowerUrl) {
    try {
      await breakers.module5.execute(async () => {
        const res = await fetch(`${config.module5ControlTowerUrl}/telemetry`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-PharmaOS-Signature': signature,
          },
          body,
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) throw new Error(`Module 5 HTTP ${res.status}`);
      });
      logIntegrationEvent(db, {
        organizationId,
        storeId,
        adapterName: 'MODULE5_CONTROL_TOWER',
        direction: 'OUTBOUND',
        status: 'SUCCESS',
        httpStatus: 202,
        payloadSummary: `Privacy-scrubbed ${event.eventType} (${event.items.length} molecules, hash=${payloadHash})`,
      });
      return { delivered: true, mode: 'LIVE', payloadHash };
    } catch (err) {
      logIntegrationEvent(db, {
        organizationId,
        storeId,
        adapterName: 'MODULE5_CONTROL_TOWER',
        direction: 'OUTBOUND',
        status: 'FAILED',
        payloadSummary: `Telemetry failed for ${event.eventType}`,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return { delivered: false, mode: 'LIVE', payloadHash };
    }
  }

  logIntegrationEvent(db, {
    organizationId,
    storeId,
    adapterName: 'MODULE5_CONTROL_TOWER',
    direction: 'OUTBOUND',
    status: 'SANDBOX_SIMULATED',
    httpStatus: 202,
    payloadSummary: `Sandbox telemetry ${event.eventType} (${event.items.length} molecules, PII-free hash=${payloadHash})`,
  });
  return { delivered: true, mode: 'SANDBOX_ADAPTER', payloadHash };
}

/**
 * Verifies a 2D DataMatrix Schedule H2 pack against local recall DB and upstream Stage 2 VRS.
 * Explicitly returns `UNVERIFIED` when upstream VRS is unavailable — never fakes `VERIFIED`.
 */
export async function verifyScheduleH2Vrs(
  db: DatabaseSync,
  organizationId: string,
  storeId: string,
  params: { gtin: string; batchNo: string; serialNo?: string | null }
): Promise<{
  vrsStatus: 'VERIFIED' | 'UNVERIFIED' | 'RECALLED';
  reason: string;
  mode: 'LIVE' | 'SANDBOX_ADAPTER' | 'LOCAL_RECALL_CHECK';
}> {
  const batchRow = db
    .prepare(
      `SELECT id, status, recall_reason, vrs_status FROM batches
       WHERE store_id = ? AND batch_no = ? LIMIT 1`
    )
    .get(storeId, params.batchNo) as
    | { id: string; status: string; recall_reason: string | null; vrs_status: string }
    | undefined;

  if (batchRow && (batchRow.status === 'RECALLED' || batchRow.status === 'QUARANTINED')) {
    return {
      vrsStatus: 'RECALLED',
      reason: batchRow.recall_reason ?? `Batch ${params.batchNo} is flagged ${batchRow.status} on Control Tower.`,
      mode: 'LOCAL_RECALL_CHECK',
    };
  }

  if (config.vrsEndpointUrl) {
    try {
      const resp = await breakers.vrs.execute(async () => {
        const res = await fetch(`${config.vrsEndpointUrl}/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) throw new Error(`VRS HTTP ${res.status}`);
        return (await res.json()) as { verified: boolean; recalled?: boolean; reason?: string };
      });
      if (resp.recalled) {
        return { vrsStatus: 'RECALLED', reason: resp.reason ?? 'Recalled via EPCIS VRS', mode: 'LIVE' };
      }
      if (resp.verified) {
        return { vrsStatus: 'VERIFIED', reason: 'Verified against Stage 2 EPCIS serialization ledger.', mode: 'LIVE' };
      }
      return { vrsStatus: 'UNVERIFIED', reason: resp.reason ?? 'Serial not matched on VRS.', mode: 'LIVE' };
    } catch {
      logIntegrationEvent(db, {
        organizationId,
        storeId,
        adapterName: 'STAGE2_VRS',
        direction: 'OUTBOUND',
        status: 'FAILED',
        payloadSummary: `VRS unreachable for batch ${params.batchNo}`,
      });
      return {
        vrsStatus: 'UNVERIFIED',
        reason: 'Upstream Stage 2 VRS service is unreachable. Marked UNVERIFIED (not falsely verified).',
        mode: 'LOCAL_RECALL_CHECK',
      };
    }
  }

  // Without live VRS credentials, only local serialization/recall registry can be checked;
  // never report live manufacturer verification unless explicitly present in local verified seed.
  if (batchRow?.vrs_status === 'VERIFIED') {
    return {
      vrsStatus: 'VERIFIED',
      reason: 'Matched pre-synced Stage 2 manufacturer serialization manifest in local store cache.',
      mode: 'SANDBOX_ADAPTER',
    };
  }

  return {
    vrsStatus: 'UNVERIFIED',
    reason: 'Live EPCIS VRS gateway not connected (Sandbox mode). Local recall check passed; external authenticity remains UNVERIFIED.',
    mode: 'SANDBOX_ADAPTER',
  };
}

export function buildUpiQrPayload(params: {
  payeeVpa?: string;
  payeeName: string;
  amountPaise: number;
  invoiceNo: string;
}): string {
  const vpa = params.payeeVpa ?? 'pharmaos.merchant@icici';
  const amountInr = (params.amountPaise / 100).toFixed(2);
  return `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(params.payeeName)}&tr=${encodeURIComponent(params.invoiceNo)}&am=${amountInr}&cu=INR`;
}

export async function dispatchWhatsAppRefill(
  db: DatabaseSync,
  organizationId: string,
  storeId: string,
  params: { phone: string; message: string; idempotencyKey: string }
): Promise<{ status: 'SENT' | 'SANDBOX_QUEUED' | 'FAILED'; mode: 'LIVE' | 'SANDBOX_ADAPTER' }> {
  if (config.whatsappCloudToken && config.whatsappPhoneNumberId) {
    try {
      await breakers.whatsapp.execute(async () => {
        const res = await fetch(
          `https://graph.facebook.com/v20.0/${config.whatsappPhoneNumberId}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.whatsappCloudToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: params.phone.replace(/[^\d]/g, ''),
              type: 'text',
              text: { body: params.message },
            }),
            signal: AbortSignal.timeout(4000),
          }
        );
        if (!res.ok) throw new Error(`WhatsApp HTTP ${res.status}`);
      });
      logIntegrationEvent(db, {
        organizationId,
        storeId,
        adapterName: 'WHATSAPP_CLOUD',
        direction: 'OUTBOUND',
        idempotencyKey: params.idempotencyKey,
        status: 'SUCCESS',
        httpStatus: 200,
        payloadSummary: 'Dispatched consented chronic refill reminder via WhatsApp Cloud API',
      });
      return { status: 'SENT', mode: 'LIVE' };
    } catch (err) {
      logIntegrationEvent(db, {
        organizationId,
        storeId,
        adapterName: 'WHATSAPP_CLOUD',
        direction: 'OUTBOUND',
        idempotencyKey: params.idempotencyKey,
        status: 'FAILED',
        payloadSummary: 'WhatsApp dispatch failed',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      return { status: 'FAILED', mode: 'LIVE' };
    }
  }

  logIntegrationEvent(db, {
    organizationId,
    storeId,
    adapterName: 'WHATSAPP_CLOUD',
    direction: 'OUTBOUND',
    idempotencyKey: params.idempotencyKey,
    status: 'SANDBOX_SIMULATED',
    httpStatus: 202,
    payloadSummary: `Sandbox WhatsApp reminder queued (${params.message.slice(0, 60)}...)`,
  });
  return { status: 'SANDBOX_QUEUED', mode: 'SANDBOX_ADAPTER' };
}
