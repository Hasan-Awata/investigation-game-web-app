<?php

namespace App\Services\Payments;

use App\Jobs\RefreshPaymentTelegram;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

final class PaymentNotifications
{
    public static function advance(string $id): void
    {
        $order = DB::table('purchase_orders')->where('id', $id);
        $order->increment('telegram_pending_revision');
        $order->where('telegram_state', 'idle')->update([
            'telegram_state' => 'pending', 'telegram_next_attempt_at' => now('UTC'),
        ]);
        self::afterCommit($id);
    }

    public static function afterCommit(string $id): void
    {
        DB::afterCommit(fn () => self::dispatch($id));
    }

    public static function scan(): void
    {
        DB::table('purchase_orders')->whereIn('telegram_state', ['pending', 'sending'])
            ->where('telegram_next_attempt_at', '<=', now('UTC'))
            ->orderBy('telegram_next_attempt_at')->orderBy('id')->limit(100)->pluck('id')
            ->each(fn (string $id) => self::dispatch($id));
    }

    private static function dispatch(string $id): void
    {
        try {
            Bus::dispatch((new RefreshPaymentTelegram($id))->afterCommit());
        } catch (Throwable) {
            Log::warning('Payment notification dispatch failed. The order remains in the recovery scan.');
        }
    }
}
