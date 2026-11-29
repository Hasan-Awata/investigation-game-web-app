<?php

namespace App\Services\Payments;

use Illuminate\Database\Query\Builder;
use Illuminate\Pagination\Cursor;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use stdClass;

final class OperatorPaymentProjection
{
    public function queue(string $view, ?Cursor $cursor): array
    {
        $orders = DB::table('purchase_orders as o')->join('cases as cases', 'cases.id', '=', 'o.case_id')
            ->select('o.id as order_id', 'o.reference', 'cases.title', 'o.quoted_usd_cents', 'o.telegram_state',
                'o.telegram_attempted_at', 'o.telegram_failure', 'o.telegram_recovery_version', 'o.telegram_next_attempt_at');
        if ($view === 'telegram') {
            $query = $orders->whereIn('o.telegram_state', ['pending', 'sending', 'failed', 'uncertain'])
                ->selectRaw('NULL as claim_id, NULL as due_at')->orderByDesc('order_id');
        } elseif ($view === 'settled') {
            $query = $orders->whereExists(fn (Builder $q) => $q->from('transfer_claims as c')
                ->whereColumn('c.order_id', 'o.id')->whereIn('c.state', ['approved', 'declined']))
                ->selectRaw('NULL as claim_id, NULL as due_at')->orderByDesc('order_id');
        } else {
            $query = $orders->join('transfer_claims as c', 'c.order_id', '=', 'o.id')->addSelect('c.id as claim_id', 'c.due_at');
            if ($view === 'refunds') {
                $query->join('verified_transfers as t', 't.claim_id', '=', 'c.id')
                    ->where('t.refund_due_minor', '>', TransferBalance::returnedMinor())
                    ->addSelect('t.refund_due_minor', 't.currency', 't.scale')->addSelect(['returned_minor' => TransferBalance::returnedMinor()])
                    ->orderBy('claim_id');
            } else {
                $query->where('c.state', 'under_review')->orderBy('due_at')->orderBy('claim_id');
            }
        }

        $results = $query->cursorPaginate(20, cursor: $cursor);
        $items = collect($results->items())->map(function ($row) use ($view) {
            $due = $row->due_at ? Carbon::parse($row->due_at, 'UTC') : null;
            $balance = $view === 'refunds' ? TransferBalance::fromRow($row) : null;

            return [
                'order_id' => $row->order_id, 'claim_id' => $row->claim_id, 'reference' => $row->reference, 'title' => $row->title,
                'amount' => SettlementCalculation::decimal($row->quoted_usd_cents, 2), 'due_at' => $due?->toIso8601String(),
                'overdue' => $view === 'pending' && $due?->isPast(), 'remaining' => $balance?->remaining, 'currency' => $balance?->currency,
                'telegram' => $this->telegram($row),
            ];
        });

        return ['items' => $items, 'next_cursor' => $results->nextCursor()?->encode()];
    }

