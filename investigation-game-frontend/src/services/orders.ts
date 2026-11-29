import { request } from './request';
import { boolean, id, integer, list, nullable, object, string } from './decode';
import type { Result } from '@/utils/Result';

export async function unwrap<T>(result: Promise<Result<T>>) {
  const response = await result;
  if (!response.isSuccess) throw new Error(response.errorMessage);
  return response.value;
}

const post = (body: object) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
export const openOrder = (caseId: number, replace?: string) => unwrap(request('/orders', object({ order_id: string, owned: boolean }),
  post({ case_id: caseId, replace_order_id: replace })));
const claim = object({ id, submitted_number: string, version: integer, state: string, due_at: string, reason: nullable(string) });
const historyEntry = object({ action: string, player_message: nullable(string), recorded_at: string });
const historyPage = { history: list(historyEntry), next_before: nullable(id) };
export const olderHistory = (order: string, before: number, signal: AbortSignal) =>
  unwrap(request('/orders/' + encodeURIComponent(order) + '/history?before=' + before, object(historyPage), { signal }));
const detail = object({ id: string, case_id: id, amount: string, currency: string, reference: string, state: string,
  expires_at: string, owned: boolean, can_pay: boolean, can_replace: boolean, claims: list(claim),
  refunds: list(object({ claim_id: id, remaining: string, returned: string, currency: string })),
  ...historyPage });
export const fetchOrder = (order: string, signal: AbortSignal) => unwrap(request('/orders/' + encodeURIComponent(order), detail, { signal }));
export const fetchOrders = (cursor: string | null, signal: AbortSignal) => unwrap(request('/orders' + (cursor ? '?' + new URLSearchParams({ cursor }) : ''),
  object({ orders: list(object({ id: string, reference: string, quoted_usd_cents: integer })), next_cursor: nullable(string) }), { signal }));
export const saveOrder = (order: string, path: string, body: object) => unwrap(request('/orders/' + encodeURIComponent(order) + '/' + path, object({ saved: boolean }), post(body)));
