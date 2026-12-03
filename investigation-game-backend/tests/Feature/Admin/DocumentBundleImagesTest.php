<?php

namespace Tests\Feature\Admin;

use App\Models\Choice;
use App\Models\Evidence;
use App\Models\GameCase;
use App\Services\Case\CaseExportService;
use App\Services\MediaService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Admin\Concerns\ImportsCaseBundles;
use Tests\Support\CaseBundleFactory;
use Tests\TestCase;
use ZipArchive;

class DocumentBundleImagesTest extends TestCase
{
    use ImportsCaseBundles;
    use RefreshDatabase;

    private const IMAGE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

    private const PORTRAIT = 'template.values.portrait';

    private const DOCUMENT_URL = 'url';

    protected function setUp(): void
    {
        parent::setUp();
        $this->actingAsAdmin();
        Storage::fake('local');
        Http::preventStrayRequests();
    }

    #[DataProvider('storageFlags')]
    public function test_template_image_upload_accepts_the_storage_flag(string $flag): void
    {
        $case = GameCase::create(['title' => 'Template upload', 'story' => 'Story', 'XP_on_solve' => 100]);
        $bytes = base64_decode(self::IMAGE);
        $key = "case-media/{$case->id}/".hash('sha256', $bytes).'.png';

        $this->withHeaders(['Accept' => 'application/json'])->post('/api/admin/evidences', [
            'case_id' => (string) $case->id,
            'title' => 'Background check',
            'evidence_type' => 'document',
            'is_initial' => '0',
            'is_vital_for_conviction' => '0',
            'store_locally' => $flag,
            'metadata' => json_encode(['template' => ['id' => 'background_check', 'version' => 3, 'values' => ['subject' => 'Case subject']]]),
            'template_images' => ['portrait' => UploadedFile::fake()->createWithContent('image.png', $bytes)],
        ])->assertCreated()->assertJsonPath('evidence.metadata.template.values.portrait', '/api/'.$key);
        $this->assertSame($bytes, Storage::disk('local')->get($key));
    }

    public static function storageFlags(): array
    {
        return ['local requested' => ['1'], 'local not requested' => ['0']];
    }

    public function test_evidence_log_exhibit_photos_round_trip_across_pages(): void
    {
        $case = GameCase::create(['title' => 'Exhibit photos', 'story' => 'Story', 'XP_on_solve' => 100]);
        $photos = [
            'exhibit_1_photo' => base64_decode(self::IMAGE),
            'exhibit_5_photo' => base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVQIHWP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'),
        ];
        $metadata = ['template' => ['id' => 'evidence_log', 'version' => 1, 'values' => [
            'exhibit_1_description' => 'Brass key',
            'exhibit_2_description' => 'Matchbook',
            'exhibit_3_description' => 'Film strip',
            'exhibit_4_description' => 'Note',
            'exhibit_5_description' => 'Pocket watch',
        ]]];
        $this->withHeaders(['Accept' => 'application/json'])->post('/api/admin/evidences', [
            'case_id' => $case->id, 'title' => 'Evidence Log', 'evidence_type' => 'document',
            'is_initial' => true, 'is_vital_for_conviction' => false,
            'metadata' => $metadata,
            'template_images' => array_map(fn ($bytes) => UploadedFile::fake()->createWithContent('exhibit.png', $bytes), $photos),
        ])->assertCreated();

        $export = app(CaseExportService::class)->export($case);
        try {
            $zip = new ZipArchive;
            $this->assertTrue($zip->open($export));
            try {
                $manifest = json_decode($zip->getFromName('case.json'), true);
                $values = $manifest['evidences'][0]['metadata']['template']['values'];
                foreach ($photos as $key => $bytes) {
                    $this->assertStringStartsWith('media/evidences/', $values[$key]);
                    $this->assertSame($bytes, $zip->getFromName($values[$key]));
                }
            } finally {
                $zip->close();
            }

            $case->update(['title' => 'Exhibit photos source']);
            $imported = GameCase::findOrFail($this->importBundle($export)->assertCreated()->json('case_id'));
            $evidence = $imported->evidences()->firstOrFail();
            $this->assertTrue($evidence->is_initial);
            foreach ($photos as $key => $bytes) {
                $reference = $evidence->metadata['template']['values'][$key];
                $this->assertStringStartsWith("/api/case-media/{$imported->id}/", $reference);
                $this->assertSame($bytes, file_get_contents(app(MediaService::class)->localPath($reference)));
            }
        } finally {
            unlink($export);
        }
    }

