<?php

namespace Tests\Feature;

use App\Events\RoomUpdated;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\User;
use App\Services\GameRoomService;
use App\Services\RoomUpdates;
use Illuminate\Broadcasting\Broadcasters\NullBroadcaster;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Broadcast;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Mockery;
use RuntimeException;
use Tests\TestCase;

class RoomChangesTest extends TestCase
{
    use RefreshDatabase;

    public function test_pages_retained_revisions_and_rejects_gaps_and_malformed_cursors(): void
    {
        [$room, $host] = $this->createRoom();
        $room->forceFill(['room_revision' => 3])->save();
        $this->withToken($host->createToken('replay')->plainTextToken);
        $url = "/api/rooms/{$room->id}/changes";
        $this->getJson("{$url}?after=0")->assertConflict()->assertJsonPath('error', 'snapshot_required');
        $this->getJson("{$url}?after=3")->assertOk()
            ->assertJson(['room_revision' => 3, 'next_cursor' => 3, 'changes' => []]);
        foreach (['', '?after=-1', '?after=1.5', '?after[]=0', '?after=9007199254740992'] as $query) {
            $this->getJson($url.$query)->assertUnprocessable();
        }

        for ($revision = 4; $revision <= 516; $revision++) {
            $this->publish($room, ['management_trust' => $revision % 100]);
        }
        $this->assertDatabaseCount('room_changes', 512);
        $this->getJson("{$url}?after=3")->assertConflict()->assertHeader('Cache-Control', 'no-store, private');
        $this->getJson("{$url}?after=4")->assertOk()->assertHeader('Cache-Control', 'no-store, private')
            ->assertJsonCount(50, 'changes')->assertJsonPath('room_revision', 516)->assertJsonPath('next_cursor', 54)
            ->assertJsonPath('changes.0.room_revision', 5)->assertJsonPath('changes.49.room_revision', 54)
            ->assertJsonMissingPath('changes.0.notice');
        $this->getJson("{$url}?after=54")->assertOk()
            ->assertJsonPath('changes.0.room_revision', 55)->assertJsonPath('next_cursor', 104);
        $this->getJson("{$url}?after=517")->assertConflict();
        DB::table('room_changes')->where('room_id', $room->id)->where('room_revision', 56)->delete();
        $this->getJson("{$url}?after=54")->assertConflict()->assertJsonMissingPath('changes');
        $room->delete();
        $this->assertDatabaseCount('room_changes', 0);
    }

    public function test_replay_is_limited_to_current_membership_and_live_tokens(): void
    {
        [$room, $host] = $this->createRoom();
        $member = User::factory()->create();
        $token = $member->createToken('replay');
        $rooms = app(GameRoomService::class);
        $foreign = $rooms->createRoom($room->gameCase, $host)->value;
        $this->withToken($token->plainTextToken);
        $url = "/api/rooms/{$room->id}/changes";

        $rooms->joinRoom($room->invite_code, $member);
        $formerMembership = $room->users()->where('user_id', $member->id)->firstOrFail();
        $this->getJson("{$url}?after=0")->assertConflict();
        $this->getJson("/api/rooms/{$foreign->id}/changes?after=0")->assertForbidden()
            ->assertHeader('Cache-Control', 'no-store, private');

        $rooms->leaveRoom($room, $member);
        $this->getJson("{$url}?after=1")->assertForbidden();
        $rooms->joinRoom($room->invite_code, $member);
        $this->getJson("{$url}?after=1")->assertConflict();
        $membership = $room->users()->where('user_id', $member->id)->firstOrFail();
        $this->assertNotSame($formerMembership->id, $membership->id);
        $this->publish($room, ['management_trust' => 90]);
        $this->getJson("{$url}?after=3")->assertOk()->assertJsonPath('membership_id', $membership->id)
            ->assertJsonPath('changes.0.room_revision', 4);

        $rooms->removeParticipant($room, $host, $membership->id);
        $this->getJson("{$url}?after=4")->assertForbidden();
        $token->accessToken->delete();
        $this->app['auth']->forgetGuards();
        $this->getJson("{$url}?after=4")->assertUnauthorized()->assertHeader('Cache-Control', 'no-store, private');
    }

