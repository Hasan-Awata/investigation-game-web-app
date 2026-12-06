<?php

namespace Tests\Feature;

use App\Enums\RoomLeaveReason;
use App\Enums\RoomStatus;
use App\Events\RoomParticipantRemoved;
use App\Events\RoomUpdated;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\User;
use App\Services\GameRoomService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Event;
use Tests\TestCase;

class SoloContinuityTest extends TestCase
{
    use RefreshDatabase;

    private function player(): User
    {
        return User::factory()->create(['username' => fake()->unique()->userName()]);
    }

    private function room(User $host): GameRoom
    {
        $case = GameCase::create(['title' => 'Continuity', 'story' => 'Story', 'is_published' => true, 'XP_on_solve' => 10]);

        return app(GameRoomService::class)->createRoom($case, $host)->value;
    }

    public function test_delayed_page_departure_cannot_remove_a_registered_guest(): void
    {
        $host = $this->player();
        $guest = $this->player();
        $room = $this->room($host);
        $token = $guest->createToken('guest');
        $this->withToken($token->plainTextToken);
        Event::fake([RoomUpdated::class, RoomParticipantRemoved::class]);
        $register = fn () => $this->postJson('/api/rooms/join', ['invite_code' => $room->invite_code, 'register_page' => true])
            ->assertOk()->assertJsonStructure(['departure_generation'])->json('departure_generation');
        $leave = fn ($generation) => $this->postJson("/api/rooms/{$room->id}/leave", [
            'reason' => 'pagehide', 'departure_generation' => $generation,
        ])->assertOk();
        $first = $register();
        $membership = $room->users()->where('user_id', $guest->id)->firstOrFail();
        $second = $register();
        $this->assertNotSame($first, $second);
        $leave($first);
        $this->postJson("/api/rooms/{$room->id}/leave", ['reason' => 'pagehide'])->assertOk();
        $this->postJson('/api/rooms/join', ['invite_code' => $room->invite_code])
            ->assertOk()->assertJsonMissingPath('departure_generation');
        $snapshot = $this->getJson("/api/rooms/{$room->id}")->assertOk()
            ->assertJsonPath('room.realtime_channel', "room.{$room->id}.member.{$membership->id}.token.{$token->accessToken->id}");
        $this->assertStringNotContainsString($second, $snapshot->getContent());
        $this->assertSame($second, $membership->fresh()->departure_generation);
        $this->assertSame('participant', $membership->fresh()->role);
        Event::assertNotDispatched(RoomParticipantRemoved::class);
        Event::assertDispatchedTimes(RoomUpdated::class, 1);
        $leave($second);
        $this->assertNull($membership->fresh());

        $third = $register();
        $this->assertNotSame($second, $third);
        $leave($second);
        $this->getJson("/api/rooms/{$room->id}")->assertOk();
        $leave($third);
        $this->getJson("/api/rooms/{$room->id}")->assertForbidden();
    }

    public function test_browser_departure_preserves_progress_and_server_discovery_without_tab_storage(): void
    {
        $host = $this->player();
        $room = $this->room($host);
        $room->update(['management_trust' => 95]);
        $this->actingAs($host)->postJson("/api/rooms/{$room->id}/leave", ['reason' => 'pagehide'])->assertOk();
        $this->getJson('/api/cases')->assertOk()->assertJsonPath('cases.0.active_room_invite_code', $room->invite_code);
        $this->postJson('/api/rooms/join', ['invite_code' => $room->invite_code])->assertOk()->assertJsonPath('room.id', $room->id);
        $this->getJson("/api/rooms/{$room->id}")->assertOk()->assertJsonPath('room.management_trust', 95)->assertJsonPath('room.status', 'active');
        $this->assertSame(1, $room->users()->count());
    }

    public function test_multiplayer_migration_then_lone_host_preservation_and_explicit_abandonment(): void
    {
        $host = $this->player();
        $next = $this->player();
        $room = $this->room($host);
        $service = app(GameRoomService::class);
        Event::fake([RoomUpdated::class, RoomParticipantRemoved::class]);
        $service->joinRoom($room->invite_code, $next);
        $service->leaveRoom($room, $host, RoomLeaveReason::PageHide);
        $this->assertSame($next->id, $room->fresh()->host_user_id);
        $transfer = Event::dispatched(RoomUpdated::class)->last()[0]->broadcastWith();
        $this->assertSame(2, $transfer['room_revision']);
        $this->assertSame($next->id, $transfer['patch']->host_user_id);
        $this->assertSame([$next->id], array_column($transfer['patch']->users, 'user_id'));
        Event::assertDispatchedTimes(RoomParticipantRemoved::class, 1);
        $service->leaveRoom($room, $next, RoomLeaveReason::PageHide);
        $this->assertSame(1, $room->users()->count());
        $this->assertSame(2, $room->fresh()->room_revision);
        $service->leaveRoom($room, $next);
        $this->assertSame(RoomStatus::Failed, $room->fresh()->status);
        $service->leaveRoom($room, $next, RoomLeaveReason::PageHide);
        $this->assertSame(0, $room->users()->count());
    }

    public function test_terminal_status_validation_and_authorization_are_preserved(): void
    {
        $host = $this->player();
        $room = $this->room($host);
        $this->actingAs($this->player())->postJson("/api/rooms/{$room->id}/leave", ['reason' => 'pagehide'])->assertForbidden();
        $this->actingAs($host)->postJson("/api/rooms/{$room->id}/leave", ['reason' => 'unknown'])->assertUnprocessable();
        foreach ([RoomStatus::Solved, RoomStatus::Failed] as $status) {
            $terminal = $this->room($host);
            $terminal->update(['status' => $status]);
            app(GameRoomService::class)->leaveRoom($terminal, $host, RoomLeaveReason::PageHide);
            $this->assertSame(1, $terminal->users()->count());
            app(GameRoomService::class)->leaveRoom($terminal, $host);
            $this->assertSame($status, $terminal->fresh()->status);
        }
    }

    public function test_reads_do_not_extend_existing_retention(): void
    {
        $host = $this->player();
        $room = $this->room($host);
        GameRoom::query()->whereKey($room->id)->update(['updated_at' => now()->subDays(15)]);
        $this->actingAs($host)->getJson("/api/rooms/{$room->id}")->assertOk();
        $this->assertFalse(GameRoom::query()->findOrFail($room->id)->prunable()->whereKey($room->id)->exists());
        $this->assertTrue($room->fresh()->updated_at->lt(now()->subDays(14)));
    }
}
