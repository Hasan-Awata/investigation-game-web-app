<?php

namespace Tests\Feature;

use App\Models\GameCase;
use App\Models\User;
use App\Services\GameRoomService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use OTPHP\TOTP;
use Tests\TestCase;

final class SecurityFollowupTest extends TestCase
{
    use RefreshDatabase;

    public function test_visible_enrollment_prompt_still_rejects_invalid_authenticator_codes(): void
    {
        $admin = User::factory()->create(['is_admin' => true]);

        $this->artisan('admin:enroll', ['user_id' => $admin->id, '--show-code-input' => true])
            ->expectsQuestion('Authenticator code (visible as you type)', 'invalid')
            ->expectsOutput('The authenticator code could not be verified.')
            ->assertExitCode(1);

        $this->assertDatabaseMissing('admin_authenticators', ['user_id' => $admin->id]);
    }

    public function test_login_rejects_password_verified_before_recovery_and_preserves_new_session(): void
    {
        $oldPassword = 'old-fixture-password';
        $admin = User::factory()->create(['password' => $oldPassword]);
        $admin->forceFill(['is_admin' => true])->save();
        $revokedToken = $admin->createToken('game-client');
        $hasher = Hash::driver();
        $resetHash = $hasher->make('new-fixture-password');
        $replacementTokenId = null;

        Hash::partialMock()->shouldReceive('check')->once()->with($oldPassword, $admin->password)
            ->andReturnUsing(function (string $password, string $hash) use ($hasher, $admin, $resetHash, &$replacementTokenId): bool {
                $verified = $hasher->check($password, $hash);
                DB::transaction(function () use ($admin, $resetHash): void {
                    DB::table('users')->where('id', $admin->id)->update(['password' => $resetHash]);
                    $admin->tokens()->delete();
                });
                $replacementTokenId = $admin->createToken('game-client')->accessToken->id;

                return $verified;
            });

        $this->postJson('/api/login', ['email' => $admin->email, 'password' => $oldPassword])
            ->assertUnauthorized()
            ->assertExactJson(['error' => 'Authentication Failed', 'message' => 'Invalid credentials provided.']);

        $this->assertDatabaseMissing('personal_access_tokens', ['id' => $revokedToken->accessToken->id]);
        $this->assertSame([$replacementTokenId], $admin->tokens()->pluck('id')->all());
    }

    public function test_existing_members_can_resume_after_unpublishing(): void
    {
        $host = User::factory()->create(['XP' => 0]);
        $player = User::factory()->create(['XP' => 0]);
        $case = GameCase::create(['title' => 'Local fixture', 'story' => 'Story', 'is_published' => true, 'XP_on_solve' => 10]);
        $room = app(GameRoomService::class)->createPublishedRoom($case, $host)->value;
        $join = ['invite_code' => $room->invite_code];
        $this->actingAs($player)->postJson('/api/rooms/join', $join)->assertOk();
        $case->update(['is_published' => false]);
        $this->postJson("/api/rooms/{$room->id}/leave", ['reason' => 'pagehide'])->assertOk();
        $this->getJson('/api/cases')->assertOk()->assertJsonCount(0, 'cases');
        $resume = $this->getJson('/api/rooms/resumable')->assertOk()
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertExactJson([
                'sessions' => [[
                    'id' => $room->id,
                    'case_title' => $case->title,
                    'created_at' => $room->fresh()->created_at->toISOString(),
                    'invite_code' => $room->invite_code,
                ]],
                'next_before_id' => null,
            ])->json('sessions.0.invite_code');
        $this->postJson('/api/rooms/join', ['invite_code' => $resume])->assertOk()->assertJsonPath('room.id', $room->id);
        $this->postJson('/api/rooms/restart', [...$join, 'case_id' => $case->id])->assertConflict();
        $this->actingAs(User::factory()->create(['XP' => 200]));
        $this->getJson('/api/rooms/resumable')->assertOk()->assertJsonCount(0, 'sessions');
        $this->postJson('/api/rooms/join', $join)->assertNotFound();
        $this->actingAs($host)->deleteJson("/api/rooms/{$room->id}/members/".$room->users()->where('user_id', $player->id)->firstOrFail()->id)
            ->assertOk();
        $this->actingAs($player)->getJson('/api/rooms/resumable')->assertOk()->assertJsonCount(0, 'sessions');
    }