    #[DataProvider('metadataFormats')]
    public function test_document_images_round_trip_without_the_source_files(bool $encoded): void
    {
        $metadata = $this->metadata('media/nested.png', 'media/top.png');
        $manifest = CaseBundleFactory::minimalManifest([
            'format_version' => 1,
            'case' => ['cover' => 'media/top.png'],
            'evidences' => [['title' => 'Document', 'evidence_type' => 'document', 'metadata' => $encoded ? json_encode($metadata) : $metadata]],
        ]);
        $nestedImage = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVQIHWP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC');
        $images = ['media/top.png' => base64_decode(self::IMAGE), 'media/nested.png' => $nestedImage];
        $bundle = CaseBundleFactory::build($manifest, $images);
        try {
            $response = $this->importBundle($bundle)->assertCreated();
            $source = GameCase::findOrFail($response->json('case_id'));
            $evidence = $source->evidences()->firstOrFail();
            $this->assertSame($source->getRawOriginal('img_url'), $evidence->metadata['url']);
            $this->assertNotSame($evidence->metadata['url'], Arr::get($evidence->metadata, self::PORTRAIT));
            $this->assertSame([], Storage::disk('local')->allDirectories('tmp'));
            $this->putJson("/api/admin/evidences/{$evidence->id}", [
                'case_id' => $source->id, 'title' => $evidence->title, 'evidence_type' => 'document',
                'metadata' => $evidence->metadata, 'is_initial' => false, 'is_vital_for_conviction' => false
            ])->assertOk();

            $export = app(CaseExportService::class)->export($source);
            try {
                $zip = new ZipArchive;
                $this->assertTrue($zip->open($export));
                $exported = json_decode($zip->getFromName('case.json'), true);
                $this->assertSame(1, $exported['format_version']);
                $this->assertSame(3, $zip->numFiles);
                foreach ([self::DOCUMENT_URL, self::PORTRAIT] as $path) {
                    $entry = Arr::get($exported['evidences'][0]['metadata'], $path);
                    $this->assertStringStartsWith('media/', $entry);
                    $this->assertSame($path === self::PORTRAIT ? $nestedImage : base64_decode(self::IMAGE), $zip->getFromName($entry));
                }
                $this->assertSame($exported['case']['cover'], $exported['evidences'][0]['metadata']['url']);
                $zip->close();

                Storage::disk('local')->deleteDirectory('case-media');
                $source->update(['title' => 'Source unavailable']);
                $response = $this->importBundle($export)->assertCreated();
                $copy = GameCase::findOrFail($response->json('case_id'))->evidences()->firstOrFail();
                foreach ([self::DOCUMENT_URL, self::PORTRAIT] as $path) {
                    $url = Arr::get($copy->metadata, $path);
                    $this->assertSame($path === self::PORTRAIT ? $nestedImage : base64_decode(self::IMAGE), file_get_contents(app(\App\Services\MediaService::class)->localPath($url)));
                }
                $this->assertNotSame($copy->metadata['url'], Arr::get($copy->metadata, self::PORTRAIT));
                $this->assertSame($evidence->metadata, $evidence->fresh()->metadata);
            } finally {
                unlink($export);
            }
        } finally {
            unlink($bundle);
        }
    }

    public static function metadataFormats(): array
    {
        return ['object' => [false], 'JSON string' => [true]];
    }

    #[DataProvider('invalidImages')]
    public function test_embedded_images_are_validated_before_persistence(mixed $url, ?string $bytes): void
    {
        $manifest = CaseBundleFactory::minimalManifest([
            'format_version' => 1,
            'evidences' => [['title' => 'Document', 'evidence_type' => 'document', 'metadata' => $this->metadata($url, 'media/top.png')]],
        ]);
        $files = ['media/top.png' => base64_decode(self::IMAGE)];
        if ($bytes !== null) {
            $files['media/invalid.png'] = $bytes;
        }
        $bundle = CaseBundleFactory::build($manifest, $files);
        try {
            $this->importBundle($bundle)->assertUnprocessable()
                ->assertJsonValidationErrors('evidences.0.metadata.'.self::PORTRAIT);
            $this->assertDatabaseCount('cases', 0);
            $this->assertSame([], Storage::disk('local')->allDirectories('tmp'));
            $this->assertDirectoryDoesNotExist(public_path('assets/cases'));
            Http::assertNothingSent();
        } finally {
            unlink($bundle);
        }
    }

    public static function invalidImages(): array
    {
        return [
            'missing' => ['media/missing.png', null],
            'traversal' => ['media/../case.json', null],
            'external URL' => ['https://other.test/image.png', null],
            'invalid bytes' => ['media/invalid.png', '<?php echo 1;'],
            'array URL' => [['media/invalid.png'], null],
        ];
    }

