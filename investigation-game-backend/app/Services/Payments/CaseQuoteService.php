<?php

namespace App\Services\Payments;

use App\Models\GameCase;
use App\Models\User;
use DomainException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

final class CaseQuoteService
{
    public static function availableReceiver(string $version, ?string $expectedId = null): ?array
    {
        $receiver = config('payments.receivers')[$version] ?? [];
        $id = $receiver['id'] ?? null;
        $path = $receiver['qr_path'] ?? '';
        if (config('payments.enabled') !== true || ! is_string($id) || trim($id) === ''
            || ($expectedId !== null && $expectedId !== $id) || ! is_file($path) || ! is_readable($path)) {
            return null;
        }

        return $receiver;
    }

    public function issue(User $buyer, int $caseId): CaseQuote
    {
        return DB::transaction(function () use ($buyer, $caseId): CaseQuote {
            $case = GameCase::query()->lockForUpdate()->findOrFail($caseId);
            $version = config('payments.active_receiver_version');
            $receiver = self::availableReceiver($version);
            if (! $receiver || ! $case->is_published || $case->price_usd_cents <= 0) {
                throw new DomainException('A payable quote is unavailable.');
            }

            $id = (string) Str::ulid();
            $issued = now('UTC')->toImmutable();
            DB::table('purchase_orders')->insert([
                'id' => $id, 'reference' => strtoupper(Str::random(16)),
                'buyer_id' => $buyer->id, 'case_id' => $caseId,
                'provider' => config('payments.provider'), 'receiver_id' => $receiver['id'],
                'receiver_version' => $version, 'quoted_usd_cents' => $case->price_usd_cents,
                'issued_at' => $issued, 'expires_at' => $issued->addMinutes(30),
            ]);
            DB::table('purchase_history')->insert([
                'order_id' => $id, 'actor_id' => $buyer->id, 'action' => 'quote_created', 'recorded_at' => $issued,
            ]);

            return $this->read($buyer, $id);
        });
    }

    public function read(User $buyer, string $id): CaseQuote
    {
        $order = DB::table('purchase_orders')->where('buyer_id', $buyer->id)->where('id', $id)->firstOrFail();
        $cents = (int) $order->quoted_usd_cents;

        return new CaseQuote(
            $order->id, $order->reference, (int) $order->case_id,
            sprintf('%d.%02d', intdiv($cents, 100), $cents % 100), 'USD',
            new \DateTimeImmutable($order->issued_at, new \DateTimeZone('UTC')),
            new \DateTimeImmutable($order->expires_at, new \DateTimeZone('UTC')),
        );
    }
}
