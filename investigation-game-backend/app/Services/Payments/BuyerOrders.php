<?php

namespace App\Services\Payments;

use App\Models\User;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class BuyerOrders
{
    public function __construct(private CaseQuoteService $quotes, private ShamCashTransferMatcher $matcher) {}

    public function orders(User $buyer): Builder
    {
        return DB::table('purchase_orders')->where('buyer_id', $buyer->id);
    }

    public function open(User $buyer, int $case, ?string $replace): array
    {
        return DB::transaction(function () use ($buyer, $case, $replace) {
            User::query()->lockForUpdate()->findOrFail($buyer->id);
            $orders = $this->orders($buyer)->where('case_id', $case);
            $owned = DB::table('case_ownerships')->where(['buyer_id' => $buyer->id, 'case_id' => $case])->first();
            if ($owned) {
                return ['order_id' => $owned->order_id, 'owned' => true];
            }
            if ($replace !== null) {
                (clone $orders)->where('id', $replace)->firstOrFail();
                $successor = (clone $orders)->where('replaces_order_id', $replace)->value('id');
                if ($successor) {
                    return ['order_id' => $successor, 'owned' => false];
                }
            }
            $orders->orderByDesc('issued_at')->orderByDesc('id');
            $pending = (clone $orders)->whereIn('id', DB::table('transfer_claims')->select('order_id')
                ->whereIn('state', ['under_review', 'needs_correction']))->first();
            $latest = $pending ?? $orders->first();
            if ($latest && ($replace === null || $pending)) {
                return ['order_id' => $latest->id, 'owned' => false];
            }
            if ($latest) {
                abort_if($replace !== $latest->id, 409);
                $declined = DB::table('transfer_claims')->where('order_id', $latest->id)->where('state', 'declined')->exists();
                abort_if(! $declined && Carbon::parse($latest->expires_at, 'UTC')->isFuture(), 409);
            }
            try {
                $quote = $this->quotes->issue($buyer, $case);
            } catch (\DomainException) {
                throw ValidationException::withMessages(['case_id' => 'A new quote is unavailable.']);
            }
            if ($replace) {
                $this->orders($buyer)->where('id', $quote->id)->update(['replaces_order_id' => $replace]);
            }

            return ['order_id' => $quote->id, 'owned' => false];
        });
    }

    public function submit(User $buyer, string $id, array $input, ?int $claimId = null): void
    {
        DB::transaction(function () use ($buyer, $id, $input, $claimId) {
            User::query()->lockForUpdate()->findOrFail($buyer->id);
            $this->orders($buyer)->where('id', $id)->lockForUpdate()->firstOrFail();
            $claims = DB::table('transfer_claims')->where('order_id', $id);
            $history = DB::table('purchase_history')->where('order_id', $id);
            $now = now('UTC')->toImmutable();
            $action = isset($input['message']) ? 'player_reply' : ($claimId ? 'corrected' : 'submitted');
            $number = isset($input['transaction_number']) ? $this->matcher->normalize($input['transaction_number']) : null;
            if ($action !== 'player_reply' && $number === null) {
                throw ValidationException::withMessages(['transaction_number' => 'Enter digits only.']);
            }
            $claim = $claimId ? (clone $claims)->where('id', $claimId)->lockForUpdate()->firstOrFail() : null;
            $intent = ['number' => $number, 'version' => $input['expected_version'] ?? null];
            $key = $input['request_id'] ?? null;
            $prior = $key ? (clone $history)->where('request_id', $key)->first() : null;
            if ($prior) {
                abort_if($prior->action !== $action || $prior->claim_id != $claimId || $prior->player_message !== ($input['message'] ?? null)
                    || json_decode($prior->internal_details, true)['intent'] !== $intent, 409);

                return;
            }
            $version = null;
            if ($number !== null) {
                $version = 1;
                $values = ['submitted_number' => $number, 'state' => 'under_review', 'submitted_at' => $now, 'due_at' => $now->addHours(2)];
                if ($claim) {
                    abort_if($claim->state !== 'needs_correction' || (int) $claim->version !== (int) $input['expected_version'], 409);
                    $version = $claim->version + 1;
                    $claims->where('id', $claimId)->update($values + ['version' => $version, 'reviewer_id' => null, 'decided_at' => null, 'reason' => null]);
                } else {
                    if ((clone $claims)->where('submitted_number', $number)->exists()
                        || (clone $history)->whereIn('action', ['submitted', 'corrected'])->where('internal_details->intent->number', $number)->exists()) {
                        return;
                    }
                    abort_if($claims->exists() && ! ($input['additional_transfer'] ?? false), 409);
                    $claimId = DB::table('transfer_claims')->insertGetId($values + ['order_id' => $id, 'version' => $version]);
                }
            }
            DB::table('purchase_history')->insert(['actor_id' => $buyer->id, 'order_id' => $id, 'action' => $action,
                'request_id' => $key, 'claim_id' => $claimId, 'claim_version' => $version, 'recorded_at' => $now,
                'player_message' => $input['message'] ?? null, 'internal_details' => json_encode(['intent' => $intent, 'previous' => $claim], JSON_THROW_ON_ERROR)]);
            if ($number !== null) {
                PaymentNotifications::advance($id);
            }
        });
    }
}
