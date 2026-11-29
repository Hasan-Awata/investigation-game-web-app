<?php

namespace Tests\Feature;

use App\Models\GameCase;
use App\Models\User;
use App\Services\Payments\CaseQuoteService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

final class CaseQuoteTest extends TestCase
{
    use ActsAsAdmin, RefreshDatabase;

    public function test_two_case_quotes_survive_repricing_and_receiver_rotation(): void
    {
        $this->freezeTime();
        $this->actingAsAdmin();
        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => 'fixture', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        $data = ['story' => 'Fixture', 'min_player_XP' => 0, 'XP_on_solve' => 1, 'rating_stars' => 2,
            'age_rating' => 'All', 'estimated_playtime' => '10 min', 'difficulty' => 'Easy', 'author_name' => 'Test',
            'is_published' => true, 'store_locally' => true];
        $first = $this->postJson('/api/admin/cases', $data + ['title' => 'First', 'price_usd' => '3.50'])->assertCreated()->json('case.id');
        $second = $this->postJson('/api/admin/cases', $data + ['title' => 'Second', 'price_usd' => '8.00'])->assertCreated()->json('case.id');
        $buyer = User::factory()->create();
        $service = app(CaseQuoteService::class);
        $original = $service->issue($buyer, $first);
        $other = $service->issue($buyer, $second);
        $this->putJson("/api/admin/cases/{$first}", $data + ['title' => 'First', 'price_usd' => '4.25'])->assertOk();
        $this->assertDatabaseHas('cases', ['id' => $second, 'price_usd_cents' => 800]);
        config(['payments.active_receiver_version' => 'v2', 'payments.receivers.v2' => ['id' => 'fixture', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        $fresh = $service->issue(User::factory()->create(), $first);
        $this->assertSame('4.25', $fresh->amount);
        $this->assertSame('3.50', $service->read($buyer, $original->id)->amount);
        $this->assertSame('8.00', $service->read($buyer, $other->id)->amount);
        $this->assertEquals($original->issuedAt->modify('+30 minutes'), $original->expiresAt);
        $this->assertDatabaseHas('purchase_orders', ['id' => $original->id, 'receiver_version' => 'v1']);
        $this->assertDatabaseHas('purchase_orders', ['id' => $fresh->id, 'receiver_version' => 'v2']);
    }

    public function test_ineligible_quotes_leave_no_order_or_history(): void
    {
        $buyer = User::factory()->create();
        $case = GameCase::create(['title' => 'Synthetic', 'story' => 'Fixture', 'XP_on_solve' => 1]);
        foreach ([
            [false, true, 350, __DIR__.'/../Fixtures/test-wallet.png'], [true, false, 350, __DIR__.'/../Fixtures/test-wallet.png'],
            [true, true, 0, __DIR__.'/../Fixtures/test-wallet.png'], [true, true, null, __DIR__.'/../Fixtures/test-wallet.png'], [true, true, 350, ''],
        ] as [$enabled, $published, $price, $qr]) {
            config(['payments.enabled' => $enabled, 'payments.receivers.v1' => ['id' => 'fixture', 'qr_path' => $qr]]);
            $case->update(['is_published' => $published, 'price_usd_cents' => $price]);
            try {
                app(CaseQuoteService::class)->issue($buyer, $case->id);
                $this->fail('Expected quote rejection');
            } catch (\DomainException) {
                $this->assertDatabaseCount('purchase_orders', 0);
                $this->assertDatabaseCount('purchase_history', 0);
            }
        }
    }

    public function test_missing_receiver_identity_rejects_quote(): void
    {
        $buyer = User::factory()->create();
        $case = GameCase::create(['title' => 'Fixture', 'story' => 'Fixture', 'XP_on_solve' => 1, 'is_published' => true, 'price_usd_cents' => 800]);
        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => ' ', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        $this->expectException(\DomainException::class);
        app(CaseQuoteService::class)->issue($buyer, $case->id);
    }

    public function test_failed_history_write_rolls_back_quote(): void
    {
        $buyer = User::factory()->create();
        $case = GameCase::create(['title' => 'Rollback', 'story' => 'Fixture', 'XP_on_solve' => 1, 'price_usd_cents' => 1, 'is_published' => true]);
        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => 'fixture', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        DB::listen(function ($query): void {
            if (str_starts_with($query->sql, 'insert') && str_contains($query->sql, 'purchase_history')) {
                throw new \RuntimeException('Synthetic failure');
            }
        });
        try {
            app(CaseQuoteService::class)->issue($buyer, $case->id);
            $this->fail('Expected history write to fail.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('Synthetic failure', $exception->getMessage());
        }
        $this->assertDatabaseCount('purchase_orders', 0);
        $this->assertDatabaseCount('purchase_history', 0);
    }
}