    public function detail(string $id, ?int $selected, ?int $before, ?int $beforeHistory): array
    {
        $order = DB::table('purchase_orders as o')->join('cases as cases', 'cases.id', '=', 'o.case_id')
            ->where('o.id', $id)->firstOrFail(['o.*', 'cases.title', 'cases.price_usd_cents']);
        $claimsQuery = DB::table('transfer_claims as c')->leftJoin('verified_transfers as t', 't.claim_id', '=', 'c.id')
            ->where('c.order_id', $id)->select('c.id', 'c.state', 'c.version', 'c.submitted_number', 'c.due_at', 'c.reason',
                't.id as transfer_id', 't.verified_number', 't.amount_minor', 't.currency', 't.scale', 't.transferred_at', 't.refund_due_minor')
            ->addSelect(['returned_minor' => TransferBalance::returnedMinor()]);
        $selectedClaim = $selected === null ? null : (clone $claimsQuery)->where('c.id', $selected)->firstOrFail();
        $claims = $claimsQuery->when($before, fn (Builder $q) => $q->where('c.id', '<', $before))->orderByDesc('c.id')->limit(21)->get();
        $page = $claims->take(20);
        $visibleClaims = $selectedClaim && ! $page->contains('id', $selected) ? $page->prepend($selectedClaim) : $page;

        $history = DB::table('purchase_history')->where('order_id', $id)
            ->when($beforeHistory, fn (Builder $query) => $query->where('id', '<', $beforeHistory))
            ->orderByDesc('id')->limit(21)->get(['id', 'action', 'claim_id', 'player_message', 'recorded_at', 'internal_details']);
        $owned = DB::table('case_ownerships')->where(['buyer_id' => $order->buyer_id, 'case_id' => $order->case_id])->exists();

        return [
            'id' => $order->id, 'title' => $order->title, 'reference' => $order->reference, 'provider' => $order->provider,
            'telegram' => $this->telegram($order),
            'receiver_id' => $order->receiver_id, 'receiver_version' => $order->receiver_version, 'owned' => $owned,
            'amount' => SettlementCalculation::decimal($order->quoted_usd_cents, 2),
            'current_price' => $order->price_usd_cents === null ? null : SettlementCalculation::decimal($order->price_usd_cents, 2),
            'issued_at' => Carbon::parse($order->issued_at, 'UTC')->toIso8601String(),
            'expires_at' => Carbon::parse($order->expires_at, 'UTC')->toIso8601String(),
            'next_before' => $claims->count() > 20 ? $page->last()->id : null,
            'next_history_before' => $history->count() > 20 ? $history[19]->id : null,
            'history' => $history->take(20)->map(function ($entry) {
                $evidence = json_decode($entry->internal_details ?? '{}', true, flags: JSON_THROW_ON_ERROR)['observed'] ?? null;

                return [
                    'id' => $entry->id, 'action' => $entry->action, 'claim_id' => $entry->claim_id, 'player_message' => $entry->player_message,
                    'recorded_at' => Carbon::parse($entry->recorded_at, 'UTC')->toIso8601String(),
                    'observation' => $evidence ? [
                        'receiver_id' => $evidence['receiver_id'], 'number' => $evidence['number'], 'amount' => $evidence['amount'],
                        'currency' => $evidence['currency'], 'reference' => $evidence['reference'] ?? null,
                        'transferred_at' => Carbon::parse($evidence['transferred_at'])->utc()->toIso8601String(),
                    ] : null,
                ];
            }),
            'claims' => $visibleClaims->map(function ($claim) {
                $balance = $claim->transfer_id ? TransferBalance::fromRow($claim) : null;
                $due = Carbon::parse($claim->due_at, 'UTC');

                return [
                    'id' => $claim->id, 'state' => $claim->state, 'version' => $claim->version, 'submitted_number' => $claim->submitted_number,
                    'due_at' => $due->toIso8601String(), 'overdue' => $claim->state === 'under_review' && $due->isPast(), 'reason' => $claim->reason,
                    'transfer' => $balance ? [
                        'number' => $claim->verified_number, 'amount' => SettlementCalculation::decimal($claim->amount_minor, $claim->scale),
                        'currency' => $balance->currency, 'transferred_at' => Carbon::parse($claim->transferred_at, 'UTC')->toIso8601String(),
                        'due' => $balance->due, 'returned' => $balance->returned, 'remaining' => $balance->remaining,
                        'outstanding' => $balance->remainingMinor !== '0',
                    ] : null,
                ];
            })->values(),
        ];
    }

    private function telegram(stdClass $order): array
    {
        $state = TelegramDelivery::state($order);

        return [
            'state' => $state,
            'last_attempt' => $order->telegram_attempted_at === null ? null : Carbon::parse($order->telegram_attempted_at, 'UTC')->toIso8601String(),
            'failure' => $state === 'uncertain' && $order->telegram_state === 'sending' ? 'interrupted' : $order->telegram_failure,
            'version' => (int) $order->telegram_recovery_version,
            'actions' => TelegramDelivery::actions($order),
        ];
    }
}
