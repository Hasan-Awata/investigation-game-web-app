<?php

namespace Tests\Feature;

use App\Events\RoomParticipantRemoved;
use App\Events\RoomUpdated;
use App\Models\GameCase;
use App\Models\User;
use App\Services\GameRoomService;
use App\Services\RoomSocketRenewal;
use App\Support\RoomBroadcastChannels;
use Illuminate\Broadcasting\Broadcasters\PusherBroadcaster;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Broadcast;
use Mockery;
use Pusher\Pusher;
use Tests\TestCase;

class PrivateChannelAuthorizationTest extends TestCase
{
    use RefreshDatabase;

    public function test_room_channel_requires_an_authenticated_participant(): void
    {
        config([
            'broadcasting.default' => 'reverb',
            'broadcasting.connections.reverb.key' => 'qualification-key',
            'broadcasting.connections.reverb.secret' => 'qualification-secret',
            'broadcasting.connections.reverb.app_id' => 'qualification-app',
        ]);
        // The test application boots with the null broadcaster; register callbacks on Reverb too.
        require base_path('routes/channels.php');
        $participant = User::factory()->create();
        $outsider = User::factory()->create();
        $case = GameCase::create(['title' => 'Channel qualification', 'story' => 'Synthetic', 'XP_on_solve' => 10]);
        $room = app(GameRoomService::class)->createRoom($case, $participant)->value;
        $membershipId = $room->users()->firstOrFail()->id;
        $token = $participant->createToken('qualification');
        $channel = RoomBroadcastChannels::name($room->id, $membershipId, $token->accessToken->id);
        $request = ['socket_id' => '123.456', 'channel_name' => 'private-'.$channel];

        $this->postJson('/api/broadcasting/auth', $request)->assertUnauthorized();
        $this->withToken($outsider->createToken('qualification')->plainTextToken)
            ->postJson('/api/broadcasting/auth', $request)->assertForbidden();
        $this->app['auth']->forgetGuards();
        $this->withToken($token->plainTextToken)
            ->postJson('/api/broadcasting/auth', $request)->assertOk()->assertJsonStructure(['auth']);
        $this->getJson('/api/rooms/'.$room->id)->assertOk()->assertJsonPath('room.realtime_channel', $channel);
        $this->getJson("/api/rooms/{$room->id}/sync")->assertOk()
            ->assertExactJson(['membership_id' => $membershipId, 'room_revision' => 0])
            ->assertHeader('Cache-Control', 'no-store, private');
        $foreign = app(GameRoomService::class)->createRoom($case, $outsider)->value;
        $this->getJson("/api/rooms/{$foreign->id}/sync")->assertForbidden();
        $this->postJson('/api/broadcasting/auth', [...$request, 'channel_name' => 'private-room.'.$room->id])->assertForbidden();

        $replacement = $participant->createToken('replacement');
        $this->app['auth']->forgetGuards();
        $this->withToken($replacement->plainTextToken)
            ->postJson('/api/broadcasting/auth', $request)->assertForbidden();

        $this->assertTrue(app(GameRoomService::class)->leaveRoom($room, $participant)->isSuccess);
        $this->app['auth']->forgetGuards();
        $this->withToken($token->plainTextToken)->postJson('/api/broadcasting/auth', $request)->assertForbidden();
        $this->getJson("/api/rooms/{$room->id}/sync")->assertForbidden();
    }

    public function test_gameplay_broadcasts_target_current_memberships_and_usable_tokens(): void
    {
        $host = User::factory()->create();
        $member = User::factory()->create();
        $case = GameCase::create(['title' => 'Realtime session', 'story' => 'Synthetic', 'XP_on_solve' => 10, 'is_published' => true]);
        $service = app(GameRoomService::class);
        $room = $service->createRoom($case, $host)->value;
        $service->joinRoom($room->invite_code, $member);
        $hostMembership = $room->users()->where('user_id', $host->id)->firstOrFail();
        $membership = $room->users()->where('user_id', $member->id)->firstOrFail();

        $hostToken = $host->createToken('host')->accessToken;
        $memberToken = $member->createToken('member')->accessToken;
        $expiredToken = $member->createToken('expired', ['*'], now()->subMinute())->accessToken;
        $agedToken = $member->createToken('aged')->accessToken;
        $agedToken->forceFill(['created_at' => now()->subDays(8)])->save();

        $hostChannel = 'private-'.RoomBroadcastChannels::name($room->id, $hostMembership->id, $hostToken->id);
        $memberChannel = 'private-'.RoomBroadcastChannels::name($room->id, $membership->id, $memberToken->id);
        $recipients = fn () => array_map(fn ($channel) => $channel->name, (new RoomUpdated(['room_id' => $room->id]))->broadcastOn());
        $this->assertEqualsCanonicalizing([$hostChannel, $memberChannel], $recipients());

        $this->assertNotNull($service->removeParticipant($room, $host, $membership->id));
        $this->assertSame([$hostChannel], $recipients());
        $notice = new RoomParticipantRemoved($room->id, $membership->id, $member->id);
        $this->assertSame([$memberChannel], array_map(fn ($channel) => $channel->name, $notice->broadcastOn()));
        $this->assertSame(['room_id' => $room->id], $notice->broadcastWith());

        $expiredChannel = 'private-'.RoomBroadcastChannels::name($room->id, $membership->id, $expiredToken->id);
        $foreignChannel = 'private-'.RoomBroadcastChannels::name($room->id + 1, $hostMembership->id, $hostToken->id);
        $wrongTokenChannel = 'private-'.RoomBroadcastChannels::name($room->id, $hostMembership->id, $memberToken->id);
        $client = Mockery::mock(Pusher::class);
        $client->shouldReceive('get')->once()->with('/channels', ['filter_by_prefix' => 'private-room.'])
            ->andReturn((object) ['channels' => (object) array_fill_keys(
                [$hostChannel, $memberChannel, $expiredChannel, $foreignChannel, $wrongTokenChannel],
                new \stdClass,
            )]);
        $broadcaster = Mockery::mock(PusherBroadcaster::class);
        $broadcaster->shouldReceive('getPusher')->once()->andReturn($client);
        $broadcaster->shouldReceive('broadcast')->once()->with([$hostChannel], 'RoomAccessRenewed', [
            'room_id' => $room->id, 'room_revision' => 2,
        ]);
        Broadcast::shouldReceive('connection')->once()->andReturn($broadcaster);
        app(RoomSocketRenewal::class)();

        $this->assertTrue($service->joinRoom($room->invite_code, $member)->isFailure());
        $this->assertCount(1, $recipients());
        $this->assertNotContains($memberChannel, $recipients());

        $hostToken->delete();
        $this->assertCount(0, $recipients());
        $this->assertNotContains($hostChannel, $recipients());
    }
}
