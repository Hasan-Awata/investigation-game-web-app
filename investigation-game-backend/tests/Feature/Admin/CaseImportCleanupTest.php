<?php

namespace Tests\Feature\Admin;

use App\Models\Choice;
use App\Models\GameCase;
use App\Services\MediaService;
use Cloudinary\Cloudinary;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Mockery;
use Tests\Feature\Admin\Concerns\ImportsCaseBundles;
use Tests\Support\CaseBundleFactory;
use Tests\TestCase;

class CaseImportCleanupTest extends TestCase
{
    use ImportsCaseBundles;
    use RefreshDatabase;

    private const IMAGE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

    protected function setUp(): void
    {
        parent::setUp();
        $this->actingAsAdmin();
        Storage::fake('local');
    }

    public function test_one_image_can_be_shared_across_all_entities_locally(): void
    {
        $manifest = CaseBundleFactory::characterManifest([
            'case' => ['cover' => 'media/shared.png', 'map' => 'media/shared.png'],
            'evidences' => [['title' => 'Image', 'evidence_type' => 'image', 'img' => 'media/shared.png']],
            'characters' => [['name' => 'Witness', 'img' => 'media/shared.png']],
        ]);
        $manifest['zones'][0]['levels'][0]['img'] = 'media/shared.png';
        $manifest['zones'][0]['levels'][0]['nodes'][0]['img'] = 'media/shared.png';
        $bundle = CaseBundleFactory::build($manifest, ['media/shared.png' => base64_decode(self::IMAGE)]);

        $response = $this->importBundle($bundle)->assertCreated();
        $case = GameCase::findOrFail($response->json('case_id'));
        $url = $case->getRawOriginal('img_url');
        $this->assertSame($url, $case->getRawOriginal('map_url'));
        $this->assertSame($url, $case->evidences()->firstOrFail()->getRawOriginal('img_url'));
        $this->assertSame($url, $case->characters()->firstOrFail()->getRawOriginal('img_url'));
        $level = $case->levels()->firstOrFail();
        $this->assertSame($url, $level->getRawOriginal('img_url'));
        $this->assertSame($url, $level->questions()->firstOrFail()->getRawOriginal('img_url'));
        $this->assertSame(base64_decode(self::IMAGE), file_get_contents(app(\App\Services\MediaService::class)->localPath($url)));
        $this->assertCount(1, Storage::disk('local')->allFiles('case-media'));

        $this->importBundle($bundle)->assertUnprocessable()->assertJsonValidationErrors('case.title');
        $this->assertFileExists(app(MediaService::class)->localPath($url));
        $this->assertSame([], Storage::disk('local')->allFiles('tmp'));
    }

    public function test_copying_input_preserves_it_and_only_tracks_new_local_files(): void
    {
        $source = public_path('input.png');
        file_put_contents($source, base64_decode(self::IMAGE));
        $media = app(MediaService::class);
        $existing = $media->storeFromPath($source, 'input.png', 'Existing', 'Cover', true, caseId: 1);
        $this->assertFileExists($source);

        $created = [];
        $this->assertSame($existing, $media->storeFromPath($source, 'input.png', 'Existing', 'Cover', true, caseId: 1, createdMedia: $created));
        $this->assertSame([], $created);
        $new = $media->storeFromPath($source, 'input.png', 'New', 'Map', true, caseId: 2, createdMedia: $created);
        $this->assertSame([$new], $created);
        $media->delete($new);
        $this->assertFileExists(app(MediaService::class)->localPath($existing));
        $this->assertFileExists($source);
    }

    public function test_late_failure_rolls_back_the_graph_and_removes_only_new_media(): void
    {
        $existing = '/assets/cases/existing/Cover/keep.png';
        File::ensureDirectoryExists(dirname(public_path($existing)));
        file_put_contents(public_path($existing), 'keep');
        $preserved = GameCase::create(['title' => 'Existing', 'story' => 'Story', 'XP_on_solve' => 10, 'img_url' => $existing]);
        $fail = true;
        Choice::creating(function () use (&$fail): void {
            if ($fail) {
                throw new \RuntimeException('Injected graph failure');
            }
        });
        $manifest = CaseBundleFactory::characterManifest([
            'evidences' => [['title' => 'Image', 'evidence_type' => 'image']],
            'characters' => [['img' => 'media/portrait.png']],
        ]);
        $bundle = CaseBundleFactory::build($manifest, ['media/portrait.png' => base64_decode(self::IMAGE)]);

        $this->importBundle($bundle)->assertStatus(500);
        $this->assertDatabaseCount('cases', 1);
        foreach (['evidences', 'characters', 'zones', 'levels', 'questions', 'choices'] as $table) {
            $this->assertDatabaseCount($table, 0);
        }
        $this->assertSame($existing, $preserved->fresh()->getRawOriginal('img_url'));
        $this->assertSame('keep', file_get_contents(public_path($existing)));
        $this->assertCount(1, File::allFiles(public_path('assets/cases')));
        $this->assertSame([], Storage::disk('local')->allDirectories('tmp'));
        $this->assertSame([], Storage::disk('local')->allFiles('case-media'));

        $fail = false;
        $response = $this->importBundle($bundle)->assertCreated();
        $case = GameCase::findOrFail($response->json('case_id'));
        $portrait = $case->characters()->sole()->getRawOriginal('img_url');
        $this->assertFileExists(app(MediaService::class)->localPath($portrait));
    }

