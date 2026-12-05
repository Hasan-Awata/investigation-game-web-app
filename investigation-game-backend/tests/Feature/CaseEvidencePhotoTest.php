<?php

namespace Tests\Feature;

use App\Models\Evidence;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class CaseEvidencePhotoTest extends TestCase
{
    use RefreshDatabase;

    public function test_scoped_photo_requires_a_current_participant_and_an_unlocked_matching_evidence(): void
    {
        $disk = Storage::fake('local');
        $host = User::factory()->create();
        $case = GameCase::create(['title' => 'Photo case', 'story' => 'Story', 'XP_on_solve' => 100]);
        $room = GameRoom::create(['case_id' => $case->id, 'host_user_id' => $host->id, 'invite_code' => 'PHOTOS', 'status' => 'active']);
        $room->users()->create(['user_id' => $host->id, 'role' => 'host']);
        $asset = str_repeat('a', 64).'.png';
        $reference = "/api/case-media/{$case->id}/{$asset}";
        $disk->put("case-media/{$case->id}/{$asset}", base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='));
        $evidence = Evidence::create([
            'title' => 'Evidence Log',
            'case_id' => $case->id,
            'evidence_type' => 'document',
            'metadata' => ['template' => ['id' => 'evidence_log', 'version' => 2, 'values' => ['exhibits' => [['description' => 'Exhibit', 'photo' => $reference]]]]],
        ]);
        $url = "{$reference}?room={$room->id}&evidence={$evidence->id}";
        $this->actingAs($host, 'sanctum');
        $this->get($url)->assertNotFound();

        $room->unlockedEvidences()->attach($evidence->id);
        $this->get($url)->assertOk()->assertHeader('Cache-Control', 'no-store, private')
            ->assertHeader('Content-Type', 'image/png');
        $this->get("{$reference}?room={$room->id}&evidence[]=$evidence->id")->assertNotFound();

        $evidence->update(['metadata' => ['url' => $reference]]);
        $this->get($url)->assertNotFound();
        $evidence->update(['metadata' => ['template' => ['id' => 'evidence_log', 'version' => 2, 'values' => ['exhibits' => [['description' => 'Exhibit', 'photo' => $reference]]]]]]);
        $room->users()->where('user_id', $host->id)->delete();
        $this->get($url)->assertNotFound();
    }
}
