<?php

namespace Tests\Feature\Admin;

use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Admin\Concerns\ImportsCaseBundles;
use Tests\Support\CaseBundleFactory;
use Tests\TestCase;

class EvidenceReadinessTest extends TestCase
{
    use ImportsCaseBundles;
    use RefreshDatabase;

    private GameCase $case;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = $this->actingAsAdmin();
        $this->case = GameCase::create(['title' => 'Evidence case', 'story' => 'Story', 'XP_on_solve' => 10]);
    }

    public static function choiceDependencies(): array
    {
        return [
            'unlock' => ['outcomes', 'unlock_evidence', false],
            'prerequisite' => ['requirements', 'required_evidence', true],
        ];
    }

    #[DataProvider('choiceDependencies')]
    public function test_deletion_preserves_evidence_used_by_a_choice(string $column, string $key, bool $stringId): void
    {
        $photo = $this->putMedia(self::png(), 'png');
        $evidence = $this->case->evidences()->create($this->evidencePayload('image') + ['img_url' => $photo]);
        $zone = $this->case->zones()->create(['title' => 'Zone', 'order_index' => 1]);
        $level = $zone->levels()->create(['title' => 'Scene', 'details' => '', 'order_index' => 1, 'is_initial' => true, 'presentation_type' => 'location']);
        $question = $level->questions()->create(['text' => 'Find the proof', 'order_index' => 1]);
        $choice = $question->choices()->create(['text' => '10,10|Check desk', $column => [$key => [$stringId ? (string) $evidence->id : $evidence->id]]]);

        $this->deleteJson("/api/admin/evidences/{$evidence->id}")->assertUnprocessable()
            ->assertJsonPath('errors.evidence.0', "Remove this evidence from choices {$choice->id} before deleting it.");
        $this->assertModelExists($evidence);
        $this->assertSame($choice->$column, $choice->fresh()->$column);
        Storage::disk('local')->assertExists(substr($photo, strlen('/api/')));

        $choice->delete();
        $this->deleteJson("/api/admin/evidences/{$evidence->id}")->assertOk();
        $this->assertModelMissing($evidence);
        Storage::disk('local')->assertMissing(substr($photo, strlen('/api/')));
    }

    public function test_deletion_preserves_evidence_already_held_by_an_active_room(): void
    {
        $evidence = $this->case->evidences()->create($this->evidencePayload('image'));
        $room = GameRoom::create([
            'case_id' => $this->case->id, 'host_user_id' => $this->admin->id,
            'invite_code' => 'EVTEST', 'status' => 'active',
        ]);
        $room->unlockedEvidences()->attach($evidence);

        $this->deleteJson("/api/admin/evidences/{$evidence->id}")->assertUnprocessable()->assertJsonValidationErrors('evidence');
        $this->assertModelExists($evidence);
        $this->assertTrue($room->unlockedEvidences()->whereKey($evidence->id)->exists());

        $room->update(['status' => 'solved']);
        $this->deleteJson("/api/admin/evidences/{$evidence->id}")->assertOk();
    }

    public function test_drafts_allow_missing_media_but_reject_wrong_type_and_foreign_references(): void
    {
        $photo = $this->putMedia(self::png(), 'png');
        $audio = $this->putMedia(self::wav(), 'wav');
        $other = GameCase::create(['title' => 'Other case', 'story' => 'Story', 'XP_on_solve' => 10]);
        $foreign = $this->putMedia(self::wav(), 'wav', $other->id);
        $endpoint = '/api/admin/evidences';
        $recording = $this->evidencePayload('audio');

        $this->postJson($endpoint, $recording)->assertCreated()->assertJsonPath('evidence.audio_url', null);
        $this->postJson($endpoint, $recording + ['audio_url' => $photo])->assertUnprocessable()->assertJsonValidationErrors('audio_url');
        $this->postJson($endpoint, $recording + ['audio_url' => $foreign])->assertUnprocessable()->assertJsonValidationErrors('audio_url');
        $this->postJson($endpoint, $recording + ['metadata' => ['url' => $photo]])->assertUnprocessable()->assertJsonValidationErrors('metadata.url');
        $this->postJson($endpoint, $this->evidencePayload('image') + ['img_url' => $audio])->assertUnprocessable()->assertJsonValidationErrors('img_url');
        $this->postJson($endpoint, $this->evidencePayload('image') + ['img_url' => $photo])->assertCreated();
        $this->postJson($endpoint, $recording + ['metadata' => ['url' => $audio]])->assertCreated();
    }

    public function test_publishing_checks_the_players_first_media_source_and_allows_repair(): void
    {
        $audio = $this->putMedia(self::wav(), 'wav');
        $photo = $this->putMedia(self::png(), 'png');
        $badPath = '/api/case-media/'.$this->case->id.'/'.str_repeat('a', 64).'.png';
        $picture = $this->case->evidences()->create($this->evidencePayload('image') + ['img_url' => $badPath]);
        $recording = $this->case->evidences()->create($this->evidencePayload('audio') + ['audio_url' => $photo, 'img_url' => $audio]);
        $endpoint = "/api/admin/cases/{$this->case->id}";
        $publication = [
            'title' => $this->case->title, 'story' => $this->case->story, 'XP_on_solve' => 10, 'rating_stars' => 5,
            'age_rating' => 'Unrated', 'estimated_playtime' => '60 minutes', 'difficulty' => 'Standard',
            'author_name' => 'Author', 'is_published' => true,
        ];

        $this->putJson($endpoint, $publication)->assertUnprocessable()
            ->assertJsonPath('errors.is_published.0', "Evidence #{$picture->id}. Select a playable image from this case.")
            ->assertJsonPath('errors.is_published.1', "Evidence #{$recording->id}. Select a playable audio file from this case.");
        $this->assertFalse($this->case->fresh()->is_published);

        $this->putJson("/api/admin/evidences/{$picture->id}", $this->evidencePayload('image') + ['img_url' => $photo])->assertOk();
        $this->putJson("/api/admin/evidences/{$recording->id}", $this->evidencePayload('audio') + ['clear_audio' => true])->assertOk();
        $this->putJson($endpoint, $publication)->assertOk()->assertJsonPath('case.is_published', true);

        $this->postJson('/api/admin/evidences', $this->evidencePayload('audio'))->assertUnprocessable()->assertJsonValidationErrors('audio_url');
        $this->putJson("/api/admin/evidences/{$recording->id}", $this->evidencePayload('audio') + ['clear_img' => true])
            ->assertUnprocessable()->assertJsonValidationErrors('audio_url');
        $this->assertSame($audio, $recording->fresh()->getRawOriginal('img_url'));
        Storage::disk('local')->assertExists(substr($audio, strlen('/api/')));
    }

    public function test_published_imports_validate_media_atomically_but_drafts_can_omit_it(): void
    {
        $manifest = CaseBundleFactory::minimalManifest([
            'case' => ['is_published' => true],
            'evidences' => [
                ['ref_id' => 'recording', 'title' => 'Recording', 'evidence_type' => 'audio', 'metadata' => ['url' => 'media/recording.wav']],
                ['ref_id' => 'photo', 'title' => 'Photo', 'evidence_type' => 'image'],
            ],
        ]);
        $media = ['media/recording.wav' => self::wav()];
        $zip = CaseBundleFactory::build($manifest, $media);
        try {
            $this->importBundle($zip)->assertUnprocessable()->assertJsonValidationErrors('evidences.1.img');
            $this->assertDatabaseMissing('cases', ['title' => $manifest['case']['title']]);
            $this->assertDatabaseCount('evidences', 0);
            $this->assertSame([], Storage::disk('local')->allFiles('case-media'));
        } finally {
            unlink($zip);
        }

        foreach ([false, true] as $publish) {
            $manifest['case']['is_published'] = $publish;
            if ($publish) {
                $manifest['case']['title'] = 'Complete published bundle';
                $manifest['evidences'][1]['img'] = 'media/photo.png';
                $media['media/photo.png'] = self::png();
            }
            $zip = CaseBundleFactory::build($manifest, $media);
            try {
                $id = $this->importBundle($zip)->assertCreated()->json('case_id');
                $imported = GameCase::findOrFail($id);
                $this->assertSame($publish, $imported->is_published);
                $this->assertStringEndsWith('.wav', $imported->evidences()->where('evidence_type', 'audio')->firstOrFail()->metadata['url']);
            } finally {
                unlink($zip);
            }
        }
    }

    private function evidencePayload(string $type): array
    {
        return [
            'case_id' => $this->case->id, 'title' => 'Clue', 'evidence_type' => $type,
            'is_initial' => true, 'is_vital_for_conviction' => false,
        ];
    }

    private function putMedia(string $bytes, string $extension, ?int $caseId = null): string
    {
        $caseId ??= $this->case->id;
        $key = "case-media/{$caseId}/".hash('sha256', $bytes).'.'.$extension;
        Storage::disk('local')->put($key, $bytes);

        return '/api/'.$key;
    }

    private static function png(): string
    {
        return base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=');
    }

    private static function wav(): string
    {
        return 'RIFF'.pack('V', 836).'WAVEfmt '.pack('VvvVVvv', 16, 1, 1, 8000, 8000, 1, 8)
            .'data'.pack('V', 800).str_repeat("\x80", 800);
    }
}
