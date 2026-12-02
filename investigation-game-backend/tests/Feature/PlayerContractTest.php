<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Events\EncounterGroupUpdated;
use App\Events\ItemsUnlocked;
use App\Events\LevelTransitioned;
use App\Models\GameCase;
use App\Models\User;
use App\Services\EncounterGroupService;
use App\Services\GameRoomService;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Queue;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

final class PlayerContractTest extends TestCase
{
    use ActsAsAdmin, RefreshDatabase;

    public function test_nullable_evidence_survives_laravel_authoring_and_player_serialization(): void
    {
        $metadata = json_decode(file_get_contents(base_path('../investigation-game-frontend/src/services/fixtures/nullable-evidence.json')), true, flags: JSON_THROW_ON_ERROR);
        $case = GameCase::create(['title' => 'Nullable evidence', 'story' => 'Fixture', 'XP_on_solve' => 10]);
        $this->actingAsAdmin();
        foreach (['paper' => 'forensic', 'testimony' => 'testimony'] as $key => $type) {
            $this->postJson('/api/admin/evidences', [
                'case_id' => $case->id, 'title' => $key, 'evidence_type' => $type, 'metadata' => $metadata[$key],
                'is_initial' => true, 'is_vital_for_conviction' => true, 'store_locally' => true,
            ])->assertCreated()->assertJsonPath('evidence.metadata', $metadata[$key]);
        }
        $this->getJson("/api/admin/cases/{$case->id}/evidences")->assertOk()
            ->assertJsonPath('evidences.0.metadata', $metadata['paper'])
            ->assertJsonPath('evidences.1.metadata', $metadata['testimony']);

        $player = User::factory()->create();
        $room = app(GameRoomService::class)->createRoom($case, $player)->value;
        $this->app['auth']->forgetGuards();
        $this->withToken($player->createToken('fixture')->plainTextToken)
            ->getJson("/api/rooms/{$room->id}")->assertOk()
            ->assertJsonPath('room.accumulated_evidences.0.metadata', $metadata['paper'])
            ->assertJsonPath('room.accumulated_evidences.1.metadata', $metadata['testimony']);
        $event = (new ItemsUnlocked($room, $case->evidences()->get()))->broadcastWith();
        $this->assertSame(array_values($metadata), array_column($event['unlocked_evidences'], 'metadata'));
    }

