<?php

namespace Tests\Feature;

use App\Enums\RoomStatus;
use App\Models\Choice;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\User;
use App\Models\Zone;
use App\Services\AssessmentService;
use App\Services\GameRoomService;
use App\Services\LocationInspectionService;
use App\Services\RoomUpdates;
use App\Support\Result;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class RoomRestartTest extends TestCase
{
    use RefreshDatabase;

    public function test_fresh_paid_restart_requires_ownership_before_departure_and_saved_restart_requires_membership(): void
    {
        [$host, $source, $choice] = $this->investigation();
        $case = GameCase::findOrFail($source->case_id);
        $case->update(['price_usd_cents' => 1000]);
        $this->actingAs($host);
        $this->restart($source)->assertForbidden()->assertJsonPath('error', 'PURCHASE_REQUIRED');
        $this->getJson('/api/rooms/'.$source->id)->assertOk();
        $this->assertTrue($source->isParticipant($host->id));
        $this->assertSame(RoomStatus::Active, $source->fresh()->status);
        $this->assertSame([$choice->id], $source->inspections()->pluck('choice_id')->all());
        $this->assertDatabaseCount('game_rooms', 1);
        $this->assertDatabaseCount('room_restarts', 0);

        config(['payments.enabled' => true, 'payments.receivers.v1' => ['id' => 'synthetic', 'qr_path' => __DIR__.'/../Fixtures/test-wallet.png']]);
        $order = $this->postJson('/api/orders', ['case_id' => $case->id])->assertOk()->json('order_id');
        DB::table('case_ownerships')->insert(['order_id' => $order, 'buyer_id' => $host->id, 'case_id' => $case->id, 'granted_at' => now()]);
        $case->update(['price_usd_cents' => 2000]);
        $replacement = $this->restart($source)->assertOk()->json('room.id');
        DB::table('case_ownerships')->where('order_id', $order)->delete();
        $this->restart($source)->assertOk()->assertJsonPath('room.id', $replacement);
        $this->postJson('/api/rooms/'.$replacement.'/leave')->assertOk();
        $this->restart($source)->assertConflict();
    }

    /** @return array{User, GameRoom, Choice} */
    private function investigation(): array
    {
        $host = $this->player();
        $case = GameCase::create(['title' => 'Restart case', 'story' => 'Story', 'is_published' => true, 'XP_on_solve' => 100]);
        $zone = Zone::create(['case_id' => $case->id, 'title' => 'Zone', 'order_index' => 1]);
        $zone->characters()->create(['case_id' => $case->id, 'name' => 'Witness', 'statement' => 'I heard a car.']);
        $level = $zone->levels()->create(['title' => 'Warehouse', 'details' => 'Details', 'order_index' => 1, 'is_initial' => true, 'presentation_type' => 'location']);
        $question = $level->questions()->create(['text' => 'Question', 'order_index' => 1]);
        $choice = $question->choices()->create(['text' => '30,40 | Cabinet']);
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;
        $this->assertTrue(app(LocationInspectionService::class)->inspect($room, $choice->id, $host)->isSuccess);

        return [$host, $room, $choice];
    }

    private function player(): User
    {
        return User::factory()->create(['username' => fake()->unique()->userName()]);
    }

    private function restart(GameRoom $source): TestResponse
    {
        return $this->postJson('/api/rooms/restart', ['case_id' => $source->case_id, 'invite_code' => $source->invite_code]);
    }

    public function test_restart_discovered_without_tab_storage_resets_progress_without_penalty(): void
    {
        [$host, $source, $choice] = $this->investigation();
        $this->actingAs($host)->postJson("/api/rooms/{$source->id}/leave", ['reason' => 'pagehide'])->assertOk();
        $this->getJson('/api/cases')->assertJsonPath('cases.0.active_room_invite_code', $source->invite_code);
        $response = $this->restart($source)->assertOk();
        $replacement = GameRoom::findOrFail($response->json('room.id'));
        $this->assertNotSame($source->id, $replacement->id);
        $this->assertSame(0, $replacement->inspections()->count());
        $this->assertSame(RoomStatus::Failed, $source->fresh()->status);
        $this->assertDatabaseCount('case_user', 0);
        $this->assertSame(0, $host->fresh()->XP);
        $this->getJson('/api/cases')->assertJsonPath('cases.0.active_room_invite_code', $replacement->invite_code);
        $this->postJson("/api/rooms/{$replacement->id}/inspect", ['choice_id' => $choice->id])->assertOk()->assertJsonPath('duplicate', false);
        $this->assertSame(100, $replacement->fresh()->management_trust);
        $this->assertSame(RoomStatus::Active, $replacement->fresh()->status);
        $assessment = app(AssessmentService::class)->evaluateFinalVerdict($replacement, []);
        $this->assertSame(100, $assessment->value['stats']['xp_awards'][$host->id]);
        $this->assertSame(100, $host->fresh()->XP);
    }

    public function test_lost_response_retries_return_the_same_playable_replacement_even_after_progress(): void
    {
        [$host, $source, $choice] = $this->investigation();
        $this->actingAs($host);
        $replacementId = $this->restart($source)->assertOk()->json('room.id');
        $this->postJson("/api/rooms/{$replacementId}/inspect", ['choice_id' => $choice->id])->assertOk()->assertJsonPath('duplicate', false);
        $replacement = GameRoom::findOrFail($replacementId);
        $inspection = $replacement->inspections()->sole();
        $this->restart($source)->assertOk()->assertJsonPath('room.id', $replacementId);
        $this->restart($source)->assertOk()->assertJsonPath('room.id', $replacementId);
        $this->assertDatabaseCount('game_rooms', 2);
        $this->assertDatabaseCount('room_restarts', 1);
        $this->assertSame($inspection->id, $replacement->inspections()->sole()->id);
    }

    public function test_shared_host_restart_migrates_host_and_preserves_location_progress(): void
    {
        [$host, $source, $choice] = $this->investigation();
        $remaining = $this->player();
        app(GameRoomService::class)->joinRoom($source->invite_code, $remaining);
        $replacementId = $this->actingAs($host)->restart($source)->assertOk()->json('room.id');
        $this->assertSame(RoomStatus::Active, $source->fresh()->status);
        $this->assertSame($remaining->id, $source->fresh()->host_user_id);
        $this->assertDatabaseHas('room_users', ['room_id' => $source->id, 'user_id' => $remaining->id, 'role' => 'host']);
        $this->assertDatabaseMissing('room_users', ['room_id' => $source->id, 'user_id' => $host->id]);
        $this->assertSame([$choice->id], $source->inspections()->pluck('choice_id')->all());
        $this->assertSame(0, GameRoom::findOrFail($replacementId)->inspections()->count());
        $this->actingAs($remaining)->postJson("/api/rooms/{$source->id}/inspect", ['choice_id' => $choice->id])
            ->assertOk()->assertJsonPath('duplicate', true);
        $this->assertSame(100, GameRoom::findOrFail($replacementId)->management_trust);
        $this->assertDatabaseCount('case_user', 0);
    }

    public function test_non_host_restart_preserves_host_and_location_progress(): void
    {
        [$host, $source, $choice] = $this->investigation();
        $participant = $this->player();
        app(GameRoomService::class)->joinRoom($source->invite_code, $participant);
        $replacementId = $this->actingAs($participant)->restart($source)->assertOk()->json('room.id');
        $this->assertSame($host->id, $source->fresh()->host_user_id);
        $this->assertSame([$choice->id], $source->inspections()->pluck('choice_id')->all());
        $this->postJson("/api/rooms/{$replacementId}/inspect", ['choice_id' => $choice->id])->assertOk()->assertJsonPath('duplicate', false);
        $this->actingAs($host)->getJson("/api/rooms/{$source->id}")->assertOk();
    }

    public function test_restart_validation_and_authorization_leave_the_source_untouched(): void
    {
        [$host, $source, $choice] = $this->investigation();
        $this->restart($source)->assertUnauthorized();
        $outsider = $this->player();
        $this->actingAs($outsider)->restart($source)->assertConflict();
        $this->assertTrue(app(GameRoomService::class)->restartRoom($source->gameCase, $source->invite_code, $outsider)->isFailure());
        $this->actingAs($host)->postJson('/api/rooms/restart', [])->assertUnprocessable();
        $otherCase = GameCase::create(['title' => 'Other', 'story' => 'Story', 'XP_on_solve' => 10]);
        $this->postJson('/api/rooms/restart', ['case_id' => $otherCase->id, 'invite_code' => $source->invite_code])->assertConflict();
        $this->assertDatabaseCount('game_rooms', 1);
        $this->assertDatabaseCount('room_restarts', 0);
        $this->assertSame([$choice->id], $source->inspections()->pluck('choice_id')->all());
        $this->assertSame(RoomStatus::Active, $source->fresh()->status);
    }

    public function test_initialization_failure_rolls_back_departure_and_preserves_location_progress(): void
    {
        [$host, $source, $choice] = $this->investigation();
        $service = \Mockery::mock(GameRoomService::class, [app(RoomUpdates::class)])->makePartial();
        $service->shouldReceive('createRoom')->once()->andReturnUsing(function (GameCase $case, User $player): Result {
            GameRoom::create(['case_id' => $case->id, 'host_user_id' => $player->id, 'invite_code' => 'FAILED', 'status' => 'active']);

            return Result::failure('Initialization failed');
        });
        try {
            $service->restartRoom($source->gameCase, $source->invite_code, $host);
            $this->fail('Expected initialization failure.');
        } catch (\RuntimeException $exception) {
            $this->assertSame('Restart room initialization failed.', $exception->getMessage());
        }
        $this->assertSame(RoomStatus::Active, $source->fresh()->status);
        $this->assertSame([$choice->id], $source->inspections()->pluck('choice_id')->all());
        $this->assertSame(1, $source->users()->count());
        $this->assertDatabaseCount('game_rooms', 1);
        $this->assertDatabaseCount('room_restarts', 0);
    }

    public function test_existing_best_result_and_xp_are_preserved_by_restart(): void
    {
        [$host, $source] = $this->investigation();
        DB::table('case_user')->insert(['case_id' => $source->case_id, 'user_id' => $host->id,
            'status' => 'solved_perfect', 'created_at' => now(), 'updated_at' => now()]);
        $host->update(['XP' => 100]);
        $history = DB::table('case_user')->first();
        $replacementId = $this->actingAs($host)->restart($source)->assertOk()->json('room.id');
        $this->assertEquals($history, DB::table('case_user')->first());
        $this->assertSame(100, $host->fresh()->XP);
        $result = app(AssessmentService::class)->evaluateFinalVerdict(GameRoom::findOrFail($replacementId), []);
        $this->assertSame(0, $result->value['stats']['xp_awards'][$host->id]);
        $this->assertSame(100, $host->fresh()->XP);
    }

    public function test_terminal_and_departed_sources_cannot_be_restarted_or_grant_access_to_another_players_replacement(): void
    {
        [$host, $source] = $this->investigation();
        $participant = $this->player();
        app(GameRoomService::class)->joinRoom($source->invite_code, $participant);
        $replacementId = $this->actingAs($participant)->restart($source)->assertOk()->json('room.id');
        $outsider = $this->player();
        $this->actingAs($outsider)->restart($source)->assertConflict();
        $this->assertFalse(GameRoom::findOrFail($replacementId)->isParticipant($outsider->id));
        $source->update(['status' => RoomStatus::Solved]);
        $this->actingAs($host)->restart($source)->assertConflict();
        $this->assertDatabaseCount('game_rooms', 2);
        $this->assertDatabaseCount('room_restarts', 1);
    }

    public function test_restarting_the_replacement_is_a_new_explicit_operation_and_late_departures_stay_scoped(): void
    {
        [$host, $source, $choice] = $this->investigation();
        $this->actingAs($host);
        $first = GameRoom::findOrFail($this->restart($source)->assertOk()->json('room.id'));
        $this->postJson("/api/rooms/{$first->id}/inspect", ['choice_id' => $choice->id])->assertOk()->assertJsonPath('duplicate', false);
        $second = GameRoom::findOrFail($this->restart($first)->assertOk()->json('room.id'));
        $this->postJson("/api/rooms/{$second->id}/inspect", ['choice_id' => $choice->id])->assertOk()->assertJsonPath('duplicate', false);
        $this->postJson("/api/rooms/{$source->id}/leave", ['reason' => 'pagehide'])->assertForbidden();
        $this->postJson("/api/rooms/{$first->id}/leave", ['reason' => 'pagehide'])->assertForbidden();
        $this->assertSame(RoomStatus::Active, $second->fresh()->status);
        $this->assertSame(1, $second->inspections()->count());
        $this->assertDatabaseCount('case_user', 0);
        $this->assertDatabaseCount('game_rooms', 3);
    }

    public function test_pruning_the_old_attempt_removes_tracking_and_preserves_the_active_replacement(): void
    {
        [$host, $source, $choice] = $this->investigation();
        $this->actingAs($host);
        $replacementId = $this->restart($source)->assertOk()->json('room.id');
        $this->postJson("/api/rooms/{$replacementId}/inspect", ['choice_id' => $choice->id])->assertOk()->assertJsonPath('duplicate', false);
        GameRoom::query()->whereIn('id', [$source->id, $replacementId])->update(['updated_at' => now()->subDays(8)]);
        $this->artisan('model:prune', ['--model' => [GameRoom::class]])->assertSuccessful();
        $this->assertDatabaseMissing('game_rooms', ['id' => $source->id]);
        $this->assertDatabaseCount('room_restarts', 0);
        $replacement = GameRoom::findOrFail($replacementId);
        $this->assertSame(RoomStatus::Active, $replacement->status);
        $this->assertSame(1, $replacement->inspections()->count());
        $this->restart($source)->assertConflict();
        $this->assertDatabaseCount('game_rooms', 1);
    }

    public function test_a_deleted_replacement_does_not_make_an_old_request_create_another_room(): void
    {
        [$host, $source] = $this->investigation();
        $this->actingAs($host);
        $replacementId = $this->restart($source)->assertOk()->json('room.id');
        GameRoom::findOrFail($replacementId)->delete();
        $this->restart($source)->assertConflict();
        $this->assertDatabaseCount('game_rooms', 1);
        $this->assertDatabaseHas('room_restarts', ['source_room_id' => $source->id, 'replacement_room_id' => null]);
    }
}
