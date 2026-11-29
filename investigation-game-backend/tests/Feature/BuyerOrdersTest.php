<?php

namespace Tests\Feature;

use App\Models\GameCase;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

final class BuyerOrdersTest extends TestCase
{
    use RefreshDatabase;

    public function test_quote_recovery_late_proof_correction_and_reply(): void
    {
        $this->freezeTime();
        $this->actingAs(User::factory()->create());
        $case = GameCase::create(['title' => 'Checkout', 'story' => 'Fixture', 'XP_on_solve' => 1, 'price_usd_cents' => 350, 'is_published' => true]);
        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => 'sample', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        $body = ['case_id' => $case->id];
        $this->getJson('/api/cases/'.$case->id)->assertJsonPath('case.purchase_action', 'buy');
        $id = $this->postJson('/api/orders', $body)->assertOk()->json('order_id');
        $url = '/api/orders/'.$id;
        $this->postJson('/api/orders', $body)->assertJsonPath('order_id', $id);
        $this->postJson('/api/orders', $body + ['price' => 1])->assertUnprocessable();
        $this->getJson('/api/cases/'.$case->id)->assertJsonPath('case.order_id', $id)->assertJsonPath('case.purchase_action', 'view_payment');
        $this->get($url.'/qr')->assertOk();
        config(['payments.active_receiver_version' => 'v2', 'payments.receivers.v2' => ['id' => 'next', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        $this->get($url.'/qr')->assertOk();
        $this->getJson('/api/orders?cursor=invalid')->assertUnprocessable();
        $this->travel(31)->minutes();
        $case->update(['price_usd_cents' => 425]);
        $this->getJson($url)->assertJsonPath('state', 'expired')->assertJsonPath('amount', '3.50');
        $replace = $body + ['replace_order_id' => $id];
        $new = $this->postJson('/api/orders', $replace)->assertOk()->json('order_id');
        $this->assertNotSame($id, $new);
        $this->postJson('/api/orders', $replace)->assertJsonPath('order_id', $new);
        config(['payments.enabled' => false]);
        $case->update(['is_published' => false]);
        $this->getJson('/api/cases/'.$case->id)->assertNotFound();
        $this->getJson('/api/orders/'.$new)->assertJsonPath('can_pay', false);
        $this->get('/api/orders/'.$new.'/qr')->assertNotFound();
        $this->postJson($url.'/claims', ['transaction_number' => ' '])->assertUnprocessable();
        $this->postJson($url.'/claims', ['transaction_number' => ' ٠۰1 '])->assertOk();
        $deadline = now()->addHours(2)->toDateTimeString();
        $this->travel(1)->minutes();
        $this->postJson($url.'/claims', ['transaction_number' => '001'])->assertOk();
        $this->getJson($url)->assertJsonPath('state', 'under_review')->assertJsonPath('claims.0.due_at', $deadline)->assertJsonCount(1, 'claims');
        $this->postJson('/api/orders', $body)->assertJsonPath('order_id', $id);
        $claim = DB::table('transfer_claims')->first();
        DB::table('transfer_claims')->where('id', $claim->id)->update(['state' => 'needs_correction']);
        $correction = $url.'/claims/'.$claim->id.'/corrections';
        $change = ['expected_version' => 1, 'transaction_number' => '002', 'request_id' => (string) Str::uuid()];
        $this->postJson($correction, $change)->assertOk();
        $this->postJson($correction, $change)->assertOk();
        $this->postJson($correction, ['request_id' => (string) Str::uuid()] + $change)->assertConflict();
        $this->postJson($url.'/claims', ['transaction_number' => '001'])->assertOk();
        $this->assertDatabaseCount('transfer_claims', 1);
        $this->postJson($url.'/claims', ['transaction_number' => '003'])->assertConflict();
        $this->postJson($url.'/claims', ['transaction_number' => '003', 'additional_transfer' => true])->assertOk();
        $reply = ['message' => 'Please review.', 'request_id' => (string) Str::uuid()];
        $this->postJson($url.'/messages', $reply)->assertOk();
        $this->postJson($url.'/messages', $reply)->assertOk();
        $this->assertSame(1, DB::table('purchase_history')->where('action', 'player_reply')->count());
        $this->actingAs(User::factory()->create());
        $this->getJson('/api/orders')->assertJsonCount(0, 'orders');
        $this->getJson($url.'/history?before=5')->assertNotFound();
        $this->getJson($url)->assertNotFound();
        $this->getJson($url.'/qr')->assertNotFound();
        $this->postJson($correction, $change)->assertNotFound();
        $this->postJson($url.'/messages', $reply)->assertNotFound();
        $this->postJson($url.'/claims', ['transaction_number' => '002'])->assertNotFound();
        foreach (['verified_transfers', 'case_ownerships', 'refund_entries'] as $table) {
            $this->assertDatabaseCount($table, 0);
        }
    }

    public function test_distinct_buyers_may_submit_the_same_unverified_number(): void
    {
        $case = GameCase::create(['title' => 'Shared', 'story' => 'Fixture', 'XP_on_solve' => 1, 'price_usd_cents' => 800, 'is_published' => true]);
        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => 'sample', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        foreach (User::factory()->count(2)->create() as $buyer) {
            $this->actingAs($buyer);
            $id = $this->postJson('/api/orders', ['case_id' => $case->id])->assertOk()->json('order_id');
            $this->postJson('/api/orders/'.$id.'/claims', ['transaction_number' => '0001'])->assertOk();
            $this->getJson('/api/orders')->assertJsonCount(1, 'orders')->assertJsonPath('orders.0.id', $id);
            $this->getJson('/api/orders/'.$id)->assertJsonCount(1, 'claims')->assertJsonPath('state', 'under_review');
        }
        $this->assertDatabaseCount('purchase_orders', 2);
        $this->assertDatabaseCount('transfer_claims', 2);
        $this->assertDatabaseCount('verified_transfers', 0);
        DB::table('case_ownerships')->insert(['order_id' => $id, 'buyer_id' => $buyer->id, 'case_id' => $case->id, 'granted_at' => now()]);
        $this->postJson('/api/orders', ['case_id' => $case->id])->assertJsonPath('owned', true);
        $this->getJson('/api/cases/'.$case->id)->assertJsonPath('case.purchase_action', 'play');
    }
}
