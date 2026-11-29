<?php

namespace Tests\Feature\Admin;

use App\Jobs\RefreshPaymentTelegram;
use App\Models\GameCase;
use App\Models\User;
use App\Services\Payments\BuyerOrders;
use App\Services\Payments\PaymentNotifications;
use App\Services\Payments\TelegramDelivery;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use stdClass;
use Tests\TestCase;

final class PaymentTelegramTest extends TestCase
{
    use RefreshDatabase;

    private const CHAT = '123456';

    private const REFERENCE = 'SYNTHETIC0000001';

    private User $buyer;

    private User $operator;

    private string $orderId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(now('UTC')->setDate(2026, 11, 29)->setTime(12, 0));
        Queue::fake();
        Http::preventStrayRequests();
        $this->buyer = User::factory()->create();
        $this->operator = User::factory()->create(['is_admin' => true]);
        $case = GameCase::create(['title' => 'Synthetic investigation', 'story' => 'Fixture', 'is_published' => true,
            'XP_on_solve' => 1, 'price_usd_cents' => 1000]);
        $this->orderId = (string) Str::ulid();
        DB::table('purchase_orders')->insert(['id' => $this->orderId, 'buyer_id' => $this->buyer->id, 'case_id' => $case->id,
            'reference' => self::REFERENCE, 'provider' => 'sham_cash_manual', 'receiver_id' => 'wallet',
            'receiver_version' => 'v1', 'quoted_usd_cents' => 1000, 'issued_at' => now(), 'expires_at' => now()->addMinutes(30)]);
        config(['payments.enabled' => false, 'payments.operator_id' => $this->operator->id, 'payments.telegram' => [
            'token' => '123:synthetic', 'chat_id' => self::CHAT, 'frontend_origin' => 'https://review.example',
        ]]);
    }

    private function authenticateOperator(?User $user = null, bool $expired = false): void
    {
        $this->app['auth']->forgetGuards();
        $token = ($user ?? $this->operator)->createToken('fixture');
        $grant = bin2hex(random_bytes(32));
        DB::table('admin_grants')->insert(['token_id' => $token->accessToken->id, 'digest' => hash('sha256', $grant),
            'expires_at' => $expired ? now()->subSecond() : now()->addHour()]);
        $this->withToken($token->plainTextToken)->withHeader('X-Admin-Grant', $grant);
    }

    private function asBuyer(): void
    {
        $this->app['auth']->forgetGuards();
        $this->withoutToken()->withoutHeader('X-Admin-Grant')->actingAs($this->buyer);
    }

    private function order(): stdClass
    {
        return DB::table('purchase_orders')->where('id', $this->orderId)->firstOrFail();
    }

    private function proof(string $number = '000123', bool $extra = false): int
    {
        app(BuyerOrders::class)->submit($this->buyer, $this->orderId, ['transaction_number' => $number, 'additional_transfer' => $extra]);

        return (int) DB::table('transfer_claims')->where('order_id', $this->orderId)->where('submitted_number', $number)->value('id');
    }

    private function deliver(): void
    {
        (new RefreshPaymentTelegram($this->orderId))->handle(app(TelegramDelivery::class));
    }

    private function success(int $message = 314): array
    {
        return ['ok' => true, 'result' => ['chat' => ['id' => (int) self::CHAT, 'type' => 'private'], 'message_id' => $message]];
    }

    private function path(string $suffix = ''): string
    {
        return '/api/admin/payments/'.$this->orderId.$suffix;
    }

    private function decision(int $claim, array $evidence): array
    {
        $confirmation = $this->postJson($this->path("/claims/$claim/preview"), $evidence)->assertOk()->json('confirmation');

        return $evidence + ['confirmation' => $confirmation, 'request_id' => (string) Str::uuid()];
    }

    public function test_work_rolls_back_and_scan_recovers_lost_dispatch_before_duplicate_jobs_run(): void
    {
        DB::beginTransaction();
        $this->proof();
        $this->assertSame(1, $this->order()->telegram_pending_revision);
        Queue::assertNothingPushed();
        DB::rollBack();
        Queue::assertNothingPushed();
        $this->assertDatabaseCount('transfer_claims', 0);
        $this->assertSame(0, $this->order()->telegram_pending_revision);

        $claim = $this->proof();
        $this->proof();
        Queue::assertPushed(RefreshPaymentTelegram::class, 1);
        Queue::assertPushed(RefreshPaymentTelegram::class, fn ($job) => $job->orderId === $this->orderId && $job->afterCommit === true);
        Queue::fake(); // Drop the job that would have been delivered to the worker.
        PaymentNotifications::scan();
        Queue::assertPushed(RefreshPaymentTelegram::class, 1);
        Http::fake(['*' => Http::response($this->success())]);
        $this->deliver();
        $this->deliver();
        Http::assertSentCount(1);
        Http::assertSent(function (Request $request) use ($claim) {
            $buttons = $request['reply_markup']['inline_keyboard'];
            $start = 'https://review.example/admin/payments/'.$this->orderId."?claim=$claim&version=1&action=";
            $this->assertSame([[['text' => 'Approve', 'url' => $start.'approve'], ['text' => 'Decline', 'url' => $start.'decline']]], $buttons);
            foreach ([self::REFERENCE, 'Synthetic investigation', '10.00', '000123', '14:00 UTC'] as $value) {
                $this->assertStringContainsString($value, $request['text']);
            }

            return str_ends_with($request->url(), '/sendMessage') && $request['protect_content'];
        });
        $this->assertSame('314', $this->order()->telegram_message_id);
        $this->assertSame(1, $this->order()->telegram_delivered_revision);
    }

    public function test_local_loopback_origin_delivers_without_link_buttons(): void
    {
        $this->app->instance('env', 'local');
        config(['payments.telegram.frontend_origin' => 'https://localhost:5173']);
        $this->proof();
        Http::fake(['*' => Http::response($this->success())]);

        $this->deliver();

        Http::assertSentCount(1);
        Http::assertSent(fn (Request $request) => str_ends_with($request->url(), '/sendMessage')
            && ! array_key_exists('reply_markup', $request->data())
            && str_contains($request['text'], self::REFERENCE));
        $this->assertSame(1, $this->order()->telegram_delivered_revision);
    }

    public function test_snapshot_is_acknowledged_by_revision_then_old_jobs_edit_to_latest_state(): void
    {
        $this->proof();
        Http::fake(function (Request $request) {
            if (str_ends_with($request->url(), '/sendMessage')) {
                $this->proof('000124', true);
                $this->deliver(); // The second job cannot run while the first owns the delivery lock.
            }

            return Http::response($this->success());
        });
        $this->deliver();
        $this->assertSame(2, $this->order()->telegram_pending_revision);
        $this->assertSame(1, $this->order()->telegram_delivered_revision);
        $this->assertSame('pending', $this->order()->telegram_state);
        $jobs = Queue::pushed(RefreshPaymentTelegram::class);
        foreach ($jobs->reverse() as $job) {
            $job->handle(app(TelegramDelivery::class));
        }
        Http::assertSentCount(2);
        Http::assertSent(function (Request $request) {
            return str_ends_with($request->url(), '/editMessageText') && $request['message_id'] === 314
                && count($request['reply_markup']['inline_keyboard']) === 2
                && str_contains($request['text'], '000124') && str_contains($request['text'], '000123');
        });
        $this->assertSame(2, $this->order()->telegram_delivered_revision);
    }

    public function test_rate_limit_retry_is_bounded_and_lost_initial_response_requires_operator(): void
    {
        $this->proof();
        $rateLimit = ['ok' => false, 'error_code' => 429, 'parameters' => ['retry_after' => 45]];
        Http::fakeSequence()->push($rateLimit, 429)->push($rateLimit, 429)->push($rateLimit, 429)->push($rateLimit, 429)
            ->pushFailedConnection()->pushFailedConnection();
        $this->deliver();
        $this->assertSame('rate_limited', $this->order()->telegram_failure);
        $this->travel(44)->seconds();
        $this->deliver();
        Http::assertSentCount(1);
        $this->travel(1)->seconds();
        $this->deliver();
        $this->travel(120)->seconds();
        $this->deliver();
        $this->travel(600)->seconds();
        $this->deliver();
        $this->assertSame('failed', $this->order()->telegram_state);
        $this->travel(600)->seconds();
        $this->deliver();
        Http::assertSentCount(4);

        $this->authenticateOperator();
        $this->postJson($this->path('/telegram/retry'), ['expected_version' => 1])->assertOk();
        $this->deliver();
        $this->assertSame('uncertain', $this->order()->telegram_state);
        $this->assertSame('response_lost', $this->order()->telegram_failure);
        $this->assertNull($this->order()->telegram_message_id);
        Queue::fake();
        PaymentNotifications::scan();
        Queue::assertNothingPushed();
        $this->postJson($this->path('/telegram/retry'), ['expected_version' => 2])->assertConflict();
        $this->postJson($this->path('/telegram/resend'), ['expected_version' => 2])->assertUnprocessable();
        $resend = ['expected_version' => 2, 'confirmed' => true];
        $this->postJson($this->path('/telegram/resend'), $resend)->assertOk();
        $this->deliver();
        $this->assertSame('uncertain', $this->order()->telegram_state);
        $this->postJson($this->path('/telegram/resend'), $resend)->assertConflict();
        $this->assertDatabaseCount('purchase_history', 3);
        $this->assertDatabaseCount('case_ownerships', 0);
        $this->assertDatabaseCount('refund_entries', 0);
    }

    public function test_lost_worker_after_send_is_reconciled_with_existing_message_by_correct_operator(): void
    {
        $this->proof();
        Http::fake(['*' => Http::response($this->success())]);
        DB::unprepared("CREATE TRIGGER fail_telegram_ack BEFORE UPDATE OF telegram_message_id ON purchase_orders
            BEGIN SELECT RAISE(ABORT, 'simulated worker interruption'); END");
        try {
            $this->deliver();
            $this->fail('The simulated interruption should prevent saving the message ID.');
        } catch (QueryException) {
            $this->assertSame('sending', $this->order()->telegram_state);
        } finally {
            DB::unprepared('DROP TRIGGER fail_telegram_ack');
        }
        $this->deliver();
        $this->travel(121)->seconds();
        $this->authenticateOperator();
        $this->getJson($this->path())->assertOk()->assertJsonPath('telegram.state', 'uncertain');
        PaymentNotifications::scan();
        $this->deliver();
        Http::assertSentCount(1);
        $this->assertSame('uncertain', $this->order()->telegram_state);
        $body = ['message_id' => '314', 'confirmed' => true, 'expected_version' => 1];
        $path = $this->path('/telegram/reconcile');
        $this->authenticateOperator(User::factory()->create(['is_admin' => true]));
        $this->postJson($path, $body)->assertForbidden()->assertHeader('Cache-Control', 'no-store, private');
        $this->authenticateOperator(expired: true);
        $this->postJson($path, $body)->assertStatus(428);
        $this->authenticateOperator();
        $this->getJson('/api/admin/payments?view=telegram')->assertOk()
            ->assertJsonPath('items.0.telegram.state', 'uncertain')->assertJsonPath('items.0.telegram.failure', 'interrupted')
            ->assertJsonPath('items.0.telegram.last_attempt', '2026-11-29T12:00:00+00:00');
        $this->postJson($path, $body)->assertOk();
        $this->postJson($path, $body)->assertConflict();
        $this->deliver();
        Http::assertSentCount(2);
        Http::assertSent(fn (Request $request) => str_ends_with($request->url(), '/editMessageText') && $request['message_id'] === 314);
        $this->assertDatabaseHas('purchase_history', ['order_id' => $this->orderId, 'action' => 'telegram_reconcile', 'actor_id' => $this->operator->id]);
        $this->assertDatabaseCount('case_ownerships', 0);
        $this->assertDatabaseCount('refund_entries', 0);
        $this->assertSame('314', $this->order()->telegram_message_id);
        $this->assertSame(1, $this->order()->telegram_delivered_revision);
        $this->asBuyer();
        $this->getJson('/api/orders/'.$this->orderId)->assertOk()->assertJsonCount(1, 'history')
            ->assertJsonMissingPath('telegram');
    }

    public function test_known_message_retries_an_ambiguous_edit_on_the_same_id(): void
    {
        $this->proof();
        Http::fakeSequence()->push($this->success())->pushFailedConnection()->push($this->success());
        $this->deliver();
        $this->proof('000128', true);
        $this->deliver();
        $this->assertSame('pending', $this->order()->telegram_state);
        $this->assertSame('response_lost', $this->order()->telegram_failure);
        $this->assertSame(1, $this->order()->telegram_delivered_revision);
        $this->travel(30)->seconds();
        PaymentNotifications::scan();
        $this->deliver();
        $requests = Http::recorded(fn (Request $request) => str_ends_with($request->url(), '/editMessageText'));
        $this->assertCount(2, $requests);
        foreach ($requests as [$request]) {
            $this->assertSame(314, $request['message_id']);
            $this->assertSame(self::CHAT, $request['chat_id']);
        }
        $this->assertSame(2, $this->order()->telegram_delivered_revision);
        $this->assertSame('idle', $this->order()->telegram_state);
    }

    public function test_outage_does_not_block_correction_settlement_or_buyer_reload_and_old_message_catches_up(): void
    {
        $first = $this->proof();
        Http::fakeSequence()->push($this->success())->push(['ok' => false, 'error_code' => 403], 403)
            ->push(['ok' => false, 'error_code' => 400, 'description' => 'Bad Request: message is not modified'], 400)
            ->whenEmpty(Http::response($this->success()));
        $this->deliver();
        $this->authenticateOperator();
        $path = $this->path("/claims/$first");
        $correction = $this->decision($first, ['action' => 'needs_correction', 'expected_version' => 1, 'message' => 'Recheck the number.']);
        $this->postJson($path.'/decision', $correction)->assertOk()->assertJsonPath('version', 2);
        $this->deliver();
        $this->assertSame('failed', $this->order()->telegram_state);
        $this->assertSame(1, $this->order()->telegram_delivered_revision);
        app(BuyerOrders::class)->submit($this->buyer, $this->orderId, ['transaction_number' => '000127', 'expected_version' => 2], $first);
        $second = $this->proof('000128', true);
        $this->travel(5)->minutes();
        $evidence = ['action' => 'decline', 'expected_version' => 3, 'observed' => [
            'provider' => 'sham_cash_manual', 'receiver_id' => 'wallet', 'number' => '000127', 'amount' => '12.00',
            'currency' => 'USD', 'transferred_at' => '2026-11-29T12:02:00+00:00', 'reference' => self::REFERENCE,
        ]];
        $this->getJson($this->path("?claim=$first&version=1&action=approve"))->assertOk()
            ->assertJsonPath('claims.1.version', 3);
        $this->postJson($path.'/preview', array_replace($evidence, ['expected_version' => 1]))->assertConflict();
        $decision = $this->decision($first, $evidence);
        $result = $this->postJson($path.'/decision', $decision)->assertOk()->assertJsonPath('owned', true)->json();
        $this->postJson($path.'/decision', $decision)->assertExactJson($result);
        $this->assertSame(5, $this->order()->telegram_pending_revision);
        $this->asBuyer();
        $this->getJson('/api/orders/'.$this->orderId)->assertOk()->assertJsonPath('owned', true)->assertJsonPath('refunds.0.remaining', '2.00');

        $this->authenticateOperator();
        // A successful edit whose response was lost can later return "message is not modified".
        $this->postJson($this->path('/telegram/retry'), ['expected_version' => 1])->assertOk();
        $this->deliver();
        $this->assertSame(5, $this->order()->telegram_delivered_revision);
        $this->assertSame('314', $this->order()->telegram_message_id);
        $edited = Http::recorded()[2][0];
        $this->assertStringContainsString('Refund outstanding 2.00 USD', $edited['text']);
        $this->assertSame("Record refund #$first", $edited['reply_markup']['inline_keyboard'][1][0]['text']);

        $refund = ['expected_version' => 4, 'outgoing_number' => '000129', 'amount' => '0.75', 'currency' => 'USD', 'idempotency_key' => (string) Str::uuid()];
        $this->postJson($path.'/refunds', $refund)->assertOk()->assertJsonPath('remaining', '1.25');
        $this->postJson($path.'/refunds', $refund)->assertOk()->assertJsonPath('remaining', '1.25');
        $this->assertSame(6, $this->order()->telegram_pending_revision);
        $this->deliver();
        $partial = Http::recorded()[3][0];
        $this->assertStringContainsString('Refund outstanding 1.25 USD', $partial['text']);
        $this->assertStringEndsWith('&version=5&action=refund', $partial['reply_markup']['inline_keyboard'][1][0]['url']);

        $full = ['outgoing_number' => '000130', 'amount' => '1.25', 'idempotency_key' => (string) Str::uuid()] + $refund;
        $this->postJson($path.'/refunds', $full)->assertConflict();
        $this->postJson($path.'/refunds', ['expected_version' => 5] + $full)->assertOk()->assertJsonPath('remaining', '0.00');
        $this->deliver();
        $last = Http::recorded()[4][0];
        $this->assertSame(314, $last['message_id']);
        $this->assertStringContainsString('Refund complete: 2.00 USD returned', $last['text']);
        $this->assertCount(1, $last['reply_markup']['inline_keyboard']);
        $this->assertStringContainsString("claim=$second", $last['reply_markup']['inline_keyboard'][0][0]['url']);
        $this->assertSame(7, $this->order()->telegram_delivered_revision);
        $this->assertDatabaseCount('case_ownerships', 1);
        $this->assertDatabaseCount('verified_transfers', 1);
        $this->assertDatabaseCount('refund_entries', 2);
    }
}
