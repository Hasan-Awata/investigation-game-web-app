<?php

namespace Tests\Feature;

use App\Models\GameCase;
use App\Services\Payments\CaseQuoteService;
use App\Services\Payments\TransferBalance;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

final class PurchaseStorageTest extends TestCase
{
    use ActsAsAdmin, RefreshDatabase;

    private function assertConstraint(callable $write): void
    {
        try {
            DB::transaction($write);
            $this->fail('Expected a database constraint to reject the write.');
        } catch (QueryException $exception) {
            $this->assertSame('23000', (string) $exception->getCode());
        }
    }

    public function test_claims_transfers_ownership_and_refund_constraints(): void
    {
        $buyer = $this->actingAsAdmin();
        $case = GameCase::create(['title' => 'Fixture', 'story' => 'Fixture', 'XP_on_solve' => 1, 'price_usd_cents' => 350, 'is_published' => true]);
        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => 'fixture', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        $order = app(CaseQuoteService::class)->issue($buyer, $case->id);
        $claim = ['order_id' => $order->id, 'submitted_number' => '0001', 'state' => 'under_review',
            'version' => 1, 'submitted_at' => now(), 'due_at' => now()->addHours(2)];
        $first = DB::table('transfer_claims')->insertGetId($claim);
        $second = DB::table('transfer_claims')->insertGetId($claim);
        $observed = ['verified_number' => '0001', 'provider' => 'sham_cash_manual', 'receiver_id' => 'fixture',
            'amount_minor' => 12500, 'currency' => 'SYP', 'scale' => 0, 'transferred_at' => now(),
            'settlement_basis' => 'wrong_currency', 'refund_due_minor' => 12500];
        $transfer = DB::table('verified_transfers')->insertGetId(['claim_id' => $first] + $observed);
        $this->assertConstraint(fn () => DB::table('verified_transfers')->insert(['claim_id' => $second] + $observed));
        DB::table('verified_transfers')->insert(['claim_id' => $second, 'verified_number' => '0002'] + $observed);

        config(['payments.active_receiver_version' => 'v2', 'payments.receivers.v2' => config('payments.receivers.v1')]);
        $rotated = app(CaseQuoteService::class)->issue($buyer, $case->id);
        $third = DB::table('transfer_claims')->insertGetId(['order_id' => $rotated->id] + $claim);
        $this->assertConstraint(fn () => DB::table('verified_transfers')->insert(['claim_id' => $third] + $observed));

        $ownership = ['order_id' => $order->id, 'buyer_id' => $buyer->id, 'case_id' => $case->id, 'granted_at' => now()];
        DB::table('case_ownerships')->insert($ownership);
        $this->assertConstraint(fn () => DB::table('case_ownerships')->insert($ownership));
        $this->assertConstraint(fn () => DB::table('case_ownerships')->insert(['buyer_id' => $buyer->id + 1] + $ownership));

        $refund = ['verified_transfer_id' => $transfer, 'amount_minor' => 2000, 'currency' => 'SYP', 'scale' => 0,
            'provider' => 'sham_cash_manual', 'sending_wallet' => 'fixture', 'outgoing_number' => '0003',
            'operator_id' => $buyer->id, 'recorded_at' => now(), 'idempotency_key' => 'first'];
        DB::table('refund_entries')->insert($refund);
        $this->assertConstraint(fn () => DB::table('refund_entries')->insert(['idempotency_key' => 'second'] + $refund));
        $this->assertConstraint(fn () => DB::table('refund_entries')->insert(['outgoing_number' => '0004'] + $refund));
        $balance = TransferBalance::read($transfer);
        $this->assertSame('10500', $balance->remaining);
        $this->assertSame('SYP', $balance->currency);
        $this->deleteJson("/api/admin/cases/{$case->id}")->assertConflict();
        $this->artisan('app:reset-game-data', ['--confirm' => DB::connection()->getDatabaseName()])->assertFailed();
        $this->assertDatabaseHas('cases', ['id' => $case->id]);
        $this->assertDatabaseCount('purchase_history', 2);
    }
}