    public function test_resumable_rooms_require_authentication_and_page_only_active_unpublished_memberships(): void
    {
        $this->getJson('/api/rooms/resumable')->assertUnauthorized();
        $player = User::factory()->create();
        $roomService = app(GameRoomService::class);
        $publishedCase = GameCase::create(['title' => 'Published', 'story' => 'Fixture', 'is_published' => true, 'XP_on_solve' => 10]);
        $unpublishedCase = GameCase::create(['title' => 'Unpublished', 'story' => 'Fixture', 'is_published' => false, 'XP_on_solve' => 10]);
        $roomService->createRoom($publishedCase, $player);
        $roomService->createRoom($unpublishedCase, $player)->value->update(['status' => 'solved']);
        $rooms = collect(range(1, 21))->map(fn () => $roomService->createRoom($unpublishedCase, $player)->value);
        $roomService->createRoom($unpublishedCase, User::factory()->create());
        $roomWithoutMembership = $roomService->createRoom($unpublishedCase, $player)->value;
        $roomWithoutMembership->users()->delete();

        $this->actingAs($player);
        $this->getJson('/api/rooms/resumable?before_id=0')->assertUnprocessable();
        $first = $this->getJson('/api/rooms/resumable')->assertOk()->assertJsonCount(20, 'sessions');
        $this->assertSame($rooms->slice(1)->reverse()->pluck('id')->all(), array_column($first->json('sessions'), 'id'));
        $this->assertSame($rooms[1]->id, $first->json('next_before_id'));
        $this->getJson('/api/rooms/resumable?before_id='.$first->json('next_before_id'))
            ->assertOk()->assertJsonCount(1, 'sessions')
            ->assertJsonPath('sessions.0.id', $rooms[0]->id)->assertJsonPath('next_before_id', null);
    }

    public function test_room_file_access_follows_evidence_release(): void
    {
        Storage::fake('local');
        $host = User::factory()->create();
        $other = User::factory()->create();
        $case = GameCase::create(['title' => 'Media fixture', 'story' => 'Story', 'is_published' => true, 'XP_on_solve' => 10]);
        $room = app(GameRoomService::class)->createPublishedRoom($case, $host)->value;
        foreach ([
            ['image', 'img_url', 'png', 'image/png'],
            ['audio', 'audio_url', 'ogg', 'audio/ogg'],
        ] as [$type, $field, $extension, $mime]) {
            $key = "case-media/{$case->id}/".str_repeat('1', 64).'.'.$extension;
            Storage::disk('local')->put($key, 'fixture');
            $evidence = $case->evidences()->create(['title' => 'Fixture', 'evidence_type' => $type, $field => "/api/{$key}"]);
            $url = "/api/{$key}?room={$room->id}";
            $this->actingAs($host)->getJson($url)->assertNotFound();
            $room->unlockedEvidences()->attach($evidence->id);
            $this->get($url)->assertOk()
                ->assertHeader('X-Content-Type-Options', 'nosniff')
                ->assertHeader('Cache-Control', 'no-store, private')
                ->assertHeader('Content-Type', $mime);
            $this->actingAs($other)->getJson($url)->assertNotFound();
        }
    }

    public function test_admin_grant_requires_a_fresh_second_factor_and_the_original_token(): void
    {
        $admin = User::factory()->create(['password' => 'local-fixture-password']);
        $admin->forceFill(['is_admin' => true])->save();
        $otp = TOTP::generate();
        DB::table('admin_authenticators')->insert([
            'user_id' => $admin->id, 'secret' => Crypt::encryptString($otp->getSecret()),
            'last_step' => 0, 'recovery_hashes' => '[]',
        ]);
        $token = $admin->createToken('local-fixture');
        $this->withToken($token->plainTextToken)->getJson('/api/admin/cases')->assertStatus(428);
        $body = ['password' => 'local-fixture-password', 'code' => $otp->at(now()->timestamp)];
        $response = $this->postJson('/api/admin/session', $body)->assertOk();
        $this->postJson('/api/admin/session', $body)->assertUnprocessable();
        $this->withHeader('X-Admin-Grant', $response->json('grant'))->getJson('/api/admin/cases')->assertOk();
        $replacement = $admin->createToken('replacement-fixture');
        $this->app['auth']->forgetGuards();
        $this->withToken($replacement->plainTextToken)->getJson('/api/admin/cases')->assertStatus(428);
        $admin->forceFill(['is_admin' => false])->save();
        $this->assertDatabaseMissing('admin_grants', ['token_id' => $token->accessToken->id]);
    }

    public function test_legacy_media_inventory_and_verified_copy_leave_the_original_available_for_cutover(): void
    {
        $disk = Storage::fake('local');
        $this->app->usePublicPath($disk->path('legacy-public'));
        $case = GameCase::create(['title' => 'Legacy fixture', 'story' => 'Story', 'XP_on_solve' => 10]);
        $legacy = "/assets/cases/{$case->id}-legacy-fixture/Cover/cover.png";
        $bytes = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=');
        $case->update(['img_url' => $legacy]);
        $disk->put('legacy-public'.$legacy, $bytes);
        $options = ['case_id' => $case->id];
        $this->artisan('case:privatize-media', $options)->assertSuccessful();
        $this->assertSame($legacy, $case->fresh()->getRawOriginal('img_url'));
        $this->assertSame([], $disk->allFiles('case-media'));
        $this->artisan('case:privatize-media', $options + [
            '--apply' => true, '--confirm-database' => DB::connection()->getDatabaseName(),
        ])->assertSuccessful();
        $protected = $case->fresh()->getRawOriginal('img_url');
        $this->assertStringStartsWith('/api/case-media/', $protected);
        $this->assertSame($bytes, $disk->get(substr($protected, 5)));
        $disk->assertExists('legacy-public'.$legacy);
    }
}