    #[DataProvider('importResults')]
    public function test_shared_embedded_images_use_the_import_cache_and_failure_cleanup(bool $fail): void
    {
        if ($fail) {
            Choice::creating(fn () => throw new \RuntimeException('Injected late graph failure'));
        }
        $manifest = CaseBundleFactory::minimalManifest([
            'format_version' => 1,
            'evidences' => [[
                'title' => 'Document', 'evidence_type' => 'document', 'img' => 'media/shared.png',
                'metadata' => $this->metadata('media/shared.png', 'media/shared.png'),
            ]],
        ]);
        $bundle = CaseBundleFactory::build($manifest, ['media/shared.png' => base64_decode(self::IMAGE)]);
        try {
            $response = $this->importBundle($bundle);
            if ($fail) {
                $response->assertStatus(500);
                $this->assertDatabaseCount('cases', 0);
                $this->assertDatabaseCount('evidences', 0);
                $this->assertSame([], Storage::disk('local')->allFiles('case-media'));
            } else {
                $response->assertCreated();
                $evidence = Evidence::firstOrFail();
                $stored = $evidence->getRawOriginal('img_url');
                $this->assertSame($stored, Arr::get($evidence->metadata, self::PORTRAIT));
                $this->assertSame($stored, Arr::get($evidence->metadata, self::DOCUMENT_URL));
                $this->assertSame(base64_decode(self::IMAGE), file_get_contents(app(\App\Services\MediaService::class)->localPath($stored)));
                $this->assertCount(1, Storage::disk('local')->allFiles('case-media'));
            }
            $this->assertSame([], Storage::disk('local')->allDirectories('tmp'));
        } finally {
            unlink($bundle);
        }
    }

    public static function importResults(): array
    {
        return [[false], [true]];
    }

    public function test_cleanup_preserves_template_references_until_the_last_image_is_removed(): void
    {
        config(['app.url' => 'https://game.test']);
        $case = GameCase::create(['title' => 'Shared images', 'story' => 'Story', 'XP_on_solve' => 10]);
        $disk = Storage::disk('local');
        $sharedKey = "case-media/{$case->id}/".str_repeat('a', 64).'.png';
        $unusedKey = "case-media/{$case->id}/".str_repeat('b', 64).'.png';
        $disk->put($sharedKey, base64_decode(self::IMAGE));
        $disk->put($unusedKey, base64_decode(self::IMAGE));
        $url = '/api/'.$sharedKey;
        $unused = '/api/'.$unusedKey;
        $first = Evidence::create(['case_id' => $case->id, 'title' => 'Cover', 'evidence_type' => 'image', 'img_url' => $url]);
        $document = Evidence::create([
            'case_id' => $case->id, 'title' => 'Document', 'evidence_type' => 'document',
            'metadata' => $this->metadata($unused, 'https://game.test'.$url),
        ]);
        $this->deleteJson("/api/admin/evidences/{$first->id}")->assertOk();
        $disk->assertExists($sharedKey);

        $retained = $document->replicate();
        $retained->save();
        $this->putJson("/api/admin/evidences/{$document->id}", [
            'case_id' => $case->id, 'title' => 'Document', 'evidence_type' => 'document',
            'is_initial' => false, 'is_vital_for_conviction' => false,
            'metadata' => ['template' => ['id' => 'background_check', 'version' => 3, 'values' => ['subject' => 'No images']]],
        ])->assertOk();
        $disk->assertExists($sharedKey);
        $disk->assertExists($unusedKey);

        $this->putJson("/api/admin/evidences/{$retained->id}", [
            'case_id' => $case->id, 'title' => 'Document', 'evidence_type' => 'document',
            'is_initial' => false, 'is_vital_for_conviction' => false,
            'metadata' => ['template' => ['id' => 'background_check', 'version' => 3, 'values' => ['subject' => 'With portrait', 'portrait' => $unused]]],
        ])->assertOk();
        $disk->assertMissing($sharedKey);
        $disk->assertExists($unusedKey);

        $this->deleteJson("/api/admin/evidences/{$retained->id}")->assertOk();
        $disk->assertMissing($sharedKey);
        $disk->assertMissing($unusedKey);
    }

    private function metadata(mixed $portrait, string $url): array
    {
        return ['url' => $url, 'template' => [
            'id' => 'background_check',
            'version' => 3,
            'values' => ['subject' => 'Case subject', 'portrait' => $portrait],
        ]];
    }
}
