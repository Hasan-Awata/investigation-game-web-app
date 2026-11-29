<?php

namespace App\Services\Payments;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use stdClass;

final class TelegramPaymentMessage
{
    public function render(stdClass $order, ?string $origin): array
    {
        $path = $origin === null ? null : "$origin/admin/payments/{$order->id}";
        $title = DB::table('cases')->where('id', $order->case_id)->value('title');
        $amount = SettlementCalculation::decimal($order->quoted_usd_cents, 2);
        $returnedMinor = TransferBalance::returnedMinor();
        $claims = DB::table('transfer_claims as c')->leftJoin('verified_transfers as t', 't.claim_id', '=', 'c.id')
            ->where('c.order_id', $order->id)
            ->select('c.id', 'c.state', 'c.version', 'c.submitted_number', 'c.due_at', 't.currency', 't.scale', 't.refund_due_minor')
            ->addSelect(['returned_minor' => $returnedMinor])
            ->orderByRaw("CASE WHEN c.state = 'under_review' THEN 0 WHEN t.refund_due_minor > ({$returnedMinor->toSql()}) THEN 1 ELSE 2 END", $returnedMinor->getBindings())
            ->orderByDesc('c.id')->limit(21)->get();
        $lines = ["Order {$order->reference}", mb_substr((string) $title, 0, 200), "Quoted USD $amount"];
        $buttons = [];
        $multiple = $claims->count() > 1;
        foreach ($claims->take(20) as $claim) {
            $status = match ($claim->state) {
                'under_review' => 'Review by '.Carbon::parse($claim->due_at, 'UTC')->format('Y-m-d H:i').' UTC',
                'needs_correction' => 'Awaiting correction',
                'approved' => 'Approved',
                'declined' => 'Declined',
            };
            $balance = $claim->currency ? TransferBalance::fromRow($claim) : null;
            if ($balance && $balance->remainingMinor !== '0') {
                $status .= " · Refund outstanding {$balance->remaining} {$balance->currency}";
            } elseif ($balance && (string) $claim->refund_due_minor !== '0') {
                $status .= " · Refund complete: {$balance->returned} {$balance->currency} returned";
            }
            $lines[] = "#{$claim->id} · {$claim->submitted_number} · $status";
            if ($path === null) {
                continue;
            }
            $suffix = $multiple ? " #{$claim->id}" : '';
            $url = "$path?claim={$claim->id}&version={$claim->version}&action=";
            if ($claim->state === 'under_review') {
                $buttons[] = [
                    ['text' => "Approve$suffix", 'url' => $url.'approve'],
                    ['text' => "Decline$suffix", 'url' => $url.'decline'],
                ];
            }
            if ($balance && $balance->remainingMinor !== '0') {
                $buttons[] = [['text' => "Record refund$suffix", 'url' => $url.'refund']];
            }
        }
        if ($path === null) {
            $lines[] = 'Open Admin → Payments in the local app to review this order.';
        } elseif ($claims->count() > 20) {
            $lines[] = 'Open the order to see all transfers.';
            $buttons[] = [['text' => 'Open order', 'url' => $path]];
        }

        return ['text' => implode("\n", $lines), 'reply_markup' => ['inline_keyboard' => $buttons]];
    }
}
