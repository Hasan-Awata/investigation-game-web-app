<?php

namespace App\Services\Payments;

use App\Models\User;
use Brick\Math\BigDecimal;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use stdClass;

final readonly class PaymentReview
{
    public function __construct(private SettlementCalculation $calculation, private ShamCashTransferMatcher $matcher) {}

    public function preview(string $orderId, int $claimId, array $input): array
    {
        $order = DB::table('purchase_orders')->where('id', $orderId)->firstOrFail();
        $claim = DB::table('transfer_claims')->where('order_id', $orderId)->where('id', $claimId)->firstOrFail();
        [$result] = $this->review($order, $claim, $input);

        return $result;
    }

    private function review(stdClass $order, stdClass $claim, array $input): array
    {
        abort_if((int) $claim->version !== (int) $input['expected_version'] || $claim->state !== 'under_review', 409);
        $owned = DB::table('case_ownerships')->where(['buyer_id' => $order->buyer_id, 'case_id' => $order->case_id])->exists();
        $price = DB::table('cases')->where('id', $order->case_id)->value('price_usd_cents');
        $prior = null;
        if (isset($input['observed'])) {
            $number = $this->matcher->normalize($input['observed']['number']);
            if ($number !== null && $number === $this->matcher->normalize($claim->submitted_number)
                && $input['observed']['provider'] === $order->provider && $input['observed']['receiver_id'] === $order->receiver_id) {
                $prior = DB::table('verified_transfers as t')->join('transfer_claims as c', 'c.id', '=', 't.claim_id')
                    ->join('purchase_orders as o', 'o.id', '=', 'c.order_id')
                    ->where(['t.provider' => $order->provider, 't.receiver_id' => $order->receiver_id, 't.verified_number' => $number])
                    ->first(['o.buyer_id', 'o.case_id', 'c.state']);
            }
        }

        [$result, $transfer] = $this->calculation->calculate($order, $claim, $price === null ? null : (int) $price, $owned, $input, $prior);
        $result['version'] = (int) $claim->version;
        $result['confirmation'] = hash('sha256', json_encode([$order->id, $claim->id, $input, $result], JSON_THROW_ON_ERROR));

        return [$result, $transfer, $owned];
    }

    public function decide(User $operator, string $orderId, int $claimId, array $input, string $key, string $confirmation): array
    {
        $buyer = $this->buyerId($orderId);
        $command = function () use ($operator, $orderId, $claimId, $input, $key, $confirmation, $buyer) {
            return DB::transaction(function () use ($operator, $orderId, $claimId, $input, $key, $confirmation, $buyer) {
                $order = $this->lockOrder($orderId, $buyer);
                $claim = DB::table('transfer_claims')->where('order_id', $orderId)->where('id', $claimId)->lockForUpdate()->firstOrFail();
                $fingerprint = hash('sha256', json_encode([$claimId, $input, $confirmation], JSON_THROW_ON_ERROR));
                $prior = DB::table('purchase_history')->where(['order_id' => $orderId, 'request_id' => $key])->first();
                if ($prior) {
                    $details = json_decode($prior->internal_details ?? '{}', true, flags: JSON_THROW_ON_ERROR);
                    abort_unless(($details['fingerprint'] ?? null) === $fingerprint, 409);

                    return $details['outcome'];
                }

                [$result, $transfer, $owned] = $this->review($order, $claim, $input);
                abort_unless(hash_equals($result['confirmation'], $confirmation), 409);
                if ($result['requires_agreement']) {
                    throw ValidationException::withMessages(['agreed_usd_cents' => 'Supply the agreed price and reason.']);
                }

                $now = now('UTC');
                if ($transfer) {
                    DB::table('verified_transfers')->insert($transfer + ['claim_id' => $claimId]);
                }
                if (! $owned && $result['owned']) {
                    DB::table('case_ownerships')->insert(['buyer_id' => $order->buyer_id, 'case_id' => $order->case_id,
                        'order_id' => $orderId, 'granted_at' => $now]);
                }
                $version = $claim->version + 1;
                $message = $input['message'] ?? match ($result['finding']) {
                    'private_review' => 'We are still reviewing this transfer.',
                    'correction' => 'Check the transaction number shown in your wallet.',
                    default => null,
                };
                DB::table('transfer_claims')->where('id', $claimId)->update(['state' => $result['state'], 'version' => $version,
                    'reason' => $message, 'reviewer_id' => $operator->id, 'decided_at' => $now]);
                unset($result['confirmation']);
                $result['version'] = $version;
                $this->history($operator, $orderId, 'decision_'.$result['state'], $message, $key, $claimId, $version,
                    ['fingerprint' => $fingerprint, 'outcome' => $result, 'observed' => $input['observed'] ?? null]);
                PaymentNotifications::advance($orderId);

                return $result;
            }, 3);
        };

        try {
            return $command();
        } catch (UniqueConstraintViolationException) {
            // Re-read the winner in a new transaction and reject a changed preview.
            return $command();
        }
    }

    public function reply(User $operator, string $orderId, string $message, string $key): void
    {
        $buyer = $this->buyerId($orderId);
        DB::transaction(function () use ($operator, $orderId, $message, $key, $buyer) {
            $this->lockOrder($orderId, $buyer);
            $prior = DB::table('purchase_history')->where(['order_id' => $orderId, 'request_id' => $key])->first();
            if ($prior) {
                abort_unless($prior->action === 'operator_reply' && $prior->player_message === $message, 409);

                return;
            }
            $this->history($operator, $orderId, 'operator_reply', $message, $key);
        }, 3);
    }

    public function refund(User $operator, string $orderId, int $claimId, array $input): array
    {
        $buyer = $this->buyerId($orderId);
        try {
            return DB::transaction(function () use ($operator, $orderId, $claimId, $input, $buyer) {
                $this->lockOrder($orderId, $buyer);
                $claim = DB::table('transfer_claims')->where('order_id', $orderId)->where('id', $claimId)->lockForUpdate()->firstOrFail();
                $transfer = DB::table('verified_transfers')->where('claim_id', $claimId)->lockForUpdate()->firstOrFail();
                $number = $this->matcher->normalize($input['outgoing_number']);
                if ($number === null) {
                    throw ValidationException::withMessages(['outgoing_number' => 'Enter digits only.']);
                }
                $minor = SettlementCalculation::minor($input['amount'], (int) $transfer->scale);
                $key = ['verified_transfer_id' => $transfer->id, 'idempotency_key' => $input['idempotency_key']];
                $prior = DB::table('refund_entries')->where($key)->first();
                if ($input['currency'] !== $transfer->currency) {
                    abort_if($prior, 409);
                    throw ValidationException::withMessages(['currency' => 'Use the original transfer currency.']);
                }
                $balance = TransferBalance::read($transfer->id);
                if ($prior) {
                    abort_unless((string) $prior->amount_minor === $minor && $prior->outgoing_number === $number, 409);

                    return ['id' => $prior->id, 'remaining' => $balance->remaining];
                }
                abort_if(isset($input['expected_version']) && (int) $input['expected_version'] !== (int) $claim->version, 409);
                abort_if(DB::table('refund_entries')->where([
                    'provider' => $transfer->provider, 'sending_wallet' => $transfer->receiver_id, 'outgoing_number' => $number,
                ])->exists(), 409, 'The outgoing transaction has already been recorded.');
                if (BigDecimal::of($minor)->isGreaterThan($balance->remainingMinor)) {
                    throw ValidationException::withMessages(['amount' => 'The return exceeds the outstanding balance.']);
                }
                $id = DB::table('refund_entries')->insertGetId($key + [
                    'amount_minor' => $minor, 'currency' => $transfer->currency, 'scale' => $transfer->scale,
                    'provider' => $transfer->provider, 'sending_wallet' => $transfer->receiver_id, 'outgoing_number' => $number,
                    'operator_id' => $operator->id, 'recorded_at' => now('UTC'),
                ]);
                DB::table('transfer_claims')->where('id', $claimId)->increment('version');
                $this->history($operator, $orderId, 'refund_recorded', null, null, $claimId, $claim->version + 1, ['refund_id' => $id]);
                PaymentNotifications::advance($orderId);

                return ['id' => $id, 'remaining' => TransferBalance::read($transfer->id)->remaining];
            }, 3);
        } catch (UniqueConstraintViolationException) {
            abort(409, 'The outgoing transaction has already been recorded.');
        }
    }

    private function buyerId(string $id): int
    {
        $buyer = DB::table('purchase_orders')->where('id', $id)->value('buyer_id');
        abort_if($buyer === null, 404);

        return (int) $buyer;
    }

    private function lockOrder(string $id, int $buyer): stdClass
    {
        User::query()->lockForUpdate()->findOrFail($buyer);

        return DB::table('purchase_orders')->where('id', $id)->lockForUpdate()->firstOrFail();
    }

    private function history(User $operator, string $order, string $action, ?string $message, ?string $key,
        ?int $claim = null, ?int $version = null, ?array $details = null): void
    {
        DB::table('purchase_history')->insert(['order_id' => $order, 'actor_id' => $operator->id, 'action' => $action,
            'player_message' => $message, 'request_id' => $key, 'claim_id' => $claim, 'claim_version' => $version,
            'recorded_at' => now('UTC'), 'internal_details' => $details === null ? null : json_encode($details, JSON_THROW_ON_ERROR)]);
    }
}
