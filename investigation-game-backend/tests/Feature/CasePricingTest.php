<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

final class CasePricingTest extends TestCase
{
    use ActsAsAdmin, RefreshDatabase;

    public function test_guarded_price_updates_validate_exact_cents_and_distinguish_clear_from_omission(): void
    {
        $this->actingAsAdmin();
        $data = ['story' => 'Fixture', 'min_player_XP' => 0, 'XP_on_solve' => 1, 'rating_stars' => 2,
            'age_rating' => 'All', 'estimated_playtime' => '10 min', 'difficulty' => 'Easy', 'author_name' => 'Test',
            'is_published' => true, 'store_locally' => true];
        $data['title'] = 'Pricing fixture';
        $id = $this->postJson('/api/admin/cases', $data)->assertCreated()->json('case.id');
        $path = "/api/admin/cases/{$id}";
        $this->assertDatabaseHas('cases', ['id' => $id, 'price_usd_cents' => null]);
        foreach (['0' => 0, '3.5' => 350, '42949672.95' => 4294967295] as $price => $expected) {
            $this->putJson($path, $data + ['price_usd' => (string) $price])->assertOk()->assertJsonPath('case.price_usd_cents', $expected);
        }
        foreach (['-1', '1e2', '0.001', '42949672.96'] as $invalid) {
            $this->putJson($path, $data + ['price_usd' => $invalid])->assertUnprocessable()->assertJsonValidationErrors('price_usd');
            $this->assertDatabaseHas('cases', ['id' => $id, 'price_usd_cents' => 4294967295]);
        }
        $this->putJson($path, $data)->assertOk()->assertJsonPath('case.price_usd_cents', 4294967295);
        $this->putJson($path, $data + ['price_usd' => ''])->assertOk()->assertJsonPath('case.price_usd_cents', null);
        $this->travel(20)->minutes();
        $this->putJson($path, $data + ['price_usd' => '8'])->assertStatus(428);
        $this->withHeader('X-Admin-Grant', '')->putJson($path, $data + ['price_usd' => '8'])->assertStatus(428);
        $this->assertDatabaseHas('cases', ['id' => $id, 'price_usd_cents' => null]);
    }
}
