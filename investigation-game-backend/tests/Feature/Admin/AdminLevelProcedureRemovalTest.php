<?php

namespace Tests\Feature\Admin;

use App\Models\GameCase;
use App\Models\Level;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

class AdminLevelProcedureRemovalTest extends TestCase
{
    use ActsAsAdmin;
    use RefreshDatabase;

    public function test_removed_gate_is_rejected_on_level_store_and_update(): void
    {
        $this->actingAsAdmin();
        $case = GameCase::create(['title' => 'Location Case', 'story' => 'Story', 'XP_on_solve' => 100]);
        $zone = $case->zones()->create(['title' => 'Records Office', 'order_index' => 1]);
        $procedure = $case->investigationRequests()->create(['request_type' => 'search_warrant']);
        $payload = [
            'zone_id' => $zone->id,
            'title' => 'Records Desk',
            'details' => 'Inspect the records.',
            'order_index' => 1,
            'is_initial' => true,
            'presentation_type' => 'location',
            'store_locally' => true,
        ];
        $retiredValues = [$procedure->id, null, ''];

        foreach ($retiredValues as $value) {
            $this->postJson('/api/admin/levels', $payload + ['required_request_id' => $value])
                ->assertUnprocessable()->assertJsonValidationErrors('required_request_id');
            $this->assertDatabaseCount('levels', 0);
        }

        $levelId = $this->postJson('/api/admin/levels', $payload)->assertCreated()
            ->assertJsonPath('level.title', $payload['title'])->json('level.id');
        $level = Level::findOrFail($levelId);
        $this->assertNull($level->required_request_id);

        $level->update(['required_request_id' => $procedure->id]);
        $original = $level->getRawOriginal();
        $payload['title'] = 'Archive Desk';

        foreach ($retiredValues as $value) {
            $this->putJson("/api/admin/levels/{$levelId}", $payload + ['required_request_id' => $value])
                ->assertUnprocessable()->assertJsonValidationErrors('required_request_id');
            $this->assertSame($original, $level->fresh()->getRawOriginal());
        }

        $this->putJson("/api/admin/levels/{$levelId}", $payload)->assertOk()
            ->assertJsonPath('level.title', $payload['title']);
        $this->assertDatabaseHas('levels', [
            'id' => $levelId,
            'title' => $payload['title'],
            'required_request_id' => $procedure->id,
        ]);
    }
}
