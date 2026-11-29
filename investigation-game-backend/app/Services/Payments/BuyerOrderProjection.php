<?php

namespace App\Services\Payments;

use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

final class BuyerOrderProjection
{
    public function __construct(private BuyerOrders $orders, private CaseQuoteService $quotes) {}

    public function historyPage(string $order, ?int $before): array
    {
        $entries = DB::table('purchase_history')->where('order_id', $order)
            ->whereNotIn('action', ['telegram_retry', 'telegram_reconcile', 'telegram_resend'])
            ->when($before, fn ($q) => $q->where('id', '<', $before))
            ->orderByDesc('id')->limit(21)->get(['id', 'action', 'player_message', 'recorded_at', 'claim_id', 'claim_version']);
        $page = $entries->take(20);

        return ['history' => $page, 'next_before' => $entries->count() > 20 ? $page->last()->id : null];
    }

    public function detail(User $buyer, string $order): array
    {
        $row = $this->orders->orders($buyer)->where('id', $order)->firstOrFail();
        $quote = $this->quotes->read($buyer, $order);
        $claims = DB::table('transfer_claims')->where('order_id', $order)->latest('id')->get(['id', 'submitted_number', 'state', 'version', 'due_at', 'reason']);
        $owned = DB::table('case_ownerships')->where(['case_id' => $row->case_id, 'buyer_id' => $buyer->id])->exists();
        $expired = ! Carbon::parse($row->expires_at, 'UTC')->isFuture();
        $active = $claims->first(fn ($claim) => in_array($claim->state, ['under_review', 'needs_correction'], true));
        $state = $owned ? 'purchased' : ($active?->state ?? $claims->first()?->state ?? ($expired ? 'expired' : 'awaiting_payment'));
        $refunds = DB::table('verified_transfers as t')
            ->join('transfer_claims as c', 'c.id', '=', 't.claim_id')
            ->where('c.order_id', $order)->where('t.refund_due_minor', '>', 0)->orderBy('t.claim_id')
            ->select('t.claim_id', 't.currency', 't.scale', 't.refund_due_minor')->addSelect(['returned_minor' => TransferBalance::returnedMinor()])
            ->get()
            ->map(function ($row) {
                $balance = TransferBalance::fromRow($row);

                return ['claim_id' => $row->claim_id, 'currency' => $balance->currency, 'due' => $balance->due,
                    'returned' => $balance->returned, 'remaining' => $balance->remaining];
            });

        return ['id' => $order, 'case_id' => $row->case_id, 'reference' => $quote->reference, 'amount' => $quote->amount,
            'currency' => 'USD', 'issued_at' => $quote->issuedAt->format(DATE_ATOM), 'expires_at' => $quote->expiresAt->format(DATE_ATOM),
            'state' => $state, 'owned' => $owned, 'claims' => $claims, 'refunds' => $refunds, ...$this->historyPage($order, null),
            'can_replace' => in_array($state, ['expired', 'declined'], true)
                && CaseQuoteService::availableReceiver(config('payments.active_receiver_version')) !== null
                && DB::table('cases')->where('id', $row->case_id)->where('is_published', true)->where('price_usd_cents', '>', 0)->exists(),
            'can_pay' => $state === 'awaiting_payment' && CaseQuoteService::availableReceiver($row->receiver_version, $row->receiver_id) !== null];
    }
}
