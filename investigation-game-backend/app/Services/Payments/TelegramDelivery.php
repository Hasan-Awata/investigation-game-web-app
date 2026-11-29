<?php

namespace App\Services\Payments;

use App\Models\User;
use Illuminate\Contracts\Cache\Lock;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use stdClass;

final readonly class TelegramDelivery
{
    private const LEASE_SECONDS = 120;

    private const BACKOFF = [30, 120, 600];

    public function __construct(private TelegramBot $bot, private TelegramPaymentMessage $messages) {}

    public function deliver(string $id): void
    {
        $this->lock($id)->get(function () use ($id) {
            $config = $this->bot->configuration();
            $attempt = DB::transaction(fn () => $this->prepare($id, $config), 3);
            if ($attempt === null) {
                return;
            }

            [$revision, $message, $content, $attempts] = $attempt;
            $result = $this->bot->publish($config['token'], $config['chat'], $message, $content);
            DB::transaction(function () use ($id, $revision, $result, $attempts) {
                $order = $this->order($id)->lockForUpdate()->firstOrFail();
                if (isset($result['message'])) {
                    $pending = (int) $order->telegram_pending_revision > $revision;
                    $this->order($id)->update([
                        'telegram_message_id' => $result['message'], 'telegram_delivered_revision' => $revision,
                        'telegram_state' => $pending ? 'pending' : 'idle', 'telegram_attempts' => 0,
                        'telegram_next_attempt_at' => $pending ? now('UTC') : null, 'telegram_failure' => null,
                    ]);

                    return;
                }
                if ($result['ambiguous'] ?? false) {
                    $this->fail($id, $result['reason'], 'uncertain');

                    return;
                }
                $backoff = self::BACKOFF[$attempts - 1] ?? null;
                if (isset($result['delay']) && $backoff !== null) {
                    $this->order($id)->update([
                        'telegram_state' => 'pending', 'telegram_failure' => $result['reason'],
                        'telegram_next_attempt_at' => now('UTC')->addSeconds(max($backoff, $result['delay'])),
                    ]);
                } else {
                    $this->fail($id, $result['reason']);
                }
            }, 3);
        });
    }

    private function prepare(string $id, ?array $config): ?array
    {
        $order = $this->order($id)->lockForUpdate()->first();
        if (! $order || ! in_array($order->telegram_state, ['pending', 'sending'], true)
            || Carbon::parse($order->telegram_next_attempt_at, 'UTC')->isFuture()) {
            return null;
        }
        if ($order->telegram_state === 'sending') {
            $this->fail($id, 'interrupted', 'uncertain');

            return null;
        }
        if (! $config || ($order->telegram_chat_id !== null && $order->telegram_chat_id !== $config['chat'])) {
            $this->fail($id, 'configuration');

            return null;
        }
        if ((int) $order->telegram_attempts > count(self::BACKOFF)) {
            $this->fail($id, 'interrupted');

            return null;
        }
        $content = $this->messages->render($order, $config['origin']);
        $attempts = (int) $order->telegram_attempts + 1;
        $now = now('UTC');
        $this->order($id)->update([
            'telegram_chat_id' => $config['chat'], 'telegram_attempts' => $attempts, 'telegram_attempted_at' => $now,
            'telegram_state' => $order->telegram_message_id === null ? 'sending' : 'pending',
            'telegram_next_attempt_at' => $now->copy()->addSeconds(self::LEASE_SECONDS),
        ]);

        return [(int) $order->telegram_pending_revision, $order->telegram_message_id, $content, $attempts];
    }

    public function recover(User $operator, string $id, string $action, int $version, ?string $message): void
    {
        try {
            $applied = $this->lock($id)->get(fn () => DB::transaction(function () use ($operator, $id, $action, $version, $message) {
                $order = $this->order($id)->lockForUpdate()->firstOrFail();
                abort_unless((int) $order->telegram_recovery_version === $version && in_array($action, self::actions($order), true), 409);
                $config = $this->bot->configuration();
                abort_unless($config && ($order->telegram_chat_id === null || $order->telegram_chat_id === $config['chat']),
                    503, 'Telegram delivery configuration is unavailable.');

                $this->order($id)->update([
                    'telegram_chat_id' => $config['chat'], 'telegram_message_id' => $message ?? $order->telegram_message_id,
                    'telegram_state' => 'pending', 'telegram_attempts' => 0, 'telegram_failure' => null,
                    'telegram_next_attempt_at' => now('UTC'),
                    'telegram_recovery_version' => $version + 1,
                ]);
                DB::table('purchase_history')->insert([
                    'order_id' => $id, 'actor_id' => $operator->id, 'recorded_at' => now('UTC'),
                    'action' => 'telegram_'.$action,
                    'internal_details' => json_encode(['chat_id' => $config['chat'],
                        'message_id' => $message ?? $order->telegram_message_id], JSON_THROW_ON_ERROR),
                ]);

                return true;
            }, 3));
            abort_unless($applied, 409);
            PaymentNotifications::afterCommit($id);
        } catch (UniqueConstraintViolationException) {
            abort(409, 'This Telegram message is already linked to an order.');
        }
    }

    public static function actions(stdClass $order): array
    {
        return match (self::state($order)) {
            'uncertain' => ['reconcile', 'resend'],
            'failed' => $order->telegram_failure === 'message_missing' ? ['retry', 'reconcile'] : ['retry'],
            default => [],
        };
    }

    public static function state(stdClass $order): string
    {
        if ($order->telegram_state === 'sending') {
            return Carbon::parse($order->telegram_next_attempt_at, 'UTC')->isFuture() ? 'pending' : 'uncertain';
        }

        return $order->telegram_state;
    }

    private function fail(string $id, string $reason, string $state = 'failed'): void
    {
        $this->order($id)->update([
            'telegram_state' => $state, 'telegram_failure' => $reason, 'telegram_next_attempt_at' => null,
        ]);
    }

    private function order(string $id): Builder
    {
        return DB::table('purchase_orders')->where('id', $id);
    }

    private function lock(string $id): Lock
    {
        return Cache::lock("payment-telegram:$id", self::LEASE_SECONDS);
    }
}
