<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Events\RoomUpdated;
use App\Models\GameCase;
use App\Models\User;
use App\Services\GameRoomService;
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
        foreach (['paper', 'statement'] as $key) {
            $this->postJson('/api/admin/evidences', [
                'case_id' => $case->id, 'title' => $key, 'evidence_type' => 'document', 'metadata' => $metadata[$key],
                'is_initial' => true, 'is_vital_for_conviction' => true,
            ])->assertCreated()->assertJsonPath('evidence.metadata', $metadata[$key]);
        }
        $this->getJson("/api/admin/cases/{$case->id}/evidences")->assertOk()
            ->assertJsonPath('evidences.0.metadata', $metadata['paper'])
            ->assertJsonPath('evidences.1.metadata', $metadata['statement']);

        $player = User::factory()->create();
        $room = app(GameRoomService::class)->createRoom($case, $player)->value;
        $this->app['auth']->forgetGuards();
        [$first, $second] = $case->evidences()->orderBy('id')->pluck('id')->all();
        $this->withToken($player->createToken('fixture')->plainTextToken)
            ->getJson("/api/rooms/{$room->id}/content?refs[]=evidence:{$first}&refs[]=evidence:{$second}")->assertOk()
            ->assertJsonPath('records.0.payload.metadata', $metadata['paper'])
            ->assertJsonPath('records.1.payload.metadata', $metadata['statement']);

    }

    public function test_inspections_broadcast_only_final_visible_character_changes(): void
    {
        Event::fake([RoomUpdated::class]);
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
        $markUpdate = Event::dispatched(RoomUpdated::class)->sole()[0]->broadcastWith();
        $this->assertObjectNotHasProperty('released_characters', $markUpdate['patch']);
        $this->assertSame([$evidence->id], $markUpdate['patch']->released_evidence_ids);
        $this->assertDatabaseHas('room_characters', ['room_id' => $room->id, 'character_id' => $hidden->id, 'is_unlocked' => false, 'status' => 'deceased']);
        $this->getJson("/api/rooms/{$room->id}")->assertOk()->assertJsonPath('room.released_characters', []);

        $this->postJson("/api/rooms/{$room->id}/inspect", ['choice_id' => $answer->id])->assertOk();
        $reveal = Event::dispatched(RoomUpdated::class)->last()[0]->broadcastWith();
        $this->assertSame([$hidden->id, $ordinary->id], array_column($reveal['patch']->released_characters, 'id'));
        $this->assertObjectHasProperty("dossier:{$ordinary->id}", $reveal['content']['changed']);
        $this->assertContains($annexLevel->id, array_column($reveal['patch']->unlocked_levels, 'id'));
        $this->getJson("/api/rooms/{$room->id}")->assertOk()
            ->assertJsonPath('room.released_characters.0.current_status', 'deceased')
            ->assertJsonPath('room.released_characters.1.id', $ordinary->id);

        $this->postJson("/api/rooms/{$room->id}/inspect", ['choice_id' => $change->id])->assertOk();
        $visibleEvent = Event::dispatched(RoomUpdated::class)->last()[0]->broadcastWith();
        $this->assertSame('fled', $visibleEvent['patch']->released_characters[0]['current_status']);
        $this->getJson("/api/rooms/{$room->id}")->assertOk()->assertJsonPath('room.released_characters.0.current_status', 'fled');

        $this->assertDatabaseHas('room_characters', ['room_id' => $room->id, 'character_id' => $hidden->id, 'is_unlocked' => true]);
    }

    public function test_player_http_and_event_payloads_match_the_frontend_fixture(): void
    {
        Event::fake([RoomUpdated::class]);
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
            'outcomes' => ['unlock_evidence' => [$proof->id]],
        ]);
        $evidenceGate = $nextQuestion->choices()->create([
            'text' => '60,60 | Use the proof',
            'requirements' => ['required_evidence' => [$proof->id]],
        ]);
        $choice->update(['outcomes' => [
            'next_question_id' => $nextQuestion->id,
            'unlock_location_points' => [$hidden->id],
        ]]);

        $this->getJson('/api/cases')->assertUnauthorized();
        $this->withToken($host->createToken('contract-test')->plainTextToken);
        $discovery = $this->getJson('/api/cases')->assertOk()->assertJsonPath('cases.0.active_room_invite_code', null)->json();
        $this->postJson('/api/rooms', ['case_id' => 0])->assertUnprocessable();
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;
        $room->update(['invite_code' => 'FIX123']);
        $url = "/api/rooms/{$room->id}";
        $acknowledgement = $this->postJson('/api/rooms/join', ['invite_code' => 'FIX123'])->assertOk()->json();
        $active = $this->getJson($url)->assertOk()
            ->assertJsonMissingPath('room.users.0.user.email')
            ->assertJsonMissingPath('room.game_case.zones')
            ->assertJsonMissingPath('room.accumulated_evidences')
            ->assertJsonMissingPath('room.accumulated_characters')
            ->assertJsonPath('room.released_evidence_ids', [$evidence->id])
            ->assertJsonCount(1, 'room.released_questions')->json();
        $stateOnly = $this->getJson("{$url}?state_only=1")->assertOk()
            ->assertJsonMissingPath('room.game_case')->json();
        $content = $this->getJson($url.'/content?'.http_build_query(['refs' => [
            "evidence:{$evidence->id}", "character:{$character->id}", "dossier:{$character->id}", "point:{$choice->id}",
        ]]))->assertOk()
            ->assertJsonMissingPath('records.0.payload.is_guilty')
            ->json();

        $this->postJson("{$url}/inspect", ['choice_id' => $hidden->id])->assertForbidden();
        $inspection = $this->postJson("{$url}/inspect", ['choice_id' => $choice->id])
            ->assertOk()->assertJsonPath('duplicate', false)->json();
        $inspectionEvent = Event::dispatched(RoomUpdated::class)->sole()[0]->broadcastWith();
        $this->assertEquals($inspection['update'], json_decode(json_encode($inspectionEvent), true));
        $this->assertObjectNotHasProperty("point:{$evidenceGate->id}", $inspectionEvent['content']['changed']);
        $this->getJson("{$url}?state_only=1")->assertOk()
            ->assertJsonFragment(['id' => $nextQuestion->id, 'level_id' => $level->id])
            ->assertJsonFragment(['id' => $hidden->id, 'question_id' => $nextQuestion->id]);

        $this->postJson("{$url}/inspect", ['choice_id' => $hidden->id])
            ->assertOk()->assertJsonPath('duplicate', false);
        $unlock = Event::dispatched(RoomUpdated::class)->last()[0]->broadcastWith();
        $this->assertSame([$evidence->id, $proof->id], $unlock['patch']->released_evidence_ids);
        $this->assertContains($evidenceGate->id, $unlock['patch']->available_location_point_ids);
        $this->assertObjectHasProperty("point:{$evidenceGate->id}", $unlock['content']['changed']);

        $this->travel(1)->minutes();
        $verdict = $this->postJson("{$url}/suspects/submit", ['guilty_character_ids' => []])
            ->assertOk()->assertJsonPath('status', 'failed')->json();
        $trust = Event::dispatched(RoomUpdated::class)->last()[0]->broadcastWith();
        $this->assertSame($verdict['management_trust'], $trust['patch']->management_trust);
        for ($attempt = 0; $attempt < 3; $attempt++) {
            $this->postJson("{$url}/suspects/submit", ['guilty_character_ids' => []])->assertOk()
                ->assertJsonPath('status', $attempt === 2 ? 'failed_final' : 'failed');
        }
        $terminal = $this->getJson($url)->assertOk()->assertJsonPath('room.status', 'failed')->json();
        $transition = Event::dispatched(RoomUpdated::class)->last()[0]->broadcastWith();
        $this->assertSame($terminal['room']['final_stats'], $transition['patch']->final_stats);
        $this->assertSame('failed', $transition['patch']->status);
        $this->assertNotContains($withheld->id, $terminal['room']['released_evidence_ids']);

        $this->app['auth']->forgetGuards();
        $this->withToken($outsider->createToken('outsider-test')->plainTextToken)
            ->getJson($url)->assertForbidden()->assertJsonMissingPath('room');

        $payloads = [
            'discovery' => $discovery, 'acknowledgement' => $acknowledgement, 'active' => $active,
            'stateOnly' => $stateOnly, 'content' => $content,
            'inspection' => $inspection, 'inspectionEvent' => $inspectionEvent,
            'unlock' => $unlock,
            'verdict' => $verdict, 'trust' => $trust, 'terminal' => $terminal, 'transition' => $transition,
        ];
        $path = base_path('../investigation-game-frontend/src/services/fixtures/player-contract.json');
        $json = json_encode($payloads, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
        $this->assertJsonStringEqualsJsonFile($path, $json);
    }

    public function test_room_reads_live_edits_and_releases_only_available_records(): void
    {
        $case = GameCase::create(['title' => 'Original', 'story' => 'Fixture', 'XP_on_solve' => 10]);
        $shown = $case->evidences()->create(['title' => 'Original exhibit', 'evidence_type' => 'image', 'is_initial' => true]);
        $hidden = $case->evidences()->create(['title' => 'Unreleased exhibit', 'evidence_type' => 'image', 'is_initial' => false]);
        $host = User::factory()->create();
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;
        $url = "/api/rooms/{$room->id}";
        $this->withToken($host->createToken('fixture')->plainTextToken);
        $before = $this->getJson($url)->assertOk()->json('room');

        $this->getJson("{$url}/content?refs[]=evidence:{$shown->id}&refs[]=evidence:{$hidden->id}")
            ->assertNotFound()->assertJsonMissingPath('records');
        $shown->update(['title' => 'Edited exhibit']);
        $case->update(['title' => 'Edited briefing']);
        $state = $this->getJson("{$url}?state_only=1")->assertOk()->assertJsonMissingPath('room.game_case')->json('room');
        $this->assertNotSame($before['briefing_stamp'], $state['briefing_stamp']);
        $this->assertNotSame($before['content_stamps']["evidence:{$shown->id}"], $state['content_stamps']["evidence:{$shown->id}"]);
        $this->getJson($url)->assertOk()->assertJsonPath('room.game_case.title', 'Edited briefing');
        $this->getJson("{$url}/content?refs[]=evidence:{$shown->id}")->assertOk()
            ->assertJsonPath('records.0.payload.title', 'Edited exhibit')
            ->assertHeader('Cache-Control', 'no-store, private');

        $shown->delete();
        $this->getJson("{$url}?state_only=1")->assertOk()->assertJsonPath('room.released_evidence_ids', []);
        $this->getJson("{$url}/content?refs[]=evidence:{$shown->id}")->assertNotFound();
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
        $base = ['level_id' => $level->id, 'text' => 'Question'];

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