    public function test_rechecks_record_release_before_returning_references(): void
    {
        [$room, $host] = $this->createRoom();
        $evidence = $room->gameCase->evidences()->create(['title' => 'Private exhibit text', 'evidence_type' => 'image']);
        $room->unlockedEvidences()->attach($evidence->id);
        $this->publish($room, ['released_evidence_ids' => [$evidence->id]]);
        $this->withToken($host->createToken('replay')->plainTextToken);
        $url = "/api/rooms/{$room->id}/changes?after=0";
        $this->getJson($url)->assertOk()->assertJsonPath('changes.0.patch.released_evidence_ids', [$evidence->id])
            ->assertDontSee('Private exhibit text');

        $room->unlockedEvidences()->detach($evidence->id);
        $this->getJson($url)->assertConflict()->assertJsonMissingPath('changes');
    }

    public function test_committed_verdict_and_xp_are_replayable_after_broadcast_failure(): void
    {
        [$room, $host] = $this->createRoom();
        $zone = $room->gameCase->zones()->create(['title' => 'Zone', 'order_index' => 1]);
        $zone->levels()->create(['title' => 'Station', 'details' => '', 'order_index' => 1, 'is_initial' => true]);
        $zone->characters()->create(['case_id' => $room->case_id, 'name' => 'Witness', 'statement' => 'I waited by the station.', 'is_guilty' => false]);
        $room = app(GameRoomService::class)->createRoom($room->gameCase, $host)->value;
        $broadcaster = Mockery::mock(NullBroadcaster::class);
        $broadcaster->shouldReceive('broadcast')->once()->withArgs(function ($channels, $event) use ($room): bool {
            $this->assertDatabaseHas('room_changes', ['room_id' => $room->id, 'room_revision' => 1]);

            return count($channels) === 1 && $event === RoomUpdated::class;
        })->andThrow(new RuntimeException('Simulated broadcast failure.'));
        Broadcast::extend('replay-test', fn () => $broadcaster);
        config(['broadcasting.default' => 'replay-test', 'broadcasting.connections.replay-test' => ['driver' => 'replay-test']]);
        Log::shouldReceive('warning')->once()->withArgs(fn ($message) => $message === 'Broadcast failed after commit.');

        $this->withToken($host->createToken('replay')->plainTextToken);
        $this->postJson("/api/rooms/{$room->id}/suspects/submit", ['guilty_character_ids' => []])->assertOk();
        for ($read = 0; $read < 2; $read++) {
            $this->getJson("/api/rooms/{$room->id}/changes?after=0")->assertOk()
                ->assertJsonPath('changes.0.patch.status', 'solved')
                ->assertJsonPath("changes.0.patch.final_stats.xp_awards.{$host->id}", 10)
                ->assertJsonPath('changes.0.patch.users.0.user.XP', 10)
                ->assertJsonMissingPath('changes.0.patch.users.0.user.email')
                ->assertJsonMissingPath('changes.0.notice');
        }
        $this->assertSame(10, $host->fresh()->XP);
        $this->assertSame(1, $room->fresh()->room_revision);
    }

    private function createRoom(): array
    {
        $host = User::factory()->create();
        $case = GameCase::create(['title' => 'Replay', 'story' => 'Synthetic', 'XP_on_solve' => 10, 'is_published' => true]);

        return [app(GameRoomService::class)->createRoom($case, $host)->value, $host];
    }

    private function publish(GameRoom $room, array $patch): void
    {
        DB::transaction(function () use ($room, $patch): void {
            $locked = GameRoom::query()->lockForUpdate()->findOrFail($room->id);
            if (isset($patch['management_trust'])) {
                $locked->update(['management_trust' => $patch['management_trust']]);
            }
            app(RoomUpdates::class)->publish($locked, $patch, ['type' => 'trust', 'loss' => 1, 'reason' => 'test']);
        });
    }
}
