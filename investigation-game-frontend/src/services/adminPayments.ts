import { adminRequest } from './adminApi';
import { boolean, date, id, invalid, list, nullable, object, oneOf, string, type Decoder } from './decode';
import type { Result } from '@/utils/Result';

const amount: Decoder<string> = value => typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? value : invalid();
const state = oneOf('under_review', 'needs_correction', 'approved', 'declined');
const transfer = object({
  number: string, amount, currency: string, transferred_at: date,
  due: amount, returned: amount, remaining: amount, outstanding: boolean,
});
const claim = object({
  id, state, version: id, submitted_number: string, due_at: date, overdue: boolean,
  reason: nullable(string), transfer: nullable(transfer),
});
const observation = object({ receiver_id: string, number: string, amount, currency: string, reference: nullable(string), transferred_at: date });
const history = object({ id, action: string, claim_id: nullable(id), player_message: nullable(string), recorded_at: date, observation: nullable(observation) });
const recoveryAction = oneOf('retry', 'reconcile', 'resend');
const telegram = object({
  state: oneOf('idle', 'pending', 'failed', 'uncertain'),
  last_attempt: nullable(date), version: id, actions: list(recoveryAction),
  failure: nullable(oneOf('configuration', 'rejected', 'interrupted', 'rate_limited', 'response_lost', 'message_missing')),
});
const order = object({
  id: string, title: string, reference: string, provider: string, receiver_id: string, receiver_version: string,
  amount, current_price: nullable(amount), issued_at: date, expires_at: date, owned: boolean,
  claims: list(claim), next_before: nullable(id), history: list(history), next_history_before: nullable(id),
  telegram,
});
const queue = object({
  items: list(object({
    order_id: string, claim_id: nullable(id), reference: string, title: string, amount,
    due_at: nullable(date), overdue: boolean, remaining: nullable(amount), currency: nullable(string),
    telegram,
  })),
  next_cursor: nullable(string),
});
const decisionResult = {
  state, owned: boolean, refund: nullable(amount), currency: nullable(string), quoted_price: amount,
  current_price: nullable(amount), settlement_price: nullable(amount), requires_agreement: boolean, version: id,
  finding: oneOf('correction', 'private_review', 'already_recorded', 'late_repriced', 'extra_transfer', 'payment_accepted', 'payment_declined'),
};
const preview = object({ ...decisionResult, confirmation: string });

export type PaymentOrder = ReturnType<typeof order>;
export type PaymentClaim = ReturnType<typeof claim>;
export type PaymentPreview = ReturnType<typeof preview>;
export type PaymentView = 'pending' | 'refunds' | 'settled' | 'telegram';
export type TelegramDeliveryStatus = ReturnType<typeof telegram>;
export type TelegramRecoveryAction = ReturnType<typeof recoveryAction>;
export interface WalletEntry {
  provider: string;
  receiver_id: string;
  number: string;
  amount: string;
  currency: string;
  transferred_at: string;
  reference: string | null;
  disputed: boolean;
}
export type ReviewEvidence =
  | { action: 'needs_correction'; expected_version: number; message: string }
  | { action: 'approve' | 'decline'; expected_version: number; observed: WalletEntry; message?: string; agreed_usd_cents?: number; agreement_reason?: string };
export interface RefundRecord { amount: string; currency: string; outgoing_number: string; idempotency_key: string; expected_version: number }

export class PaymentError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

async function unwrap<T>(response: Promise<Result<T>>) {
  const result = await response;
  if (!result.isSuccess) throw new PaymentError(result.errorMessage, result.status);
  return result.value;
}

const path = (orderId: string) => '/payments/' + encodeURIComponent(orderId);
const post = (body: object) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const claimPath = (orderId: string, claimId: number) => path(orderId) + '/claims/' + claimId;

export const readPaymentQueue = (view: PaymentView, cursor: string | null, signal: AbortSignal) =>
  unwrap(adminRequest('/payments?' + new URLSearchParams({ view, ...(cursor && { cursor }) }), queue, { signal }));
export const readPayment = (orderId: string, params: URLSearchParams, signal: AbortSignal) =>
  unwrap(adminRequest(path(orderId) + '?' + params, order, { signal }));
export const previewPayment = (orderId: string, claimId: number, evidence: ReviewEvidence) =>
  unwrap(adminRequest(claimPath(orderId, claimId) + '/preview', preview, post(evidence)));
export const decidePayment = (orderId: string, claimId: number, evidence: ReviewEvidence, confirmation: string, requestId: string) =>
  unwrap(adminRequest(claimPath(orderId, claimId) + '/decision', object(decisionResult), post({ ...evidence, confirmation, request_id: requestId })));
export const recordReturn = (orderId: string, claimId: number, record: RefundRecord) =>
  unwrap(adminRequest(claimPath(orderId, claimId) + '/refunds', object({ id, remaining: amount }), post(record)));
export const replyToBuyer = (orderId: string, message: string, requestId: string) =>
  unwrap(adminRequest(path(orderId) + '/messages', object({ saved: boolean }), post({ message, request_id: requestId })));
export const recoverTelegram = (orderId: string, action: TelegramRecoveryAction, version: number, messageId: string) =>
  unwrap(adminRequest(path(orderId) + '/telegram/' + action, object({ saved: boolean }),
    post({ expected_version: version, ...(action !== 'retry' && { confirmed: true }),
      ...(action === 'reconcile' && { message_id: messageId }) })));