    public function test_location_and_encounter_broadcast_only_final_visible_character_changes(): void
    {
        Event::fake([ItemsUnlocked::class]);
        Queue::fake();
        $player = User::factory()->create();
        $case = GameCase::create(['title' => 'Character visibility', 'story' => 'Fixture', 'XP_on_solve' => 10]);
        $zone = $case->zones()->create(['title' => 'Zone', 'order_index' => 1]);
        $location = $zone->levels()->create(['title' => 'Scene', 'details' => 'Fixture', 'order_index' => 1, 'is_initial' => true, 'presentation_type' => 'location']);
        $encounter = $zone->levels()->create(['title' => 'Interview', 'details' => 'Fixture', 'order_index' => 2, 'is_initial' => true, 'presentation_type' => 'interrogation']);
        $hidden = $case->characters()->create(['zone_id' => $zone->id, 'name' => 'Hidden', 'statement' => 'I heard the bell.', 'default_status' => 'available']);
        $annex = $case->zones()->create(['title' => 'Annex', 'order_index' => 2]);
        $annexLevel = $annex->levels()->create(['title' => 'Annex door', 'details' => 'Fixture', 'order_index' => 1, 'is_initial' => false, 'presentation_type' => 'location']);
        $ordinary = $case->characters()->create(['zone_id' => $annex->id, 'name' => 'Guard', 'statement' => 'I locked the door.']);
        $evidence = $case->evidences()->create(['title' => 'Photo', 'evidence_type' => 'image', 'is_vital_for_conviction' => true]);
        $scene = $location->questions()->create(['text' => 'Scene']);
        $mark = $scene->choices()->create(['text' => '10,20 | Mark', 'outcomes' => [
            'character_updates' => [['id' => $hidden->id, 'status' => 'deceased']],
            'unlock_evidence' => [$evidence->id],
        ]]);
        $change = $scene->choices()->create(['text' => '50,60 | Change', 'outcomes' => [
            'character_updates' => [['id' => $hidden->id, 'status' => 'fled']],
        ]]);
        $question = $encounter->questions()->create(['text' => 'Question']);
        $answer = $question->choices()->create(['text' => 'Reveal', 'outcomes' => [
            'character_updates' => [['id' => $hidden->id, 'is_unlocked' => true]],
            'unlock_levels' => [$annexLevel->id],
        ]]);
        $room = app(GameRoomService::class)->createRoom($case, $player)->value;
        $this->withToken($player->createToken('fixture')->plainTextToken);
        $this->postJson("/api/rooms/{$room->id}/inspect", ['choice_id' => $mark->id])->assertOk();
        Event::assertDispatched(ItemsUnlocked::class, function (ItemsUnlocked $event) use ($evidence) {
            $payload = $event->broadcastWith();

            return $payload['character_updates'] === [] && ! isset($payload['refresh_characters'])
                && array_column($payload['unlocked_evidences'], 'id') === [$evidence->id];
        });
        $this->assertDatabaseHas('room_characters', ['room_id' => $room->id, 'character_id' => $hidden->id, 'is_unlocked' => false, 'status' => 'deceased']);
        $this->getJson("/api/rooms/{$room->id}")->assertOk()->assertJsonPath('room.accumulated_characters', []);

        $service = app(EncounterGroupService::class);
        $group = $service->start($room, $encounter, $player)->value;
        $service->vote($room, $question, $answer->id, $player);
        $group->refresh();
        $this->travel(6)->seconds();
        $service->finalize($group, $question->id, $group->finalizes_at->toISOString());
        $reveal = Event::dispatched(ItemsUnlocked::class)->last()[0];
        $this->assertSame([['id' => $hidden->id, 'status' => 'deceased', 'is_unlocked' => true]], $reveal->broadcastWith()['character_updates']);
        $this->assertSame([['id' => $annexLevel->id]], $reveal->broadcastWith()['unlocked_levels']);
        $this->getJson("/api/rooms/{$room->id}")->assertOk()
            ->assertJsonPath('room.accumulated_characters.0.current_status', 'deceased')
            ->assertJsonPath('room.accumulated_characters.1.id', $ordinary->id);

        $this->postJson("/api/rooms/{$room->id}/inspect", ['choice_id' => $change->id])->assertOk();
        $visibleEvent = Event::dispatched(ItemsUnlocked::class)->last()[0]->broadcastWith();
        $this->assertSame([['id' => $hidden->id, 'status' => 'fled']], $visibleEvent['character_updates']);
        $this->getJson("/api/rooms/{$room->id}")->assertOk()->assertJsonPath('room.accumulated_characters.0.current_status', 'fled');

        $this->assertDatabaseHas('room_characters', ['room_id' => $room->id, 'character_id' => $hidden->id, 'is_unlocked' => true]);
    }

