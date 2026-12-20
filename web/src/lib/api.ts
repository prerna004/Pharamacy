const TOKEN_KEY = 'pharmaos_token';
const STORE_KEY = 'pharmaos_store_id';
const API_BASE_KEY = 'pharmaos_api_base';

export function getApiBaseUrl(): string {
  const stored = localStorage.getItem(API_BASE_KEY);
  if (stored !== null && stored.trim()) {
    return stored.trim().replace(/\/+$/, '');
  }
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL;
  return envUrl ? envUrl.trim().replace(/\/+$/, '') : '';
}

export function setApiBaseUrl(url: string | null): void {
  if (url && url.trim()) {
    localStorage.setItem(API_BASE_KEY, url.trim().replace(/\/+$/, ''));
  } else {
    localStorage.removeItem(API_BASE_KEY);
  }
}

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getActiveStoreId(): string | null {
  return localStorage.getItem(STORE_KEY);
}

export function setActiveStoreId(storeId: string | null): void {
  if (storeId) localStorage.setItem(STORE_KEY, storeId);
  else localStorage.removeItem(STORE_KEY);
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown
  ) {
    super(message);
  }
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  const storeId = getActiveStoreId();
  const headers = new Headers(options.headers);

  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (storeId) {
    headers.set('X-Store-Id', storeId);
  }

  const base = getApiBaseUrl();
  const res = await fetch(`${base}/api/v1${path}`, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const errObj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
    throw new ApiError(
      res.status,
      String(errObj.error ?? 'API_ERROR'),
      String(errObj.message ?? `Request failed with status ${res.status}`),
      errObj
    );
  }

  return data as T;
}
