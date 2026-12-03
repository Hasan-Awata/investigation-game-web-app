<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Events\ItemsUnlocked;
use App\Events\LevelTransitioned;
use App\Events\LocationInspected;
use App\Events\ManagementTrustChanged;
use App\Events\RequestFiled;
use App\Models\GameCase;
use App\Models\User;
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

    public function test_inspections_broadcast_only_final_visible_character_changes(): void
    {
        Event::fake([ItemsUnlocked::class]);
        Queue::fake();
        $player = User::factory()->create();
        $case = GameCase::create(['title' => 'Character visibility', 'story' => 'Fixture', 'XP_on_solve' => 10]);
        $zone = $case->zones()->create(['title' => 'Zone', 'order_index' => 1]);
        $location = $zone->levels()->create(['title' => 'Scene', 'details' => 'Fixture', 'order_index' => 1, 'is_initial' => true, 'presentation_type' => 'location']);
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
        $answer = $scene->choices()->create(['text' => '30,40 | Reveal', 'outcomes' => [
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

        $this->postJson("/api/rooms/{$room->id}/inspect", ['choice_id' => $answer->id])->assertOk();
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
        Event::fake([LocationInspected::class, ItemsUnlocked::class, RequestFiled::class, ManagementTrustChanged::class, LevelTransitioned::class]);
        $this->travelTo(now()->setDate(2026, 1, 2)->setTime(12, 0));
        $host = User::factory()->create(['username' => 'fixture-host', 'name' => 'Fixture Host', 'email' => 'host@example.test', 'XP' => 0]);
        $outsider = User::factory()->create();
        $case = GameCase::create(['title' => 'Fixture Case', 'story' => 'Synthetic story', 'XP_on_solve' => 10, 'is_published' => true]);
        $zone = $case->zones()->create(['title' => 'Fixture Zone', 'order_index' => 1]);
        $level = $zone->levels()->create(['title' => 'Records Office', 'details' => 'Synthetic level', 'order_index' => 1, 'is_initial' => true, 'presentation_type' => 'location']);
        $question = $level->questions()->create(['text' => 'Front desk', 'order_index' => 1]);
        $nextQuestion = $level->questions()->create(['text' => 'Storage alcove', 'order_index' => 2]);
        $evidence = $case->evidences()->create(['title' => 'Fixture photo', 'evidence_type' => 'image', 'is_initial' => true]);
        $proof = $case->evidences()->create(['title' => 'Fixture proof', 'evidence_type' => 'image', 'is_vital_for_conviction' => true]);
        $withheld = $case->evidences()->create(['title' => 'Unreleased evidence', 'evidence_type' => 'image']);
        $character = $case->characters()->create(['zone_id' => $zone->id, 'name' => 'Fixture suspect', 'statement' => 'I arrived at nine.', 'is_guilty' => true, 'charge' => 'murder', 'default_status' => 'available']);
        $choice = $question->choices()->create(['text' => '10,20 | Open the alcove']);
        $hidden = $nextQuestion->choices()->create([
            'text' => '35,40 | Check the cabinet',
            'requirements' => ['required_evidence' => [$evidence->id]],
        ]);
        $choice->update(['outcomes' => [
            'next_question_id' => $nextQuestion->id,
            'unlock_location_points' => [$hidden->id],
        ]]);
        $request = $case->investigationRequests()->create([
            'request_type' => 'search_warrant', 'unlocks_evidence_id' => $proof->id,
        ]);
        $request->requiredEvidences()->attach($evidence->id);
        $request->requiredCharacters()->attach($character->id);

        $this->getJson('/api/cases')->assertUnauthorized();
        $this->withToken($host->createToken('contract-test')->plainTextToken);
        $discovery = $this->getJson('/api/cases')->assertOk()->assertJsonPath('cases.0.active_room_invite_code', null)->json();
        $this->postJson('/api/rooms', ['case_id' => 0])->assertUnprocessable();
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;
        $room->update(['invite_code' => 'FIX123']);
        $url = "/api/rooms/{$room->id}";
        $acknowledgement = $this->postJson('/api/rooms/join', ['invite_code' => 'FIX123'])->assertOk()->json();
        $area = 'room.game_case.zones.0.levels.0.questions';
        $active = $this->getJson($url)->assertOk()
            ->assertJsonMissingPath('room.users.0.user.email')
            ->assertJsonMissingPath('room.accumulated_evidences.0.is_vital_for_conviction')
            ->assertJsonMissingPath('room.accumulated_characters.0.is_guilty')
            ->assertJsonMissingPath('room.accumulated_characters.0.charge')
            ->assertJsonMissingPath("{$area}.0.choices.0.outcomes")
            ->assertJsonMissingPath('room.procedural_requests.0.required_evidence_refs')
            ->assertJsonMissingPath('room.procedural_requests.0.required_character_refs')
            ->assertJsonCount(1, 'room.accumulated_evidences')
            ->assertJsonCount(1, $area)
            ->assertJsonPath("{$area}.0.choices.0.next_question_id", null)
            ->json();

        $this->postJson("{$url}/inspect", ['choice_id' => $hidden->id])->assertForbidden();
        $inspection = $this->postJson("{$url}/inspect", ['choice_id' => $choice->id])
            ->assertOk()->assertJsonPath('duplicate', false)->json();
        $inspectionEvent = Event::dispatched(LocationInspected::class)->sole()[0]->broadcastWith();
        $pointUnlock = Event::dispatched(ItemsUnlocked::class)->sole()[0]->broadcastWith();
        $this->getJson($url)->assertOk()
            ->assertJsonPath("{$area}.0.choices.0.next_question_id", $nextQuestion->id)
            ->assertJsonPath("{$area}.1.choices.0.id", $hidden->id);

        $approval = $this->postJson("{$url}/investigate", [
            'request_id' => $request->id, 'evidence_ids' => [$evidence->id], 'character_ids' => [$character->id],
        ])->assertOk()->assertJsonPath('status', 'success')
            ->assertJsonMissingPath('unlocked_evidence.0.is_vital_for_conviction')->json();
        $requestEvent = Event::dispatched(RequestFiled::class)->sole()[0]->broadcastWith();
        $unlock = Event::dispatched(ItemsUnlocked::class)->last()[0]->broadcastWith();
        $this->assertSame([$proof->id], array_column($unlock['unlocked_evidences'], 'id'));
        $this->assertArrayNotHasKey('is_vital_for_conviction', $unlock['unlocked_evidences'][0]);
        $this->assertSame($request->id, $requestEvent['request_id']);

        $this->travel(1)->minutes();
        $verdict = $this->postJson("{$url}/suspects/submit", ['guilty_character_ids' => []])
            ->assertOk()->assertJsonPath('status', 'failed')->json();
        $trust = Event::dispatched(ManagementTrustChanged::class)->sole()[0]->broadcastWith();
        $this->assertSame($verdict['management_trust'], $trust['management_trust']);
        for ($attempt = 0; $attempt < 3; $attempt++) {
            $this->postJson("{$url}/suspects/submit", ['guilty_character_ids' => []])->assertOk()
                ->assertJsonPath('status', $attempt === 2 ? 'failed_final' : 'failed');
        }
        $terminal = $this->getJson($url)->assertOk()->assertJsonPath('room.status', 'failed')->json();
        $transition = Event::dispatched(LevelTransitioned::class)->sole()[0]->broadcastWith();
        $this->assertSame($terminal['room']['final_stats'], $transition['stats']);
        $this->assertNull($transition['message']);
        $this->assertSame(['status' => 'failed'], $transition['room_patch']);
        $this->assertNotContains($withheld->id, array_column($terminal['room']['accumulated_evidences'], 'id'));

        $this->app['auth']->forgetGuards();
        $this->withToken($outsider->createToken('outsider-test')->plainTextToken)
            ->getJson($url)->assertForbidden()->assertJsonMissingPath('room');

        $payloads = [
            'discovery' => $discovery, 'acknowledgement' => $acknowledgement, 'active' => $active,
            'inspection' => $inspection, 'inspectionEvent' => $inspectionEvent, 'pointUnlock' => $pointUnlock,
            'approval' => $approval, 'requestEvent' => $requestEvent, 'unlock' => $unlock,
            'verdict' => $verdict, 'trust' => $trust, 'terminal' => $terminal, 'transition' => $transition,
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
        $level = $zone->levels()->create(['title' => 'Records Office', 'details' => 'Synthetic level', 'order_index' => 1, 'presentation_type' => 'location']);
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
                'text' => '10,20 | Continue',
                'requirements' => ['required_evidence' => [(string) $evidence->id]],
                'outcomes' => [
                    'next_question_id' => (string) $question->id,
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
        $level = $zone->levels()->create(['title' => 'Records Office', 'details' => 'Synthetic level', 'order_index' => 1]);
        $this->actingAsAdmin();
        $base = ['level_id' => $level->id, 'text' => 'Question', 'store_locally' => '0'];

        $this->postJson('/api/admin/questions', [...$base, 'choices' => 'invalid'])
            ->assertUnprocessable()->assertJsonValidationErrors('choices');
        $this->postJson('/api/admin/questions', [...$base, 'choices' => [[
            'text' => '10,20 | Continue',
            'outcomes' => ['next_question_id' => ['invalid'], 'character_updates' => [['id' => 1, 'is_unlocked' => 'invalid']]],
        ]]])->assertUnprocessable()->assertJsonValidationErrors([
            'choices.0.outcomes.next_question_id',
            'choices.0.outcomes.character_updates.0.is_unlocked',
        ]);
        $this->assertSame(0, $level->questions()->count());
    }
}