    public function test_player_http_and_event_payloads_match_the_frontend_fixture(): void
    {
        $this->travelTo(now()->setDate(2026, 1, 2)->setTime(12, 0));
        $host = User::factory()->create(['username' => 'fixture-host', 'name' => 'Fixture Host', 'email' => 'host@example.test', 'XP' => 0]);
        $outsider = User::factory()->create();
        $case = GameCase::create(['title' => 'Fixture Case', 'story' => 'Synthetic story', 'XP_on_solve' => 10, 'is_published' => true]);
        $zone = $case->zones()->create(['title' => 'Fixture Zone', 'order_index' => 1]);
        $level = $zone->levels()->create(['title' => 'Interview', 'details' => 'Synthetic level', 'order_index' => 1, 'is_initial' => true, 'presentation_type' => 'interrogation']);
        $question = $level->questions()->create(['text' => 'Fixture question', 'order_index' => 1]);
        $choice = $question->choices()->create(['text' => 'Fixture choice', 'outcomes' => ['trust_loss' => 10]]);
        $evidence = $case->evidences()->create(['title' => 'Fixture photo', 'evidence_type' => 'image', 'is_initial' => true, 'is_vital_for_conviction' => true])->refresh();
        $case->characters()->create(['zone_id' => $zone->id, 'name' => 'Fixture suspect', 'statement' => 'I arrived at nine.', 'is_guilty' => true, 'charge' => 'murder', 'default_status' => 'available']);

        $this->getJson('/api/cases')->assertUnauthorized();
        $this->withToken($host->createToken('contract-test')->plainTextToken);
        $discovery = $this->getJson('/api/cases')->assertOk()->assertJsonPath('cases.0.active_room_invite_code', null)->json();
        $this->postJson('/api/rooms', ['case_id' => 0])->assertUnprocessable();
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;
        $room->update(['invite_code' => 'FIX123']);
        $acknowledgement = $this->postJson('/api/rooms/join', ['invite_code' => 'FIX123'])->assertOk()->json();
        $encounter = $this->postJson("/api/rooms/{$room->id}/levels/{$level->id}/start")->assertCreated()->json();
        $active = $this->getJson("/api/rooms/{$room->id}")->assertOk()
            ->assertJsonMissingPath('room.users.0.user.email')
            ->assertJsonMissingPath('room.accumulated_evidences.0.is_vital_for_conviction')
            ->assertJsonMissingPath('room.accumulated_characters.0.is_guilty')
            ->assertJsonMissingPath('room.game_case.zones.0.levels.0.questions.0.choices.0.outcomes')
            ->json();

        $group = $room->encounterGroups()->findOrFail($encounter['group']['id']);
        $groupEvent = (new EncounterGroupUpdated($group))->broadcastWith();
        $this->assertSame($active['room']['encounter_groups'][0]['current_question_id'], $groupEvent['current_question_id']);
        $this->assertSame($active['room']['encounter_groups'][0]['tally'], $groupEvent['tally']);
        $unlock = (new ItemsUnlocked($room, new Collection([$evidence])))->broadcastWith();
        $this->assertArrayNotHasKey('is_vital_for_conviction', $unlock['unlocked_evidences'][0]);

        $vote = $this->postJson("/api/rooms/{$room->id}/questions/{$question->id}/vote", ['choice_id' => $choice->id])->assertOk()->json();
        $this->travel(1)->minutes();
        $verdict = $this->postJson("/api/rooms/{$room->id}/suspects/submit", ['guilty_character_ids' => []])->assertOk()->json();
        // Recover a terminal result without its optional broadcast message.
        $stats = [
            'failure_reason' => 'failed_trust', 'time_taken' => '1 minute', 'xp_gained' => 0, 'xp_awards' => [$host->id => 0],
            'max_xp' => 10, 'suspects_caught' => 0, 'total_guilty' => 1, 'innocents_accused' => 0,
        ];
        $room->update(['status' => 'failed', 'management_trust' => 0, 'final_stats' => $stats]);
        $terminal = $this->getJson("/api/rooms/{$room->id}")->assertOk()->json();
        $transition = (new LevelTransitioned($room, null, $stats))->broadcastWith();
        $this->assertSame($terminal['room']['final_stats'], $transition['stats']);

        $this->app['auth']->forgetGuards();
        $this->withToken($outsider->createToken('outsider-test')->plainTextToken)
            ->getJson("/api/rooms/{$room->id}")->assertForbidden()->assertJsonMissingPath('room');

        $payloads = [
            'discovery' => $discovery, 'acknowledgement' => $acknowledgement, 'encounter' => $encounter,
            'active' => $active, 'groupEvent' => $groupEvent, 'unlock' => $unlock,
            'vote' => $vote, 'verdict' => $verdict, 'terminal' => $terminal, 'transition' => $transition,
        ];
        $path = base_path('../investigation-game-frontend/src/services/fixtures/player-contract.json');
        $json = json_encode($payloads, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
        $this->assertJsonStringEqualsJsonFile($path, $json);
    }

    public function test_admin_multipart_authoring_round_trips_through_the_frontend_fixture(): void
    {
        $this->travelTo(now()->setDate(2026, 1, 2)->setTime(12, 0));
        $case = GameCase::create(['title' => 'Authoring Fixture', 'story' => 'Synthetic story', 'XP_on_solve' => 10, 'is_published' => false]);
        $zone = $case->zones()->create(['title' => 'Fixture Zone', 'order_index' => 1]);
        $level = $zone->levels()->create(['title' => 'Interview', 'details' => 'Synthetic level', 'order_index' => 1, 'presentation_type' => 'interrogation']);
        $question = $level->questions()->create(['text' => 'Next question', 'order_index' => 2]);
        $evidence = $case->evidences()->create(['title' => 'Photo', 'evidence_type' => 'image', 'is_vital_for_conviction' => true]);
        $character = $case->characters()->create([
            'zone_id' => $zone->id, 'name' => 'Fixture suspect', 'statement' => "I arrived at nine.\n\nكان الباب مفتوحًا.",
            'default_status' => 'fled', 'is_guilty' => true, 'charge' => 'murder',
        ]);

        $this->getJson('/api/admin/cases')->assertUnauthorized();
        $this->actingAsAdmin();
        $authored = $this->post('/api/admin/questions', [
            'level_id' => (string) $level->id,
            'text' => 'Fixture question',
            'store_locally' => '0',
            'choices' => [[
                'text' => 'Continue',
                'requirements' => ['required_evidence' => [(string) $evidence->id]],
                'outcomes' => [
                    'next_question_id' => (string) $question->id,
                    'trust_loss' => '5',
                    'character_updates' => [['id' => (string) $character->id, 'is_unlocked' => '1']],
                ],
            ]],
        ], ['Accept' => 'application/json'])->assertCreated()->json();

        $catalog = $this->getJson('/api/admin/cases')->assertOk()->assertJsonMissingPath('cases.0.zones')->json();
        $evidences = $this->getJson("/api/admin/cases/{$case->id}/evidences")->assertOk()
            ->assertJsonPath('evidences.0.is_vital_for_conviction', true)->json();
        $characters = $this->getJson("/api/admin/cases/{$case->id}/characters")->assertOk()
            ->assertJsonPath('characters.0.default_status', 'fled')->assertJsonPath('characters.0.is_guilty', true)->json();
        $questions = $this->getJson("/api/admin/levels/{$level->id}/questions")->assertOk()->json();
        $choices = $this->getJson("/api/admin/levels/{$level->id}/choices")->assertOk()
            ->assertJsonPath('choices.0.outcomes.next_question_id', $question->id)->json();
        $path = base_path('../investigation-game-frontend/src/services/fixtures/admin-contract.json');
        $json = json_encode(compact('authored', 'catalog', 'evidences', 'characters', 'questions', 'choices'), JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
        $this->assertJsonStringEqualsJsonFile($path, $json);
    }

    public function test_admin_question_rejects_malformed_choice_payloads_before_writing(): void
    {
        $case = GameCase::create(['title' => 'Authoring Validation', 'story' => 'Synthetic story', 'XP_on_solve' => 10]);
        $zone = $case->zones()->create(['title' => 'Fixture Zone', 'order_index' => 1]);
        $level = $zone->levels()->create(['title' => 'Interview', 'details' => 'Synthetic level', 'order_index' => 1]);
        $this->actingAsAdmin();
        $base = ['level_id' => $level->id, 'text' => 'Question', 'store_locally' => '0'];

        $this->postJson('/api/admin/questions', [...$base, 'choices' => 'invalid'])
            ->assertUnprocessable()->assertJsonValidationErrors('choices');
        $this->postJson('/api/admin/questions', [...$base, 'choices' => [[
            'text' => 'Continue',
            'outcomes' => ['next_question_id' => ['invalid'], 'character_updates' => [['id' => 1, 'is_unlocked' => 'invalid']]],
        ]]])->assertUnprocessable()->assertJsonValidationErrors([
            'choices.0.outcomes.next_question_id',
            'choices.0.outcomes.character_updates.0.is_unlocked',
        ]);
        $this->assertSame(0, $level->questions()->count());
    }
}
