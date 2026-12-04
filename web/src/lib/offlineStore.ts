import { apiRequest } from './api';

const DB_NAME = 'pharmaos_offline_v1';
const DB_VERSION = 1;

export interface CachedCatalogItem {
  id: string;
  brand_name: string;
  generic_name: string;
  salt_composition: string;
  strength: string;
  dosage_form: string;
  manufacturer: string;
  barcode: string | null;
  strips_per_box: number;
  units_per_strip: number;
  base_unit_name: string;
  allow_loose_sale: boolean;
  hsn_code: string;
  gst_bps: number;
  schedule_class: string;
  is_jan_aushadhi: boolean;
  nppa_ceiling_paise: number | null;
  totalAvailableUnits: number;
  fefoBatch: {
    id: string;
    batch_no: string;
    expiry_date: string;
    mrp_paise: number;
    available_base_units: number;
    status: string;
  } | null;
  batches: Array<{
    id: string;
    batch_no: string;
    expiry_date: string;
    mrp_paise: number;
    available_base_units: number;
    status: string;
  }>;
  substituteCount: number;
}

export interface OfflineSyncEvent {
  id: string;
  terminalId: string;
  hlcTimestamp: string;
  seq: number;
  eventType: 'SALE_CREATED';
  entityId: string;
  payload: Record<string, unknown>;
  createdAt: string;
  synced: boolean;
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('catalog')) {
        db.createObjectStore('catalog', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('sync_queue')) {
        db.createObjectStore('sync_queue', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function cacheCatalogItems(items: CachedCatalogItem[]): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openOfflineDb();
  const tx = db.transaction('catalog', 'readwrite');
  const store = tx.objectStore('catalog');
  for (const item of items) {
    store.put(item);
  }
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function searchOfflineCatalog(query: string, barcode?: string): Promise<CachedCatalogItem[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openOfflineDb();
  const tx = db.transaction('catalog', 'readonly');
  const req = tx.objectStore('catalog').getAll();
  const all = await new Promise<CachedCatalogItem[]>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as CachedCatalogItem[]);
    req.onerror = () => reject(req.error);
  });

  if (barcode) {
    return all.filter((i) => i.barcode === barcode);
  }
  const q = query.trim().toLowerCase();
  if (!q) return all.slice(0, 25);
  return all
    .filter(
      (i) =>
        i.brand_name.toLowerCase().includes(q) ||
        i.salt_composition.toLowerCase().includes(q) ||
        i.generic_name.toLowerCase().includes(q) ||
        (i.barcode ?? '').includes(q)
    )
    .slice(0, 25);
}

function nextSeq(): number {
  const cur = Number(localStorage.getItem('pharmaos_offline_seq') ?? '0') + 1;
  localStorage.setItem('pharmaos_offline_seq', String(cur));
  return cur;
}

export async function queueOfflineSale(salePayload: {
  idempotencyKey: string;
  items: Array<{ medicineId: string; batchId: string; brandName: string; sellingUnit: string; quantity: number; baseUnits: number; lineTotalPaise: number }>;
  totalPaise: number;
  payments: Array<{ method: string; amountPaise: number }>;
}): Promise<OfflineSyncEvent> {
  const terminalId = localStorage.getItem('pharmaos_terminal_id') ?? 'POS-TERM-01';
  localStorage.setItem('pharmaos_terminal_id', terminalId);

  const event: OfflineSyncEvent = {
    id: salePayload.idempotencyKey,
    terminalId,
    hlcTimestamp: `${new Date().toISOString()}:0:${terminalId}`,
    seq: nextSeq(),
    eventType: 'SALE_CREATED',
    entityId: salePayload.idempotencyKey,
    payload: salePayload,
    createdAt: new Date().toISOString(),
    synced: false,
  };

  if (typeof indexedDB !== 'undefined') {
    const db = await openOfflineDb();
    const tx = db.transaction('sync_queue', 'readwrite');
    tx.objectStore('sync_queue').put(event);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  return event;
}

export async function listPendingOfflineEvents(): Promise<OfflineSyncEvent[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openOfflineDb();
  const tx = db.transaction('sync_queue', 'readonly');
  const req = tx.objectStore('sync_queue').getAll();
  const all = await new Promise<OfflineSyncEvent[]>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as OfflineSyncEvent[]);
    req.onerror = () => reject(req.error);
  });
  return all.filter((e) => !e.synced).sort((a, b) => a.seq - b.seq);
}

export async function flushOfflineQueue(): Promise<{ pushed: number; conflicts: number }> {
  const pending = await listPendingOfflineEvents();
  if (pending.length === 0) return { pushed: 0, conflicts: 0 };

  const res = await apiRequest<{
    processed: number;
    conflicts: number;
    results: Array<{ seq: number; status: string }>;
  }>('/sync/push', {
    method: 'POST',
    body: JSON.stringify({
      events: pending.map((e) => ({
        id: e.id,
        terminalId: e.terminalId,
        hlcTimestamp: e.hlcTimestamp,
        seq: e.seq,
        eventType: e.eventType,
        entityId: e.entityId,
        payload: e.payload,
      })),
    }),
  });

  if (typeof indexedDB !== 'undefined') {
    const db = await openOfflineDb();
    const tx = db.transaction('sync_queue', 'readwrite');
    const store = tx.objectStore('sync_queue');
    for (const ev of pending) {
      store.put({ ...ev, synced: true });
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  return { pushed: res.processed, conflicts: res.conflicts };
}
