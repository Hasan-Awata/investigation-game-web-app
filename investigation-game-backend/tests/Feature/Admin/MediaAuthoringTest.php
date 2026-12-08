<?php

namespace Tests\Feature\Admin;

use App\Models\Evidence;
use App\Models\GameCase;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\Support\ImageFixture;
use Tests\TestCase;

final class MediaAuthoringTest extends TestCase
{
    use ActsAsAdmin;
    use RefreshDatabase;

    private const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

    private const REPLACEMENT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVQIHWP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

    private const CASE_DATA = [
        'title' => 'Map fixture', 'story' => 'Story', 'XP_on_solve' => 10, 'rating_stars' => 5,
        'age_rating' => 'All', 'estimated_playtime' => '10 min', 'difficulty' => 'Easy',
        'author_name' => 'Test', 'is_published' => false,
    ];

    protected function setUp(): void
    {
        parent::setUp();

        config(['app.url' => 'https://game.test']);
        Storage::fake('local');
        $this->actingAsAdmin();
    }

    public function test_case_map_attaches_replaces_and_clears_while_preserving_shared_media(): void
    {
        $created = $this->post('/api/admin/cases', self::CASE_DATA + [
            'image' => $this->map(), 'map' => $this->map(), 'clear_map' => '1',
        ], ['Accept' => 'application/json'])->assertCreated()->json('case');
        $id = $created['id'];
        $map = $created['map_url'];
        $this->assertSame($created['img_url'], $map);
        $this->assertStringStartsWith("https://game.test/api/case-media/{$id}/", $map);
        $this->getJson(str_replace('https://game.test/api/', '/api/admin/', $map))->assertOk()
            ->assertHeader('Content-Type', 'image/png');

        $path = "/api/admin/cases/{$id}";
        $this->putJson($path, self::CASE_DATA)->assertOk()->assertJsonPath('case.map_url', $map);
        $this->putJson($path, self::CASE_DATA + ['clear_map' => 'yes'])->assertUnprocessable()
            ->assertJsonValidationErrors('clear_map');
        $this->putJson($path, self::CASE_DATA + ['map_url' => $map])->assertUnprocessable()
            ->assertJsonValidationErrors('map_url');
        $this->post($path, self::CASE_DATA + [
            '_method' => 'PUT', 'map' => UploadedFile::fake()->createWithContent('invalid.png', 'invalid'),
        ], ['Accept' => 'application/json'])->assertUnprocessable()->assertJsonValidationErrors('map');
        foreach ([[1279, 720], [1280, 719]] as [$width, $height]) {
            $this->post($path, self::CASE_DATA + [
                '_method' => 'PUT', 'map' => $this->map($width, $height),
            ], ['Accept' => 'application/json'])->assertUnprocessable()->assertJsonValidationErrors('map');
        }
        $this->assertSame($map, GameCase::findOrFail($id)->map_url);

        $replacement = $this->post($path, self::CASE_DATA + [
            '_method' => 'PUT', 'map' => $this->map(comment: 'Replacement'), 'clear_map' => '1',
        ], ['Accept' => 'application/json'])->assertOk()->json('case.map_url');
        $this->assertNotSame($map, $replacement);
        $this->assertNotNull($replacement);
        $disk = Storage::disk('local');
        $disk->assertExists([$this->key($map), $this->key($replacement)]);

        $this->putJson($path, self::CASE_DATA + ['clear_map' => true])->assertOk()->assertJsonPath('case.map_url', null);
        $disk->assertMissing($this->key($replacement));
        $disk->assertExists($this->key($map));

        $this->post($path, self::CASE_DATA + ['_method' => 'PUT', 'map' => $this->map(comment: 'Replacement')],
            ['Accept' => 'application/json'])->assertOk()->assertJsonPath('case.map_url', $replacement);
        $this->deleteJson($path)->assertOk();
        $disk->assertMissing([$this->key($map), $this->key($replacement)]);
    }

    public function test_case_with_existing_small_map_can_still_be_edited(): void
    {
        $case = $this->post('/api/admin/cases', self::CASE_DATA + ['image' => $this->image()],
            ['Accept' => 'application/json'])->assertCreated()->json('case');
        $record = GameCase::findOrFail($case['id']);
        $record->forceFill(['map_url' => $record->getRawOriginal('img_url')])->save();

        $this->putJson('/api/admin/cases/'.$case['id'], self::CASE_DATA)
            ->assertOk()->assertJsonPath('case.map_url', $case['img_url']);
    }

