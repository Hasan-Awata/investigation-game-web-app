<?php

namespace Tests\Feature;

use App\Models\Choice;
use App\Models\GameCase;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Artisan;
use Tests\Feature\Admin\Concerns\ImportsCaseBundles;
use Tests\Support\CaseBundleFactory;
use Tests\TestCase;

class CasePlayabilityTest extends TestCase
{
    use ImportsCaseBundles;
    use RefreshDatabase {
        refreshDatabase as private refreshIsolatedDatabase;
    }

    public function refreshDatabase(): void
    {
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));
        $this->assertEmpty(config('database.connections.sqlite.url'));
        $this->refreshIsolatedDatabase();
    }

    public function test_zero_xp_players_can_start_join_and_restart_a_case_with_a_legacy_bundle_threshold(): void
    {
        $manifest = CaseBundleFactory::minimalManifest([
            'case' => ['min_player_XP' => 500, 'is_published' => true],
        ]);
        $bundle = CaseBundleFactory::build($manifest);
        try {
            $this->actingAsAdmin();
            $caseId = $this->importBundle($bundle)->assertCreated()->json('case_id');
        } finally {
            unlink($bundle);
        }

        $host = User::factory()->create(['XP' => 0]);
        $guest = User::factory()->create(['XP' => 0]);
        $case = ['case_id' => $caseId];
        $this->app['auth']->forgetGuards();
        $source = $this->withToken($host->createToken('playability-host')->plainTextToken)
            ->postJson('/api/rooms', $case)->assertCreated()->json('room');

        $this->app['auth']->forgetGuards();
        $this->withToken($guest->createToken('playability-guest')->plainTextToken);
        $invite = ['invite_code' => $source['invite_code']];
        $this->postJson('/api/rooms/join', $invite)->assertOk()->assertJsonPath('room.id', $source['id']);
        $replacement = $this->postJson('/api/rooms/restart', $case + $invite)->assertOk()->json('room.id');
        $this->assertNotSame($source['id'], $replacement);
        $this->postJson('/api/rooms/restart', $case + $invite)->assertOk()->assertJsonPath('room.id', $replacement);
    }

    public function test_an_imported_case_can_be_solved_through_its_walkthrough(): void
    {
        $bundle = getenv('CASE_PLAYABILITY_BUNDLE');
        $walkthrough = getenv('CASE_PLAYABILITY_WALKTHROUGH');
        if ($bundle === false && $walkthrough === false) {
            $fixture = CaseBundleFactory::build($this->fixtureManifest());
            try {
                $this->play($fixture, [
                    ['action' => 'inspect', 'index' => 1],
                    ['action' => 'vote', 'index' => 2],
                    ['action' => 'investigate', 'index' => 1],
                ]);
            } finally {
                unlink($fixture);
            }

            return;
        }

        $this->assertNotEmpty($bundle, 'Set CASE_PLAYABILITY_BUNDLE to the case ZIP.');
        $this->assertNotEmpty($walkthrough, 'Set CASE_PLAYABILITY_WALKTHROUGH to the walkthrough JSON.');
        $this->assertFileIsReadable($bundle);
        $this->assertFileIsReadable($walkthrough);
        $steps = json_decode(file_get_contents($walkthrough), true, flags: JSON_THROW_ON_ERROR);
        $this->assertIsArray($steps);
        $this->assertTrue(array_is_list($steps), 'Provide a JSON list of steps.');
        $this->play($bundle, $steps);
    }

    /** @param list<mixed> $steps */
    private function play(string $bundle, array $steps): void
    {
        $this->actingAsAdmin();
        $case = GameCase::findOrFail($this->importBundle($bundle)->assertCreated()->json('case_id'));
        // The test copy is available for play even if the bundle was exported as a draft.
        $case->update(['is_published' => true]);
        $player = User::factory()->create(['XP' => 0]);
        $this->app['auth']->forgetGuards();
        $this->withToken($player->createToken('playability-test')->plainTextToken);
        config(['queue.default' => 'database', 'cache.default' => 'array', 'broadcasting.default' => 'null']);
        $this->freezeTime();

        $roomId = $this->postJson('/api/rooms', ['case_id' => $case->id])->assertCreated()->json('room.id');
        $room = "/api/rooms/{$roomId}";
        $choices = Choice::query()->whereHas('question.level.zone', fn ($zone) => $zone->where('case_id', $case->id))
            ->with('question')->orderBy('id')->get();
        $requests = $case->investigationRequests()->with('requiredEvidences', 'requiredCharacters')->orderBy('id')->get();

        foreach ($steps as $offset => $step) {
            $number = $offset + 1;
            $this->assertIsArray($step, "Step {$number} must be an object.");
            $action = $step['action'] ?? null;
            $index = $step['index'] ?? null;
            $this->assertContains($action, ['inspect', 'vote', 'investigate'], "Invalid action at step {$number}.");
            $this->assertIsInt($index, "Invalid index at step {$number}.");

            if ($action === 'investigate') {
                $request = $this->itemAt($requests, $index, $number);
                $this->postJson("{$room}/investigate", [
                    'request_id' => $request->id,
                    'evidence_ids' => $request->requiredEvidences->modelKeys(),
                    'character_ids' => $request->requiredCharacters->modelKeys(),
                ])->assertOk()->assertJsonPath('status', 'success');

                continue;
            }

            $choice = $this->itemAt($choices, $index, $number);
            if ($action === 'inspect') {
                $this->postJson("{$room}/inspect", ['choice_id' => $choice->id])->assertOk();

                continue;
            }

            $question = $choice->question;
            $activeGroup = $this->getJson($room)->assertOk()->json('room.encounter_groups');
            if (! collect($activeGroup)->contains(fn (array $group) => $group['status'] === 'active' && $group['level_id'] === $question->level_id)) {
                $this->postJson("{$room}/levels/{$question->level_id}/start")->assertCreated();
            }
            $this->postJson("{$room}/questions/{$question->id}/vote", ['choice_id' => $choice->id])->assertOk();
            $this->travel(6)->seconds();
            $this->assertSame(0, Artisan::call('queue:work', ['connection' => 'database', '--stop-when-empty' => true, '--sleep' => 0, '--tries' => 1]));
            $this->assertDatabaseHas('room_question_resolutions', [
                'room_id' => $roomId, 'question_id' => $question->id, 'choice_id' => $choice->id,
            ]);
        }

        $this->postJson("{$room}/suspects/submit", [
            'guilty_character_ids' => $case->characters()->where('is_guilty', true)->pluck('id')->all(),
            'presented_evidence_ids' => $case->evidences()->where('is_vital_for_conviction', true)->pluck('id')->all(),
        ])->assertOk();
        $this->getJson($room)->assertOk()->assertJsonPath('room.status', 'solved');
        $this->assertDatabaseHas('case_user', ['case_id' => $case->id, 'user_id' => $player->id, 'status' => 'solved_perfect']);
        $this->assertSame((int) $case->XP_on_solve, (int) $player->fresh()->XP);
        $this->assertDatabaseCount('failed_jobs', 0);
    }

    /**
     * @template TModel of Model
     *
     * @param  Collection<int, TModel>  $items
     * @return TModel
     */
    private function itemAt(Collection $items, int $index, int $step): Model
    {
        $this->assertGreaterThanOrEqual(1, $index, "Invalid index at step {$step}.");
        $item = $items->get($index - 1);
        $this->assertNotNull($item, "No item {$index} at step {$step}.");

        return $item;
    }

    private function fixtureManifest(): array
    {
        $manifest = CaseBundleFactory::characterManifest([
            'characters' => [
                ['is_guilty' => true, 'background' => 'Works at the records desk.'],
                ['ref_id' => 'suspect', 'zone_ref' => 'zone_interview', 'name' => 'Suspect', 'statement' => 'I took the envelope.', 'is_guilty' => true],
            ],
        ]);
        $manifest['evidences'] = [
            ['ref_id' => 'clue', 'title' => 'Clue', 'evidence_type' => 'image'],
            ['ref_id' => 'proof', 'title' => 'Proof', 'evidence_type' => 'image', 'is_vital_for_conviction' => true],
        ];
        $manifest['investigation_requests'] = [[
            'ref_id' => 'request', 'request_type' => 'search_warrant',
            'required_evidence_refs' => ['clue'], 'required_character_refs' => ['suspect'],
            'unlocks_evidence_ref' => 'proof',
        ]];
        $manifest['zones'][0]['levels'] = [
            [
                'ref_id' => 'scene', 'title' => 'Scene', 'details' => 'Search the scene.',
                'order_index' => 1, 'is_initial' => true, 'presentation_type' => 'location',
                'nodes' => [['text' => 'Search', 'choices' => [[
                    'text' => '10,10|Search', 'outcomes' => [
                        'unlock_evidence_refs' => ['clue'],
                        'unlock_levels_refs' => ['interview'],
                        'character_updates' => [['ref_id' => 'witness', 'status' => 'deceased']],
                    ],
                ]]]],
            ],
        ];
        $manifest['zones'][] = [
            'ref_id' => 'zone_interview', 'title' => 'Interview Office', 'order_index' => 2,
            'levels' => [[
                'ref_id' => 'interview', 'title' => 'Interview', 'details' => 'Question the witness.',
                'order_index' => 1, 'presentation_type' => 'interrogation',
                'nodes' => [['text' => 'What happened?', 'choices' => [[
                    'text' => 'Identify the suspect', 'outcomes' => ['character_updates' => [['ref_id' => 'suspect', 'is_unlocked' => true]]],
                ]]]],
            ]],
        ];

        return $manifest;
    }
}