    public function test_existing_public_directory_does_not_interfere_with_import(): void
    {
        $path = public_path('assets/cases/1-factory-case/Cover/keep.png');
        File::ensureDirectoryExists(dirname($path));
        file_put_contents($path, 'keep');
        $manifest = CaseBundleFactory::minimalManifest(['case' => ['cover' => 'media/image.png']]);

        $this->importBundle(CaseBundleFactory::build($manifest, ['media/image.png' => base64_decode(self::IMAGE)]))
            ->assertCreated();

        $this->assertDatabaseCount('cases', 1);
        $cover = GameCase::query()->sole()->getRawOriginal('img_url');
        $this->assertFileExists(app(MediaService::class)->localPath($cover));
        $this->assertSame('keep', file_get_contents($path));
        $this->assertCount(1, File::allFiles(public_path('assets/cases')));
    }

    public function test_local_storage_failure_is_not_treated_as_missing_optional_media(): void
    {
        $obstruction = Storage::disk('local')->path('case-media');
        file_put_contents($obstruction, 'obstruction');
        $manifest = CaseBundleFactory::minimalManifest(['case' => ['cover' => 'media/image.png']]);

        $this->importBundle(CaseBundleFactory::build($manifest, ['media/image.png' => base64_decode(self::IMAGE)]))
            ->assertUnprocessable()->assertJsonValidationErrors('media');

        $this->assertDatabaseCount('cases', 0);
        $this->assertSame('obstruction', file_get_contents($obstruction));
    }

    public function test_null_storage_result_fails_the_import(): void
    {
        $this->partialMock(MediaService::class, function (Mockery\MockInterface $mock): void {
            $mock->shouldReceive('storeFromPath')->once()->andReturnNull();
        });
        $manifest = CaseBundleFactory::minimalManifest(['case' => ['cover' => 'media/image.png']]);

        $this->importBundle(CaseBundleFactory::build($manifest, ['media/image.png' => base64_decode(self::IMAGE)]))
            ->assertUnprocessable()->assertJsonValidationErrors('media');

        $this->assertDatabaseCount('cases', 0);
    }

    public function test_legacy_remote_storage_option_still_keeps_new_media_private(): void
    {
        $cloudinary = Mockery::mock(Cloudinary::class);
        $cloudinary->shouldNotReceive('uploadApi');
        $this->app->instance(Cloudinary::class, $cloudinary);
        $manifest = CaseBundleFactory::minimalManifest(['case' => ['cover' => 'media/image.png']]);
        $bundle = CaseBundleFactory::build($manifest, ['media/image.png' => base64_decode(self::IMAGE)]);

        try {
            $case = GameCase::findOrFail($this->importBundle($bundle, false)->assertCreated()->json('case_id'));
            $this->assertStringStartsWith('/api/case-media/', $case->getRawOriginal('img_url'));
            $this->assertCount(1, Storage::disk('local')->allFiles('case-media'));
            $this->assertDirectoryDoesNotExist(public_path('assets/cases'));
        } finally {
            unlink($bundle);
        }
    }

    public function test_cleanup_failure_is_logged_and_does_not_hide_the_import_failure(): void
    {
        Log::spy();
        $this->partialMock(MediaService::class, function (Mockery\MockInterface $mock): void {
            $mock->shouldReceive('delete')->once()->andThrow(new \RuntimeException('Injected cleanup failure'));
        });
        Choice::creating(fn () => throw new \RuntimeException('Injected graph failure'));
        $manifest = CaseBundleFactory::minimalManifest(['case' => ['cover' => 'media/image.png']]);

        $this->importBundle(CaseBundleFactory::build($manifest, ['media/image.png' => base64_decode(self::IMAGE)]))->assertStatus(500);

        $this->assertDatabaseCount('cases', 0);
        Log::shouldHaveReceived('warning')->with('Failed to clean up media from a failed case import.')->once();
        $this->assertSame([], Storage::disk('local')->allDirectories('tmp'));
    }
}
