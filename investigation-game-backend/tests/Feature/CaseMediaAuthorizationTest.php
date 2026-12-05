<?php

namespace Tests\Feature;

use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

class CaseMediaAuthorizationTest extends TestCase
{
    use ActsAsAdmin;
    use RefreshDatabase;

    private const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

    protected function setUp(): void
    {
        parent::setUp();

        config(['app.url' => 'https://game.test']);
        Storage::fake('local');
    }

    public function test_catalog_serves_only_the_published_canonical_cover_with_detected_mime(): void
    {
        $case = $this->createCase('Catalog');
        $bytes = base64_decode(self::PNG);
        $cover = $this->putMedia($case, $bytes, 'jpeg');
        $map = $this->putMedia($case, $bytes.'map');
        $case->update(['img_url' => $cover, 'map_url' => $map]);

        $this->getJson($cover)->assertUnauthorized();
        $this->authenticate(User::factory()->create());
        $this->assertImageResponse($this->getJson($cover), $bytes);
        $this->getJson($map)->assertNotFound();
        $this->getJson($cover.'?evidence=1')->assertNotFound();

        $case->update(['img_url' => 'https://elsewhere.test'.$cover]);
        $this->getJson($cover)->assertNotFound();
        $case->update(['img_url' => $cover, 'is_published' => false]);
        $this->getJson($cover)->assertNotFound();
    }

    public function test_admin_preview_and_authoring_require_the_role_and_a_grant_for_the_current_token(): void
    {
        $case = $this->createCase('Admin draft');
        $case->update(['is_published' => false]);
        $bytes = base64_decode(self::PNG);
        $reference = $this->putMedia($case, $bytes);
        $path = str_replace('/api/', '/api/admin/', $reference);
        $this->getJson($path)->assertUnauthorized();
        $this->authenticate(User::factory()->create());
        $this->getJson($path)->assertForbidden();

        $admin = $this->actingAsAdmin();
        $this->assertImageResponse($this->getJson($path), $bytes);
        $this->getJson($reference)->assertNotFound();

        $invalid = $this->putMedia($case, '<html>unsupported media</html>');
        $this->getJson(str_replace('/api/', '/api/admin/', $invalid))->assertNotFound();

        // The header still carries the original grant when the bearer token changes.
        $this->authenticate($admin);
        $this->getJson($path)->assertStatus(428)->assertJsonPath('error', 'ADMIN_GRANT_REQUIRED');
        $this->withoutHeader('X-Admin-Grant');
        $this->getJson($path)->assertStatus(428);
        $this->postJson('/api/admin/evidences', [])->assertStatus(428);
        $this->assertDatabaseCount('evidences', 0);
    }

    public function test_room_media_follows_current_membership_and_exact_exhibit_scope(): void
    {
        $case = $this->createCase('Room media');
        $otherCase = $this->createCase('Other case');
        $bytes = base64_decode(self::PNG);
        $photo = $this->putMedia($case, $bytes);
        $map = $this->putMedia($case, $bytes.'map');
        $exhibit = $this->putMedia($case, $bytes.'exhibit');
        $foreign = $this->putMedia($otherCase, $bytes.'foreign');
        $case->update(['map_url' => $map]);

        $image = $case->evidences()->create(['title' => 'Photo', 'evidence_type' => 'image', 'img_url' => $photo]);
        $metadata = ['template' => ['id' => 'evidence_log', 'version' => 2, 'values' => ['exhibits' => [['description' => 'Exhibit', 'photo' => $exhibit]]]]];
        $log = $case->evidences()->create(['title' => 'Log', 'evidence_type' => 'document', 'metadata' => $metadata]);
        $otherLog = $case->evidences()->create(['title' => 'Other log', 'evidence_type' => 'document', 'metadata' => $metadata]);

        [$host, $guest, $outsider] = User::factory()->count(3)->create()->all();
        $this->authenticate($host);
        $wrongCaseRoom = $this->postJson('/api/rooms', ['case_id' => $otherCase->id])->assertCreated()->json('room.id');
        $roomData = $this->postJson('/api/rooms', ['case_id' => $case->id])->assertCreated()->json('room');
        $room = GameRoom::findOrFail($roomData['id']);
        $scope = '?room='.$room->id;
        $scopedExhibit = $exhibit.$scope.'&evidence='.$log->id;

        $this->getJson($map.'?room='.$wrongCaseRoom)->assertNotFound();
        $this->getJson($foreign.$scope)->assertNotFound();
        $this->getJson($photo.$scope)->assertNotFound();
        $this->getJson($scopedExhibit)->assertNotFound();

        $this->authenticate($guest);
        $this->postJson('/api/rooms/join', ['invite_code' => $roomData['invite_code']])->assertOk();
        $this->authenticate($outsider);
        $sameCaseRoom = $this->postJson('/api/rooms', ['case_id' => $case->id])->assertCreated()->json('room.id');
        $room->unlockedEvidences()->attach([$image->id, $log->id]);
        $case->update(['is_published' => false]);

        foreach ([$guest, $host] as $member) {
            $this->authenticate($member);
            $this->assertImageResponse($this->getJson($photo.$scope), $bytes);
            $this->assertImageResponse($this->getJson($scopedExhibit), $bytes.'exhibit');
            $this->assertImageResponse($this->getJson($map.$scope), $bytes.'map');
        }
        $this->getJson($exhibit.$scope.'&evidence='.$otherLog->id)->assertNotFound();
        $this->getJson($exhibit.$scope.'&evidence='.$image->id)->assertNotFound();
        $this->getJson($photo.$scope.'&evidence='.$log->id)->assertNotFound();

        $this->authenticate($outsider);
        $this->getJson($photo.'?room='.$sameCaseRoom)->assertNotFound();
        $this->getJson($photo.$scope)->assertNotFound();
        $this->getJson($scopedExhibit)->assertNotFound();

        $this->authenticate($host);
        $membership = $room->users()->where('user_id', $guest->id)->firstOrFail();
        $this->deleteJson("/api/rooms/{$room->id}/members/{$membership->id}")->assertOk();
        $this->authenticate($guest);
        $this->getJson($photo.$scope)->assertNotFound();
        $this->getJson($scopedExhibit)->assertNotFound();
    }

    private function authenticate(User $user): void
    {
        $this->app['auth']->forgetGuards();
        $this->withToken($user->createToken('media-test')->plainTextToken);
    }

    private function createCase(string $title): GameCase
    {
        return GameCase::create(['title' => $title, 'story' => 'Story', 'XP_on_solve' => 10, 'is_published' => true]);
    }

    private function putMedia(GameCase $case, string $bytes, string $extension = 'png'): string
    {
        $key = "case-media/{$case->id}/".hash('sha256', $bytes).'.'.$extension;
        Storage::disk('local')->put($key, $bytes);

        return '/api/'.$key;
    }

    private function assertImageResponse(TestResponse $response, string $bytes): void
    {
        $response->assertOk()->assertHeader('Content-Type', 'image/png')
            ->assertHeader('X-Content-Type-Options', 'nosniff')
            ->assertHeader('Cache-Control', 'no-store, private');
        $this->assertInstanceOf(BinaryFileResponse::class, $response->baseResponse);
        $this->assertSame($bytes, $response->baseResponse->getFile()->getContent());
    }
}