    #[DataProvider('mutations')]
    public function test_failed_case_save_rolls_back_both_media_and_record_changes(bool $updating): void
    {
        $case = $updating ? $this->post('/api/admin/cases', self::CASE_DATA + ['map' => $this->map()],
            ['Accept' => 'application/json'])->assertCreated()->json('case') : null;
        GameCase::updating(static fn () => throw new RuntimeException('Fixture persistence failure.'));
        $this->post($case ? '/api/admin/cases/'.$case['id'] : '/api/admin/cases', self::CASE_DATA + [
            ...($case ? ['_method' => 'PUT'] : []),
            'map' => $this->map(comment: 'Replacement'),
            'image' => $this->image(),
        ], ['Accept' => 'application/json'])->assertServerError();

        $this->assertDatabaseCount('cases', $updating ? 1 : 0);
        $this->assertSame($case ? [$this->key($case['map_url'])] : [], Storage::disk('local')->allFiles('case-media'));
        if ($case) {
            $this->assertSame($case['map_url'], GameCase::findOrFail($case['id'])->map_url);
            $this->getJson(str_replace('https://game.test/api/', '/api/admin/', $case['map_url']))->assertOk();
        }
    }

    public static function mutations(): array
    {
        return ['create' => [false], 'update' => [true]];
    }

    #[DataProvider('evidenceAttachments')]
    public function test_evidence_attachment_omission_replacement_and_removal(string $type, string $url, string $clear): void
    {
        $case = GameCase::create(self::CASE_DATA);
        $data = ['case_id' => $case->id, 'title' => 'Evidence', 'evidence_type' => $type,
            'is_initial' => false, 'is_vital_for_conviction' => false];
        $created = $this->post('/api/admin/evidences', $data + [
            $type => $this->attachment($type, false), $clear => '1',
        ], ['Accept' => 'application/json'])->assertCreated()->json('evidence');
        $path = '/api/admin/evidences/'.$created['id'];
        $old = $created[$url];
        $this->assertNotNull($old);
        $this->putJson($path, $data)->assertOk()->assertJsonPath("evidence.{$url}", $old);

        $replacement = $this->post($path, $data + [
            '_method' => 'PUT', $type => $this->attachment($type, true), $clear => '1',
        ], ['Accept' => 'application/json'])->assertOk()->json("evidence.{$url}");
        $this->assertNotNull($replacement);
        $this->assertNotSame($old, $replacement);
        Storage::disk('local')->assertMissing($this->key($old));
        Storage::disk('local')->assertExists($this->key($replacement));
        $this->putJson($path, $data + [$clear => true])->assertOk()->assertJsonPath("evidence.{$url}", null);
        Storage::disk('local')->assertMissing($this->key($replacement));
    }

    public static function evidenceAttachments(): array
    {
        return ['image' => ['image', 'img_url', 'clear_img'], 'audio' => ['audio', 'audio_url', 'clear_audio']];
    }

    public function test_failed_evidence_replacement_keeps_the_saved_download_available(): void
    {
        $case = GameCase::create(self::CASE_DATA);
        $data = ['case_id' => $case->id, 'title' => 'Evidence', 'evidence_type' => 'image',
            'is_initial' => false, 'is_vital_for_conviction' => false];
        $saved = $this->post('/api/admin/evidences', $data + ['image' => $this->image()],
            ['Accept' => 'application/json'])->assertCreated()->json('evidence');
        Evidence::updating(static fn () => throw new RuntimeException('Fixture persistence failure.'));

        $this->post('/api/admin/evidences/'.$saved['id'], $data + [
            '_method' => 'PUT', 'image' => $this->image(self::REPLACEMENT),
        ], ['Accept' => 'application/json'])->assertServerError();
        $this->assertSame($saved['img_url'], Evidence::findOrFail($saved['id'])->img_url);
        $this->assertSame([$this->key($saved['img_url'])], Storage::disk('local')->allFiles('case-media'));
        $this->getJson(str_replace('https://game.test/api/', '/api/admin/', $saved['img_url']))->assertOk();
    }

    private function attachment(string $type, bool $replacement): UploadedFile
    {
        if ($type === 'image') {
            return $this->image($replacement ? self::REPLACEMENT : self::PNG);
        }

        $sample = $replacement ? "\x01\x80" : "\x80\x80";
        $wav = 'RIFF'.pack('V', 38).'WAVEfmt '.pack('VvvVVvv', 16, 1, 1, 8000, 8000, 1, 8)
            .'data'.pack('V', strlen($sample)).$sample;

        return UploadedFile::fake()->createWithContent('audio.wav', $wav);
    }

    private function map(int $width = 1280, int $height = 720, string $comment = ''): UploadedFile
    {
        return UploadedFile::fake()->createWithContent('map.png', ImageFixture::png($width, $height, $comment));
    }

    private function image(string $base64 = self::PNG): UploadedFile
    {
        return UploadedFile::fake()->createWithContent('map.png', base64_decode($base64));
    }

    private function key(string $url): string
    {
        return substr(parse_url($url, PHP_URL_PATH), strlen('/api/'));
    }
}
