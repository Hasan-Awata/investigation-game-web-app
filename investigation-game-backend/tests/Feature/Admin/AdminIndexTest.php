<?php

namespace Tests\Feature\Admin;

use App\Models\Choice;
use App\Models\GameCase;
use App\Models\Level;
use App\Models\Question;
use App\Models\Zone;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

class AdminIndexTest extends TestCase
{
    use ActsAsAdmin;
    use RefreshDatabase;

    public function test_admin_authoring_reads_are_scoped_and_flat(): void
    {
        $this->actingAsAdmin();

        $case = GameCase::create([
            'title' => 'Graph Case',
            'story' => 'Story',
            'XP_on_solve' => 100,
        ]);

        $zone = Zone::create(['case_id' => $case->id, 'title' => 'Precinct', 'order_index' => 1]);

        $level = Level::create([
            'zone_id' => $zone->id,
            'title' => 'Interview',
            'details' => 'Details',
            'order_index' => 1,
            'is_initial' => true,
            'presentation_type' => 'interrogation',
        ]);

        $question = Question::create(['level_id' => $level->id, 'text' => 'Where were you?']);
        Choice::create(['question_id' => $question->id, 'text' => 'Press the alibi']);

        $response = $this->getJson('/api/admin/cases')->assertOk();

        $response->assertJsonMissingPath('cases.0.zones')->assertJsonPath('next_cursor', null);
        $this->getJson("/api/admin/cases/{$case->id}/zones")->assertOk()
            ->assertJsonPath('zones.0.id', $zone->id)->assertJsonMissingPath('zones.0.levels');
        $this->getJson("/api/admin/zones/{$zone->id}/levels")->assertOk()
            ->assertJsonPath('levels.0.id', $level->id)->assertJsonMissingPath('levels.0.questions');
        $this->getJson("/api/admin/levels/{$level->id}/questions")->assertOk()
            ->assertJsonPath('questions.0.id', $question->id)->assertJsonMissingPath('questions.0.choices');
        $this->getJson("/api/admin/levels/{$level->id}/choices")->assertOk()
            ->assertJsonPath('choices.0.text', 'Press the alibi')->assertJsonPath('next_cursor', null);
    }
}
