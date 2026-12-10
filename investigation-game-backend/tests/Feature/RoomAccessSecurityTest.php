<?php

namespace Tests\Feature;

use App\Models\GameCase;
use App\Models\User;
use App\Services\GameRoomService;
use App\Support\RoomBroadcastChannels;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class RoomAccessSecurityTest extends TestCase
{
    use RefreshDatabase;

    public function test_paid_start_requires_case_ownership_but_free_start_does_not(): void
    {
        $paid = $this->createCase('Paid');
        $paid->update(['price_usd_cents' => 1000]);
        $free = $this->createCase('Free');
        $free->update(['price_usd_cents' => 0]);
        $buyer = User::factory()->create();
        $this->actingAs($buyer)->postJson('/api/rooms', ['case_id' => $paid->id])
            ->assertForbidden()->assertJsonPath('error', 'PURCHASE_REQUIRED')->assertJsonPath('case_id', $paid->id);
        $this->assertDatabaseCount('game_rooms', 0);
        foreach ([$free] as $case) {
            $this->postJson('/api/rooms', ['case_id' => $case->id])->assertCreated();
        }

        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => 'synthetic', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        $order = $this->postJson('/api/orders', ['case_id' => $paid->id])->assertOk()->json('order_id');
        DB::table('case_ownerships')->insert(['order_id' => $order, 'buyer_id' => $buyer->id, 'case_id' => $paid->id, 'granted_at' => now()]);
        $paid->update(['price_usd_cents' => 2500]);
        $this->postJson('/api/rooms', ['case_id' => $paid->id])->assertCreated();
        $this->getJson('/api/admin/cases/'.$paid->id.'/export')->assertForbidden();
        $paid->update(['is_published' => false]);
        $this->postJson('/api/rooms', ['case_id' => $paid->id])->assertUnprocessable();
    }

    public function test_paid_room_invitation_allows_a_guest_to_inherit_host_without_ownership(): void
    {
        $case = $this->createCase('Paid multiplayer qualification');
        $case->update(['price_usd_cents' => 1000]);
        [$owner, $guest] = User::factory()->count(2)->create()->all();
        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => 'synthetic', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        $order = $this->actingAs($owner)->postJson('/api/orders', ['case_id' => $case->id])->assertOk()->json('order_id');
        DB::table('case_ownerships')->insert(['order_id' => $order, 'buyer_id' => $owner->id, 'case_id' => $case->id, 'granted_at' => now()]);
        config(['payments.enabled' => false]);
        $room = $this->postJson('/api/rooms', ['case_id' => $case->id])->assertCreated()->json('room');
        $invite = ['invite_code' => $room['invite_code']];
        $roomPath = '/api/rooms/'.$room['id'];

        $this->actingAs($guest)->postJson('/api/rooms', ['case_id' => $case->id])
            ->assertForbidden()->assertJsonPath('error', 'PURCHASE_REQUIRED');
        $this->postJson('/api/rooms/join', $invite)->assertOk()->assertJsonPath('room.id', $room['id']);
        $this->actingAs($owner)->postJson($roomPath.'/leave')->assertOk();
        $this->getJson($roomPath)->assertForbidden();
        $this->assertDatabaseHas('game_rooms', ['id' => $room['id'], 'host_user_id' => $guest->id, 'status' => 'active']);
        $this->assertDatabaseHas('room_users', ['room_id' => $room['id'], 'user_id' => $guest->id, 'role' => 'host']);
        $this->assertDatabaseMissing('case_ownerships', ['case_id' => $case->id, 'buyer_id' => $guest->id]);
        $this->actingAs($guest)->getJson($roomPath)->assertOk();
        $this->postJson('/api/rooms/restart', $invite + ['case_id' => $case->id])
            ->assertForbidden()->assertJsonPath('error', 'PURCHASE_REQUIRED');
        $this->getJson($roomPath)->assertOk();
    }

    public function test_new_rooms_are_available_only_for_published_cases(): void
    {
        $draft = $this->createCase('Unpublished investigation', false);
        $published = $this->createCase('Published investigation');

        $this->actingAs(User::factory()->create())->getJson('/api/cases')
            ->assertOk()->assertJsonCount(1, 'cases')->assertJsonPath('cases.0.id', $published->id);
        $this->postJson('/api/rooms', ['case_id' => $draft->id])->assertUnprocessable()
            ->assertJsonValidationErrors('case_id');
        $this->assertDatabaseCount('game_rooms', 0);
        $this->postJson('/api/rooms', ['case_id' => $published->id])->assertCreated()
            ->assertJsonPath('room.case_id', $published->id);
    }

    public function test_leaving_revokes_snapshot_access_for_the_last_host(): void
    {
        $host = User::factory()->create();
        $room = app(GameRoomService::class)->createRoom($this->createCase('Local investigation'), $host)->value;

        $this->actingAs($host)->getJson("/api/rooms/{$room->id}")->assertOk();
        $this->postJson("/api/rooms/{$room->id}/leave")->assertOk();
        $this->getJson("/api/rooms/{$room->id}")->assertForbidden();
        $this->assertSame($host->id, $room->fresh()->host_user_id);
        $this->assertFalse($room->users()->exists());
    }

    public function test_repeated_join_requests_are_bounded_per_player(): void
    {
        $this->app->instance('env', 'production');
        config(['app.debug' => true]);
        $this->freezeTime();

        $host = User::factory()->create();
        $member = User::factory()->create();
        $otherPlayer = User::factory()->create();
        $room = app(GameRoomService::class)->createRoom($this->createCase('Local investigation'), $host)->value;
        $join = ['invite_code' => $room->invite_code];

        $this->actingAs($member);
        for ($attempt = 0; $attempt < 20; $attempt++) {
            $this->postJson('/api/rooms/join', $join)->assertOk();
        }
        $this->postJson('/api/rooms/join', $join)
            ->assertTooManyRequests()
            ->assertHeader('Retry-After', '60')
            ->assertExactJson(['message' => 'Too Many Requests']);
        $this->assertSame(2, $room->users()->count());
        $this->actingAs($otherPlayer)->postJson('/api/rooms/join', $join)->assertOk();
        $this->assertSame(3, $room->users()->count());
    }

    public function test_room_identity_does_not_reveal_private_account_fields(): void
    {
        $host = User::factory()->create(['is_admin' => true]);
        $member = User::factory()->create();
        $case = $this->createCase('Roster investigation');
        $service = app(GameRoomService::class);
        $room = $service->createRoom($case, $host)->value;
        $service->joinRoom($room->invite_code, $member);
        $token = $member->createToken('test-room');
        $membership = $room->users()->where('user_id', $member->id)->firstOrFail();

        $response = $this->withToken($token->plainTextToken)->getJson("/api/rooms/{$room->id}")
            ->assertOk()->assertJsonPath('room.host.username', $host->username)
            ->assertJsonPath('room.realtime_channel', RoomBroadcastChannels::name($room->id, $membership->id, $token->accessToken->id));
        foreach (['room.host', 'room.users.0.user', 'room.users.1.user'] as $path) {
            $response->assertJsonStructure(['id', 'name'], $response->json($path))
                ->assertJsonMissingPath("{$path}.email")
                ->assertJsonMissingPath("{$path}.email_verified_at")
                ->assertJsonMissingPath("{$path}.is_admin");
        }
        $this->getJson('/api/user')->assertOk()->assertJsonPath('email', $member->email);
    }

    public function test_snapshot_releases_location_content_as_it_is_discovered(): void
    {
        $host = User::factory()->create();
        $case = $this->createCase('Location investigation');
        $zone = $case->zones()->create(['title' => 'District', 'order_index' => 1]);
        $location = $zone->levels()->create([
            'title' => 'Location', 'details' => 'Brief', 'order_index' => 1, 'is_initial' => true, 'presentation_type' => 'location',
        ]);
        $newZone = $case->zones()->create(['title' => 'Warehouse district', 'order_index' => 2]);
        $hiddenLevel = $newZone->levels()->create([
            'title' => 'Unrevealed lead title', 'details' => 'Unrevealed details', 'order_index' => 1, 'is_initial' => false,
            'presentation_type' => 'location',
        ]);
        $evidence = $case->evidences()->create(['title' => 'Receipt', 'evidence_type' => 'document', 'is_initial' => false]);
        $character = $case->characters()->create([
            'zone_id' => $newZone->id, 'name' => 'Warehouse witness', 'statement' => 'I saw the delivery.', 'default_status' => 'available',
        ]);
        $hiddenQuestion = $hiddenLevel->questions()->create(['text' => 'Unrevealed lead question', 'order_index' => 1]);
        $root = $location->questions()->create(['text' => 'Visible room', 'order_index' => 1]);
        $followUp = $location->questions()->create(['text' => 'Unrevealed adjoining room', 'order_index' => 2]);
        $hiddenPoint = $root->choices()->create(['text' => 'Unrevealed coordinate']);
        $remotePoint = $root->choices()->create(['text' => 'Targeted only from a hidden level']);
        $remoteUnlock = $hiddenQuestion->choices()->create([
            'text' => 'Discover the remote point',
            'outcomes' => ['unlock_location_points' => [(string) $remotePoint->id]],
        ]);
        $followUpPoint = $followUp->choices()->create(['text' => 'Follow-up coordinate']);
        $rootPoint = $root->choices()->create([
            'text' => 'Search the room',
            'outcomes' => [
                'unlock_levels' => [$hiddenLevel->id],
                'unlock_evidence' => [$evidence->id],
                'character_updates' => [['id' => $character->id, 'is_unlocked' => true]],
                'unlock_location_points' => [$hiddenPoint->id],
                'next_question_id' => $followUp->id,
            ],
        ]);
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;
        $view = "/api/rooms/{$room->id}";

        $this->actingAs($host)->getJson("/api/rooms/{$room->id}")->assertOk()
            ->assertJsonMissingPath('room.completed_levels')
            ->assertJsonMissingPath('room.votes')
            ->assertJsonMissingPath('room.encounter_groups')
            ->assertJsonMissingPath('room.question_resolutions')
            ->assertJsonMissingPath('room.game_case.zones')
            ->assertJsonPath('room.released_zones', [['id' => $zone->id]])
            ->assertJsonCount(1, 'room.released_questions')
            ->assertJsonPath('room.available_location_point_ids', [$rootPoint->id]);
        foreach (["level:{$hiddenLevel->id}", "question:{$followUp->id}", "point:{$remotePoint->id}"] as $reference) {
            $this->getJson("{$view}/content?refs[]={$reference}")->assertNotFound()->assertJsonMissingPath('records');
        }

        $this->postJson("{$view}/inspect", ['choice_id' => $rootPoint->id])->assertOk()
            ->assertJsonPath('update.patch.released_evidence_ids', [$evidence->id])
            ->assertJsonPath('update.patch.released_characters', [
                ['id' => $character->id, 'zone_id' => $newZone->id, 'current_status' => 'available'],
            ])
            ->assertJsonPath('update.patch.unlocked_levels', [
                ['id' => $location->id, 'zone_id' => $zone->id],
                ['id' => $hiddenLevel->id, 'zone_id' => $newZone->id],
            ])
            ->assertJsonPath('update.patch.released_zones', [['id' => $zone->id], ['id' => $newZone->id]]);
        $this->getJson("{$view}?state_only=1")->assertOk()
            ->assertJsonMissingPath('room.game_case')
            ->assertJsonCount(3, 'room.released_questions')
            ->assertJsonPath('room.available_location_point_ids', [$hiddenPoint->id, $rootPoint->id, $followUpPoint->id, $remoteUnlock->id]);
        $this->getJson("{$view}/content?refs[]=level:{$hiddenLevel->id}&refs[]=point:{$rootPoint->id}")->assertOk()
            ->assertJsonFragment(['title' => $hiddenLevel->title])
            ->assertJsonMissingPath('records.1.payload.outcomes');

    }

    public function test_snapshot_and_unlock_lookups_keep_stale_pivots_scoped_to_the_case(): void
    {
        $host = User::factory()->create();
        $room = app(GameRoomService::class)->createRoom($this->createCase('Local case'), $host)->value;
        $otherCase = $this->createCase('Another case');
        $level = $otherCase->zones()->create(['title' => 'District', 'order_index' => 1])->levels()
            ->create(['title' => 'Foreign level', 'details' => 'Brief', 'order_index' => 1]);
        $evidence = $otherCase->evidences()->create(['title' => 'Foreign evidence', 'evidence_type' => 'document']);

        $room->unlockedLevels()->attach($level->id);
        $room->unlockedEvidences()->attach($evidence->id);

        $this->assertFalse($room->isLevelUnlocked($level->id));
        $this->assertSame([], $room->getPossessedEvidenceIds());
        $this->actingAs($host)->getJson("/api/rooms/{$room->id}")->assertOk()
            ->assertJsonCount(0, 'room.unlocked_levels')
            ->assertJsonCount(0, 'room.released_evidence_ids');
    }

    private function createCase(string $title, bool $published = true): GameCase
    {
        return GameCase::create(['title' => $title, 'story' => 'Fixture', 'XP_on_solve' => 10, 'is_published' => $published]);
    }
}
