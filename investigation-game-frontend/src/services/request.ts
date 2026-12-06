// Single source of truth for fetch + auth + error handling
import { type Result, type ValidationErrors, success, failure } from '@/utils/Result';
import { ENV } from '@/config/env';
import { clearAdminGrant, getAdminGrant } from './adminGrant';
import { dictionary, InvalidPayload, isRecord, list, string } from './decode';

const API_BASE_URL = ENV.API_URL;

function retryMetadata(response: Response, body: unknown) {
  if (response.status !== 429) return undefined;
  const header = response.headers.get('Retry-After');
  const bodySeconds = typeof body === 'number' && Number.isFinite(body) && body > 0 ? body : undefined;
  const headerSeconds = header ? Number(header) : NaN;
  const seconds = bodySeconds ?? (Number.isFinite(headerSeconds) ? headerSeconds : header ? (Date.parse(header) - Date.now()) / 1000 : NaN);
  return { status: 429, ...(Number.isFinite(seconds) && seconds > 0 ? { retryAfterSeconds: Math.ceil(seconds) } : {}) };
}

const AUTH_TOKEN_KEY = 'auth_token';
const SESSION_CHANGED_EVENT = 'auth:session-changed';

export const getToken = () => localStorage.getItem(AUTH_TOKEN_KEY);

export function setToken(token: string) {
  if (token === getToken()) return;
  localStorage.setItem(AUTH_TOKEN_KEY, token);
  window.dispatchEvent(new Event(SESSION_CHANGED_EVENT));
}

export function subscribeSession(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === AUTH_TOKEN_KEY || event.key === null) listener();
  };
  window.addEventListener(SESSION_CHANGED_EVENT, listener);
  window.addEventListener('auth:unauthorized', listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SESSION_CHANGED_EVENT, listener);
    window.removeEventListener('auth:unauthorized', listener);
    window.removeEventListener('storage', onStorage);
  };
}

export interface ForbiddenDetail { endpoint: string; method: string; message: string }
export const FORBIDDEN_EVENT = 'api:forbidden';
export interface RequestPolicy { public?: boolean }

async function readError(response: Response) {
  const body: unknown = await response.json().catch(() => undefined);
  const data = isRecord(body) ? body : {};
  let errors: ValidationErrors | undefined;
  if (data.errors !== undefined) {
    try {
      errors = dictionary(list(string))(data.errors);
    } catch (error) {
      if (!(error instanceof InvalidPayload)) throw error;
    }
  }
  return {
    message: typeof data.message === 'string' && data.message ? data.message : undefined,
    errors,
    retryAfter: data.retry_after,
    purchaseRequired: response.status === 403 && data.error === 'PURCHASE_REQUIRED'
      && typeof data.case_id === 'number' && Number.isSafeInteger(data.case_id) && data.case_id > 0
      ? { code: 'PURCHASE_REQUIRED' as const, caseId: data.case_id } : undefined,
  };
}

const invalidResponse = () => failure(new InvalidPayload().message, undefined, { kind: 'invalid-response' });

function transportFailure(error: unknown, signal?: AbortSignal | null) {
  const cancelled = signal?.aborted && !(signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError');
  return failure(error instanceof Error ? error.message : 'Network error', undefined, cancelled ? { kind: 'cancelled' } : undefined);
}

export const handleUnauthorized = (token = getToken()) => {
  if (!token || token !== getToken()) return;
  localStorage.removeItem(AUTH_TOKEN_KEY);
  clearAdminGrant();
  window.dispatchEvent(new CustomEvent('auth:unauthorized'));
};

export async function request<T>(endpoint: string, decode: (value: unknown, source: string) => T | Promise<T>, options: RequestInit = {}, policy: RequestPolicy = {}): Promise<Result<T>> {
  const token = getToken();
  const admin = endpoint.startsWith('/admin/') && endpoint !== '/admin/session';
  const grant = admin ? getAdminGrant(token)?.credential : undefined;
  if (!policy.public && !token) return failure('Authentication required.', undefined, { status: 401 });
  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      headers: {
        'Accept': 'application/json',
        ...(!policy.public && token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
        ...(grant ? { 'X-Admin-Grant': grant } : {}),
      },
    });
    if (options.signal?.aborted) return transportFailure(options.signal.reason, options.signal);
    if (!response.ok) {
      if (admin && response.status === 428 && token === getToken()) clearAdminGrant(grant);
      if (!policy.public && response.status === 401) handleUnauthorized(token);
      const data = await readError(response);
      if (options.signal?.aborted) return transportFailure(options.signal.reason, options.signal);
      if (!policy.public && token === getToken() && response.status === 403 && !data.purchaseRequired) window.dispatchEvent(new CustomEvent<ForbiddenDetail>(FORBIDDEN_EVENT, { detail: { endpoint, method: options.method ?? 'GET', message: data.message || 'Access denied.' } }));
      return failure(data.message || `Operation failed (${response.status}).`, data.errors, {
        status: response.status, ...retryMetadata(response, data.retryAfter),
        ...(data.purchaseRequired && { purchaseRequired: data.purchaseRequired }),
      });
    }
    const text = await response.text();
    if (options.signal?.aborted) return transportFailure(options.signal.reason, options.signal);
    if (token !== getToken()) return failure('Session changed.', undefined, { status: 401 });
    try {
      const data: unknown = text ? JSON.parse(text) : undefined;
      const decoded = await decode(data, text);
      if (options.signal?.aborted) return transportFailure(options.signal.reason, options.signal);
      if (token !== getToken()) return failure('Session changed.', undefined, { status: 401 });
      return success(decoded);
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof InvalidPayload) return invalidResponse();
      throw error;
    }
  } catch (error) {
    return transportFailure(error, options.signal);
  }
}

export async function requestBlob(endpoint: string, options: RequestInit = {}, contentType?: (type: string) => boolean): Promise<Result<Blob>> {
  const token = getToken();
  const admin = endpoint.startsWith('/admin/');
  const grant = admin ? getAdminGrant(token)?.credential : undefined;
  if (!token) return failure('Authentication required.', undefined, { status: 401 });
  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      headers: {
        'Authorization': `Bearer ${token}`,
        ...options.headers,
        ...(grant ? { 'X-Admin-Grant': grant } : {}),
      },
    });
    if (options.signal?.aborted) return transportFailure(options.signal.reason, options.signal);
    if (!response.ok) {
      if (admin && response.status === 428 && token === getToken()) clearAdminGrant(grant);
      if (response.status === 401) handleUnauthorized(token);
      const data = await readError(response);
      if (options.signal?.aborted) return transportFailure(options.signal.reason, options.signal);
      if (token === getToken() && response.status === 403) window.dispatchEvent(new CustomEvent<ForbiddenDetail>(FORBIDDEN_EVENT, { detail: { endpoint, method: options.method ?? 'GET', message: data.message || 'Access denied.' } }));
      return failure(data.message || `Operation failed (${response.status}).`, data.errors, { status: response.status, ...retryMetadata(response, data.retryAfter) });
    }
    const blob = await response.blob();
    if (options.signal?.aborted) return transportFailure(options.signal.reason, options.signal);
    if (token !== getToken()) return failure('Session changed.', undefined, { status: 401 });
    if (contentType && (!blob.size || !contentType(blob.type.split(';', 1)[0]))) return invalidResponse();
    return success(blob);
  } catch (error) {
    return transportFailure(error, options.signal);
  }
}
