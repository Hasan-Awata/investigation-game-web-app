<?php

namespace Tests\Feature\Admin;

use App\Models\GameCase;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

final class PaymentReviewTest extends TestCase
{
    use RefreshDatabase;

    private User $operator;

    private User $buyer;

    private GameCase $case;

    private string $token;

    private int $tokenId;

    private string $grant;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(now('UTC')->setDate(2026, 11, 29)->setTime(12, 0));
        $this->buyer = User::factory()->create();
        $this->operator = User::factory()->create(['is_admin' => true]);
        $this->case = GameCase::create(['title' => 'Synthetic investigation', 'story' => 'Fixture', 'is_published' => true,
            'XP_on_solve' => 1, 'price_usd_cents' => 1000]);
        config(['payments.operator_id' => (string) $this->operator->id, 'payments.enabled' => false]);
        $token = $this->operator->createToken('synthetic operator');
        $this->token = $token->plainTextToken;
        $this->tokenId = $token->accessToken->id;
        $this->grant = str_repeat('a', 64);
        DB::table('admin_grants')->insert(['token_id' => $this->tokenId, 'digest' => hash('sha256', $this->grant), 'expires_at' => now()->addHours(5)]);
    }

    private function asOperator(): self
    {
        $this->app['auth']->forgetGuards();

        return $this->withToken($this->token)->withHeader('X-Admin-Grant', $this->grant);
    }

    private function asBuyer(?User $buyer = null): self
    {
        $this->app['auth']->forgetGuards();

        return $this->withoutToken()->withoutHeader('X-Admin-Grant')->actingAs($buyer ?? $this->buyer);
    }

    private function order(?User $buyer = null, string $receiverVersion = 'v1', ?int $price = null): string
    {
        $id = (string) Str::ulid();
        DB::table('purchase_orders')->insert(['id' => $id, 'buyer_id' => ($buyer ?? $this->buyer)->id, 'case_id' => $this->case->id,
            'reference' => Str::upper(Str::random(16)), 'provider' => 'sham_cash_manual', 'receiver_id' => 'wallet-01',
            'receiver_version' => $receiverVersion, 'quoted_usd_cents' => $price ?? 1000, 'issued_at' => now(), 'expires_at' => now()->addMinutes(30)]);

        return $id;
    }

    private function claim(string $order, string $number = '000123', string $state = 'under_review'): int
    {
        return DB::table('transfer_claims')->insertGetId(['order_id' => $order, 'submitted_number' => $number,
            'submitted_at' => now(), 'due_at' => now()->addHours(2), 'state' => $state, 'version' => 1]);
    }

    private function evidence(string $order, string $amount = '10.00', string $currency = 'USD', array $fields = []): array
    {
        return ['action' => $amount === '10.00' && $currency === 'USD' ? 'approve' : 'decline', 'expected_version' => 1, 'observed' => $fields + [
            'provider' => 'sham_cash_manual', 'receiver_id' => 'wallet-01', 'number' => '٠۰0123', 'currency' => $currency,
            'amount' => $amount, 'transferred_at' => '2026-11-29T15:28:00+03:00',
            'reference' => DB::table('purchase_orders')->where('id', $order)->value('reference'),
        ]];
    }

    private function path(string $order, ?int $claim = null): string
    {
        return '/api/admin/payments/'.$order.($claim === null ? '' : '/claims/'.$claim);
    }

    private function command(string $path, array $evidence): array
    {
        $preview = $this->postJson($path.'/preview', $evidence)->assertOk();

        return $evidence + ['confirmation' => $preview->json('confirmation'), 'request_id' => (string) Str::uuid()];
    }

    private function refund(string $path, string $amount, string $number, string $currency = 'USD', ?string $key = null): TestResponse
    {
        return $this->postJson($path.'/refunds', ['amount' => $amount, 'currency' => $currency, 'outgoing_number' => $number,
            'idempotency_key' => $key ?? (string) Str::uuid()]);
    }

    public function test_quote_uses_wallet_time_across_rotation_and_price_changes_and_replays_a_committed_decision(): void
    {
        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => 'wallet-01', 'qr_path' => __DIR__.'/../../Fixtures/test-wallet.png']]);
        $order = $this->asBuyer()->postJson('/api/orders', ['case_id' => $this->case->id])->assertOk()->json('order_id');
        $this->travel(45)->minutes();
        $this->case->update(['price_usd_cents' => 1400]);
        config(['payments.enabled' => false, 'payments.active_receiver_version' => 'v2',
            'payments.receivers.v2' => ['id' => 'wallet-01', 'qr_path' => __DIR__.'/../../Fixtures/test-wallet.png']]);
        $this->postJson('/api/orders/'.$order.'/claims', ['transaction_number' => '٠۰۰123'])->assertOk();
        $claim = DB::table('transfer_claims')->where('order_id', $order)->firstOrFail();
        $this->assertSame('2026-11-29 14:45:00', $claim->due_at);
        $path = $this->path($order, $claim->id);

        $this->asOperator();
        $this->getJson('/api/admin/payments')->assertOk()->assertJsonPath('items.0.due_at', '2026-11-29T14:45:00+00:00');
        $this->getJson($this->path($order).'?claim='.$claim->id.'&action=approve')
            ->assertOk()->assertHeader('Cache-Control', 'no-store, private')->assertJsonPath('receiver_version', 'v1');
        $evidence = $this->evidence($order);
        $preview = $this->postJson($path.'/preview', $evidence)->assertOk()->assertJsonPath('settlement_price', '10.00')
            ->assertJsonPath('owned', true)->assertJsonPath('refund', '0.00')->assertJsonPath('current_price', '14.00');
        $this->assertDatabaseCount('verified_transfers', 0);
        $this->assertDatabaseCount('case_ownerships', 0);
        $body = $evidence + ['confirmation' => $preview->json('confirmation'), 'request_id' => (string) Str::uuid()];
        $decision = $this->postJson($path.'/decision', $body)->assertOk()->assertJsonPath('version', 2)->json();
        $this->postJson($path.'/decision', $body)->assertExactJson($decision);
        $this->postJson($path.'/decision', ['request_id' => (string) Str::uuid()] + $body)->assertConflict();
        $this->postJson($path.'/decision', ['message' => 'Different command'] + $body)->assertConflict();
        $this->assertDatabaseCount('case_ownerships', 1);
        $this->assertDatabaseCount('verified_transfers', 1);
        $this->assertDatabaseHas('verified_transfers', ['verified_number' => '000123', 'transferred_at' => '2026-11-29 12:28:00', 'settlement_basis' => 'quoted']);
        $this->assertDatabaseHas('purchase_history', ['action' => 'decision_approved', 'actor_id' => $this->operator->id, 'claim_version' => 2]);
        $this->assertDatabaseCount('purchase_history', 3);
        $this->getJson('/api/admin/payments?view=settled')->assertOk()->assertJsonPath('items.0.order_id', $order)->assertJsonCount(1, 'items');
        $this->getJson($this->path($order))->assertOk()->assertJsonPath('history.0.observation.reference', $evidence['observed']['reference'])
            ->assertJsonPath('history.0.observation.transferred_at', '2026-11-29T12:28:00+00:00');
        $this->asBuyer()->getJson('/api/orders/'.$order)->assertOk()->assertJsonPath('state', 'purchased')->assertJsonPath('owned', true)
            ->assertJsonPath('claims.0.version', 2)->assertJsonCount(0, 'refunds')
            ->assertJsonMissingPath('history.0.internal_details')->assertJsonMissingPath('history.0.observation');
    }

    public function test_sales_pause_preserves_independent_orders_and_the_financial_workflow(): void
    {
        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => 'wallet-01', 'qr_path' => __DIR__.'/../../Fixtures/test-wallet.png']]);
        $pricedCase = fn (int $price) => GameCase::create(['title' => "Synthetic case $price", 'story' => 'Fixture',
            'is_published' => true, 'XP_on_solve' => 1, 'price_usd_cents' => $price]);
        $pendingCase = $pricedCase(800);
        $unpaidCase = $pricedCase(350);
        $newCase = $pricedCase(425);
        $this->asBuyer();
        [$refundOrder, $pendingOrder, $unpaidOrder] = array_map(
            fn (GameCase $case) => '/api/orders/'.$this->postJson('/api/orders', ['case_id' => $case->id])->assertOk()->json('order_id'),
            [$this->case, $pendingCase, $unpaidCase],
        );
        $this->getJson($refundOrder)->assertJsonPath('amount', '10.00');
        $this->getJson($pendingOrder)->assertJsonPath('amount', '8.00');
        $this->getJson($unpaidOrder)->assertJsonPath('amount', '3.50')->assertJsonPath('can_pay', true);
        $this->get($unpaidOrder.'/qr')->assertOk();
        $this->postJson($refundOrder.'/claims', ['transaction_number' => '000123'])->assertOk();
        $this->postJson($pendingOrder.'/claims', ['transaction_number' => '000124'])->assertOk();
        $refundId = basename($refundOrder);
        $pendingId = basename($pendingOrder);
        $refundClaim = DB::table('transfer_claims')->where('order_id', $refundId)->value('id');
        $pendingClaim = DB::table('transfer_claims')->where('order_id', $pendingId)->value('id');
        $refundPath = $this->path($refundId, $refundClaim);
        $pendingPath = $this->path($pendingId, $pendingClaim);
        $this->travel(29)->minutes();
        $this->asOperator();
        $this->postJson($refundPath.'/decision', $this->command($refundPath, $this->evidence($refundId, '12.00')))
            ->assertOk()->assertJsonPath('refund', '2.00');

        config(['payments.enabled' => false]);
        $this->asBuyer();
        $this->postJson('/api/orders', ['case_id' => $newCase->id])->assertUnprocessable();
        $this->getJson($unpaidOrder)->assertJsonPath('can_pay', false);
        $this->get($unpaidOrder.'/qr')->assertNotFound();
        $this->travel(2)->minutes();
        $this->postJson($unpaidOrder.'/claims', ['transaction_number' => '000125'])->assertOk();
        $this->getJson($unpaidOrder)->assertJsonPath('state', 'under_review');
        $this->postJson('/api/rooms', ['case_id' => $this->case->id])->assertCreated();
        $this->postJson('/api/rooms', ['case_id' => $pendingCase->id])->assertForbidden()->assertJsonPath('error', 'PURCHASE_REQUIRED');
        $this->getJson('/api/admin/cases/'.$this->case->id.'/export')->assertForbidden();
        $this->getJson('/api/admin/case-media/'.$this->case->id.'/publisher-fixture')->assertForbidden();

        $this->asOperator();
        $this->getJson('/api/admin/payments?view=refunds')->assertJsonPath('items.0.remaining', '2.00');
        $correction = $this->command($pendingPath, ['action' => 'needs_correction', 'expected_version' => 1, 'message' => 'Check the number.']);
        $this->postJson($pendingPath.'/decision', $correction)->assertOk();
        $this->asBuyer();
        $this->postJson($pendingOrder.'/claims/'.$pendingClaim.'/corrections', ['expected_version' => 2,
            'transaction_number' => '000126', 'request_id' => (string) Str::uuid()])->assertOk();
        $this->postJson($pendingOrder.'/messages', ['message' => 'Corrected.', 'request_id' => (string) Str::uuid()])->assertOk();

        $this->asOperator();
        $this->postJson($this->path($pendingId).'/messages', ['message' => 'Reviewing.', 'request_id' => (string) Str::uuid()])->assertOk();
        $approval = ['action' => 'approve', 'expected_version' => 3] + $this->evidence($pendingId, '8.00', fields: ['number' => '000126']);
        $this->postJson($pendingPath.'/decision', $this->command($pendingPath, $approval))->assertOk()->assertJsonPath('owned', true);
        $this->refund($refundPath, '2.00', '000127')->assertOk()->assertJsonPath('remaining', '0.00');

        $this->asBuyer();
        $this->getJson('/api/orders')->assertJsonCount(3, 'orders');
        $this->getJson($refundOrder)->assertJsonPath('owned', true)->assertJsonPath('refunds.0.returned', '2.00')->assertJsonPath('refunds.0.remaining', '0.00');
        $this->getJson($pendingOrder)->assertJsonPath('owned', true)->assertJsonCount(0, 'refunds');
        $this->getJson($unpaidOrder)->assertJsonPath('owned', false);
        $this->assertDatabaseCount('case_ownerships', 2);
        $this->assertDatabaseCount('refund_entries', 1);
    }

    public static function amounts(): array
    {
        return [
            'overpayment' => ['12.00', 'USD', 'approved', true, '2.00'],
            'underpayment' => ['9.99', 'USD', 'declined', false, '9.99'],
            'other currency' => ['12000', 'SYP', 'declined', false, '12000'],
        ];
    }

    #[DataProvider('amounts')]
    public function test_mismatch_calculation_and_reloaded_balance(string $amount, string $currency, string $state, bool $owned, string $remaining): void
    {
        $order = $this->order();
        $claim = $this->claim($order);
        $path = $this->path($order, $claim);
        $this->travel(45)->minutes();
        $this->asOperator();
        $command = $this->command($path, $this->evidence($order, $amount, $currency));
        $this->postJson($path.'/decision', $command)->assertOk()->assertJsonPath('state', $state)
            ->assertJsonPath('owned', $owned)->assertJsonPath('refund', $remaining)->assertJsonPath('currency', $currency);
        $this->getJson('/api/admin/payments?view=refunds')->assertOk()->assertJsonPath('items.0.claim_id', $claim)
            ->assertJsonPath('items.0.remaining', $remaining);
        $this->getJson($this->path($order))->assertOk()->assertJsonPath('claims.0.transfer.remaining', $remaining)
            ->assertJsonPath('claims.0.transfer.currency', $currency);
        $this->asBuyer()->getJson('/api/orders/'.$order)->assertOk()->assertJsonPath('owned', $owned)
            ->assertJsonPath('state', $owned ? 'purchased' : $state)->assertJsonPath('refunds.0.remaining', $remaining)
            ->assertJsonPath('refunds.0.currency', $currency)->assertJsonPath('history.0.action', 'decision_'.$state);
        $this->assertDatabaseCount('case_ownerships', (int) $owned);
        $this->assertDatabaseCount('verified_transfers', 1);
    }

    public function test_late_repricing_requires_explicit_agreement_and_stale_preview_is_rejected(): void
    {
        $order = $this->order();
        $claim = $this->claim($order);
        $path = $this->path($order, $claim);
        $this->travel(45)->minutes();
        $evidence = $this->evidence($order, '12.00', 'USD', ['transferred_at' => '2026-11-29T12:35:00+00:00']);
        $this->asOperator();
        $unchanged = $this->command($path, $evidence);
        $this->postJson($path.'/preview', $evidence)->assertJsonPath('settlement_price', '10.00');
        $this->case->update(['price_usd_cents' => 1500]);
        $this->postJson($path.'/preview', $evidence)->assertOk()->assertJsonPath('requires_agreement', true)
            ->assertJsonPath('quoted_price', '10.00')->assertJsonPath('current_price', '15.00');
        $this->postJson($path.'/decision', $unchanged)->assertConflict();
        $this->postJson($path.'/decision', $this->command($path, $evidence))->assertUnprocessable();
        $this->postJson($path.'/preview', $evidence + ['agreed_usd_cents' => 1100])->assertUnprocessable();
        $agreement = $evidence + ['agreed_usd_cents' => 1100, 'agreement_reason' => 'Agreed with buyer in the order thread.'];
        $command = $this->command($path, $agreement);
        $this->case->update(['price_usd_cents' => 1600]);
        $this->postJson($path.'/decision', $command)->assertConflict();
        $this->assertDatabaseCount('verified_transfers', 0);
        $this->postJson($path.'/decision', $this->command($path, $agreement))->assertOk()->assertJsonPath('refund', '1.00');
        $this->assertDatabaseHas('verified_transfers', ['settlement_basis' => 'late_agreement', 'settlement_usd_cents' => 1100,
            'exception_reason' => $agreement['agreement_reason']]);
    }

    public function test_correction_and_private_review_do_not_reserve_money_and_replies_are_plain_text(): void
    {
        $order = $this->order();
        $claim = $this->claim($order);
        $this->travel(45)->minutes();
        $path = $this->path($order, $claim);
        $this->asOperator();
        foreach ([['reference' => null], ['disputed' => true]] as $fields) {
            $this->postJson($path.'/preview', $this->evidence($order, fields: $fields))->assertOk()
                ->assertJsonPath('finding', 'private_review')->assertJsonPath('refund', null);
        }
        $this->postJson($path.'/preview', $this->evidence($order, fields: ['receiver_id' => 'another-wallet']))->assertOk()
            ->assertJsonPath('finding', 'correction');
        $typo = $this->evidence($order, fields: ['number' => '123']);
        $outcome = $this->command($path, $typo + ['message' => 'Confirm all digits.']);
        $this->postJson($path.'/decision', $outcome)->assertOk()->assertJsonPath('state', 'needs_correction');
        $this->postJson($path.'/decision', ['request_id' => (string) Str::uuid()] + $outcome)->assertConflict();
        $message = ['message' => '<strong>Check the reference.</strong>', 'request_id' => (string) Str::uuid()];
        $this->postJson($this->path($order).'/messages', $message)->assertOk();
        $this->postJson($this->path($order).'/messages', $message)->assertOk();
        $this->postJson($this->path($order).'/messages', ['message' => 'Changed'] + $message)->assertConflict();
        $this->asBuyer()->getJson('/api/orders/'.$order)->assertJsonPath('claims.0.reason', 'Confirm all digits.')
            ->assertJsonPath('history.0.player_message', $message['message'])->assertJsonPath('history.1.action', 'decision_needs_correction');
        $this->postJson('/api/orders/'.$order.'/claims/'.$claim.'/corrections', [
            'transaction_number' => '000124', 'request_id' => (string) Str::uuid(), 'expected_version' => 2,
        ])->assertOk();
        $this->asOperator()->postJson($path.'/decision', $outcome)->assertOk()->assertJsonPath('version', 2);
        $this->postJson($path.'/preview', $typo)->assertConflict();
        $correction = ['action' => 'needs_correction', 'expected_version' => 3, 'message' => 'Please include the complete number.'];
        $this->postJson($path.'/decision', $this->command($path, $correction))->assertOk()
            ->assertJsonPath('state', 'needs_correction')->assertJsonPath('version', 4);
        $this->assertDatabaseCount('verified_transfers', 0);
        $this->assertDatabaseCount('case_ownerships', 0);
    }

    public function test_competing_number_same_buyer_replay_and_independent_old_order_refunds(): void
    {
        $old = $this->order();
        $oldClaim = $this->claim($old, '000124');
        $rivalBuyer = User::factory()->create();
        $rival = $this->order($rivalBuyer);
        $rivalClaim = $this->claim($rival);
        $this->travel(31)->minutes();
        $new = $this->order(receiverVersion: 'v2');
        $newClaim = $this->claim($new);
        $sameBuyerDuplicate = $this->claim($old);
        $this->travel(14)->minutes();

        $this->asOperator();
        $newPath = $this->path($new, $newClaim);
        $response = $this->evidence($new, '12.00', fields: ['transferred_at' => '2026-11-29T12:32:00+00:00']);
        $rivalPath = $this->path($rival, $rivalClaim);
        $rivalEvidence = $this->evidence($rival);
        $preRace = $this->command($rivalPath, $rivalEvidence);
        $this->postJson($newPath.'/decision', $this->command($newPath, $response))->assertOk()->assertJsonPath('refund', '2.00');
        $this->postJson($rivalPath.'/decision', $preRace)->assertConflict();
        $this->postJson($rivalPath.'/decision', $this->command($rivalPath, $rivalEvidence))->assertOk()
            ->assertJsonPath('finding', 'private_review')->assertJsonPath('refund', null)->assertJsonPath('state', 'under_review');

        $pr = $this->path($old, $sameBuyerDuplicate);
        $this->postJson($pr.'/decision', $this->command($pr, $this->evidence($old, '12.00')))->assertOk()
            ->assertJsonPath('finding', 'already_recorded')->assertJsonPath('refund', null);
        $oldPath = $this->path($old, $oldClaim);
        $extra = $this->evidence($old, '11.50', fields: ['number' => '000124']);
        $this->postJson($oldPath.'/decision', $this->command($oldPath, $extra))->assertOk()->assertJsonPath('finding', 'extra_transfer')
            ->assertJsonPath('refund', '11.50')->assertJsonPath('owned', true);

        $key = (string) Str::uuid();
        $record = $this->refund($newPath, '0.75', '٠01', key: $key)->assertOk()->assertJsonPath('remaining', '1.25')->json();
        $this->refund($newPath, '0.75', '001', key: $key)->assertExactJson($record);
        $this->refund($newPath, '1.00', '001', key: $key)->assertConflict();
        $this->refund($newPath, '0.75', '001', 'SYP', $key)->assertConflict();
        $this->refund($newPath, '0', '002')->assertUnprocessable();
        $this->refund($newPath, '1.251', '002')->assertUnprocessable();
        $this->refund($newPath, '1.26', '002')->assertUnprocessable();
        $this->refund($newPath, '1.25', '002', 'SYP')->assertUnprocessable();
        $this->refund($oldPath, '2.00', '001')->assertConflict();
        $this->refund($oldPath, '2.00', '003')->assertOk()->assertJsonPath('remaining', '9.50');
        $this->refund($newPath, '1.25', '002')->assertOk()->assertJsonPath('remaining', '0.00');

        $this->getJson('/api/admin/payments?view=refunds')->assertOk()->assertJsonCount(1, 'items')
            ->assertJsonPath('items.0.claim_id', $oldClaim)->assertJsonPath('items.0.remaining', '9.50');
        $this->getJson($this->path($old).'?claim='.$oldClaim)->assertOk()->assertJsonPath('claims.1.transfer.remaining', '9.50');
        $this->asBuyer()->getJson('/api/orders/'.$old)->assertOk()->assertJsonPath('refunds.0.remaining', '9.50')->assertJsonPath('refunds.0.returned', '2.00');
        $this->getJson('/api/orders/'.$new)->assertOk()->assertJsonPath('refunds.0.remaining', '0.00')->assertJsonPath('refunds.0.returned', '2.00');
        $this->asBuyer($rivalBuyer)->getJson('/api/orders/'.$rival)->assertOk()->assertJsonPath('state', 'under_review')->assertJsonPath('owned', false)
            ->assertJsonCount(0, 'refunds')->assertJsonMissingPath('history.0.internal_details');
        $this->assertDatabaseCount('case_ownerships', 1);
        $this->assertDatabaseHas('case_ownerships', ['order_id' => $new]);
        $this->assertDatabaseCount('verified_transfers', 2);
        $this->assertDatabaseCount('refund_entries', 3);
        $this->assertSame(3, DB::table('purchase_history')->where('action', 'refund_recorded')->count());
    }

    public function test_guard_and_order_boundaries_apply_to_every_action(): void
    {
        $order = $this->order();
        $otherClaim = $this->claim($this->order());
        $paths = ['/api/admin/payments', $this->path($order), ...array_map(fn ($suffix) => $this->path($order, $otherClaim).$suffix,
            ['/preview', '/decision', '/refunds']), $this->path($order).'/messages'];
        $request = fn ($path, $index) => $index < 2 ? $this->getJson($path) : $this->postJson($path);
        foreach ($paths as $index => $path) {
            $request($path, $index)->assertUnauthorized()->assertHeader('Cache-Control', 'no-store, private');
        }
        $this->app['auth']->forgetGuards();
        $this->withToken($this->token);
        foreach ($paths as $index => $path) {
            $request($path, $index)->assertStatus(428)->assertHeader('Cache-Control', 'no-store, private');
        }
        $this->asOperator();
        DB::table('admin_grants')->where('token_id', $this->tokenId)->update(['expires_at' => now()]);
        $this->getJson($paths[0])->assertStatus(428);
        DB::table('admin_grants')->where('token_id', $this->tokenId)->update(['expires_at' => now()->addHour()]);
        foreach ([null, $this->buyer->id] as $operator) {
            config(['payments.operator_id' => $operator]);
            foreach ($paths as $index => $path) {
                $request($path, $index)->assertForbidden()->assertHeader('Cache-Control', 'no-store, private');
            }
        }
        config(['payments.operator_id' => $this->operator->id]);
        $this->operator->forceFill(['is_admin' => false])->save();
        $this->asOperator()->getJson($paths[0])->assertForbidden();
        $this->operator->forceFill(['is_admin' => true])->save();
        DB::table('admin_grants')->insert(['token_id' => $this->tokenId, 'digest' => hash('sha256', $this->grant), 'expires_at' => now()->addHour()]);
        $otherToken = $this->operator->createToken('different token');
        $this->asOperator()->withToken($otherToken->plainTextToken)->getJson($paths[0])->assertStatus(428);
        $this->asOperator()->getJson($this->path($order).'?claim='.$otherClaim)->assertNotFound();
        $evidence = $this->evidence($order);
        $this->postJson($paths[2], $evidence)->assertNotFound();
        $this->postJson($paths[3], $evidence + ['confirmation' => str_repeat('0', 64), 'request_id' => (string) Str::uuid()])->assertNotFound();
        $this->refund($this->path($order, $otherClaim), '1.00', '001')->assertNotFound();
        $this->assertDatabaseCount('purchase_history', 0);
    }

    public function test_failed_ownership_insert_rolls_back_verified_transfer_and_history(): void
    {
        $order = $this->order();
        $claim = $this->claim($order);
        $path = $this->path($order, $claim);
        $this->travel(45)->minutes();
        $this->asOperator();
        $body = $this->command($path, $this->evidence($order));
        DB::unprepared("CREATE TEMP TRIGGER fail_grant BEFORE INSERT ON case_ownerships BEGIN SELECT RAISE(ABORT, 'simulated failure'); END");
        try {
            $this->postJson($path.'/decision', $body)->assertInternalServerError();
            $this->assertDatabaseCount('verified_transfers', 0);
            $this->assertDatabaseCount('case_ownerships', 0);
            $this->assertDatabaseCount('purchase_history', 0);
            $this->assertDatabaseHas('transfer_claims', ['id' => $claim, 'version' => 1, 'state' => 'under_review']);
        } finally {
            DB::unprepared('DROP TRIGGER fail_grant');
        }
        $this->postJson($path.'/decision', $body)->assertOk()->assertJsonPath('owned', true);
    }

    public function test_pending_cursor_uses_deadline_then_claim_id_even_when_first_page_changes(): void
    {
        $order = $this->order();
        $claims = [];
        for ($i = 0; $i < 22; $i++) {
            $claims[] = $this->claim($order, '000'.$i);
        }
        $this->travel(3)->hours();
        $this->asOperator();
        $first = $this->getJson('/api/admin/payments')->assertOk()->assertJsonCount(20, 'items')->assertJsonPath('items.0.overdue', true)->json();
        $this->assertSame(array_slice($claims, 0, 20), array_column($first['items'], 'claim_id'));
        DB::table('transfer_claims')->where('id', $claims[0])->update(['state' => 'needs_correction']);
        $this->getJson('/api/admin/payments?cursor='.urlencode($first['next_cursor']))->assertOk()
            ->assertJsonPath('items.0.claim_id', $claims[20])->assertJsonPath('items.1.claim_id', $claims[21])
            ->assertJsonPath('next_cursor', null);
        $this->getJson('/api/admin/payments?cursor=invalid')->assertUnprocessable();
    }
}
