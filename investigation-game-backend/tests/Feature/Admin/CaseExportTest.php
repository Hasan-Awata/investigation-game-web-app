<?php

namespace Tests\Feature\Admin;

use App\Models\Evidence;
use App\Models\GameCase;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Mockery;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Admin\Concerns\ImportsCaseBundles;
use Tests\TestCase;
use ZipArchive;

class CaseExportTest extends TestCase
{
    use ImportsCaseBundles;
    use RefreshDatabase;

    private const FIXTURES = __DIR__.'/../../Fixtures/case-bundles';


    protected function setUp(): void
    {
        parent::setUp();

        $this->actingAsAdmin();

        Http::preventStrayRequests();
    }

    public function test_export_of_case_without_media_contains_only_manifest(): void
    {
        $this->importBundle(self::FIXTURES.'/minimal.zip')->assertStatus(201);

        $case = GameCase::where('title', 'Minimal Case')->firstOrFail();

        $zip = $this->openExport($case);

        $this->assertSame(1, $zip->numFiles);
        $this->assertNotFalse($zip->locateName('case.json'));

        $manifest = json_decode((string) $zip->getFromName('case.json'), true);
        $this->assertSame(1, $manifest['format_version']);
        $this->assertSame('Minimal Case', $manifest['case']['title']);
        $this->assertNull($manifest['case']['cover']);

        $zip->close();
    }

    public function test_successful_download_removes_the_completed_archive_after_sending(): void
    {
        $case = GameCase::create(['title' => 'Download cleanup', 'story' => 'Story', 'XP_on_solve' => 10]);
        $response = $this->get("/api/admin/cases/{$case->id}/export")->assertOk()->assertDownload();
        $path = $response->baseResponse->getFile()->getPathname();
        $this->assertFileExists($path);

        ob_start();
        try {
            $response->baseResponse->sendContent();
        } finally {
            ob_end_clean();
        }

        $this->assertFileDoesNotExist($path);
    }

    public function test_export_includes_all_media_and_resolvable_refs(): void
    {
        $response = $this->importBundle(self::FIXTURES.'/full.zip');
        $response->assertStatus(201);

        $case = GameCase::findOrFail($response->json('case_id'));

        $zip = $this->openExport($case);

        // case.json and the two distinct files shared by the fixture entities.
        $this->assertSame(3, $zip->numFiles);

        $manifest = json_decode((string) $zip->getFromName('case.json'), true);
        $this->assertSame(1, $manifest['format_version']);

        $mediaRefs = [];
        $collect = function ($value) use (&$collect, &$mediaRefs) {
            if (is_array($value)) {
                foreach ($value as $item) {
                    $collect($item);
                }

                return;
            }

            if (is_string($value) && str_starts_with($value, 'media/')) {
                $mediaRefs[] = $value;
            }
        };
        $collect($manifest);

        $this->assertCount(2, array_unique($mediaRefs));
        $this->assertSame('Lab report.', $manifest['evidences'][0]['metadata']['template']['values']['notes']);
        $this->assertSame($manifest['evidences'][0]['img'], $manifest['evidences'][0]['metadata']['template']['values']['portrait']);

        foreach ($mediaRefs as $ref) {
            $this->assertNotFalse($zip->locateName($ref), "Missing archived media entry: {$ref}");
        }

        // No zone copied the case map_url (the column lives on cases).
        foreach ($manifest['zones'] as $zone) {
            $this->assertArrayNotHasKey('map_url', $zone);
        }

        $zip->close();
    }

    public function test_missing_local_media_reports_all_affected_fields_and_removes_the_archive(): void
    {
        $response = $this->importBundle(self::FIXTURES.'/full.zip')->assertCreated();
        $case = GameCase::findOrFail($response->json('case_id'));
        $missing = "/api/case-media/{$case->id}/".str_repeat('a', 64).'.png';
        $case->update(['map_url' => $missing, 'img_url' => $missing]);
        $case->evidences()->update(['img_url' => $missing, 'audio_url' => $missing]);
        $case->characters()->update(['img_url' => $missing]);
        $level = $case->zones()->firstOrFail()->levels()->firstOrFail();
        $level->update(['img_url' => $missing]);
        $level->questions()->update(['img_url' => $missing]);
        $archives = glob(sys_get_temp_dir().'/case-bundle-*');

        $response = $this->getJson("/api/admin/cases/{$case->id}/export")->assertUnprocessable()
            ->assertJsonValidationErrors([
                'case.map', 'case.cover', 'evidences.0.img', 'evidences.0.audio',
                'evidences.1.img', 'evidences.1.audio', 'characters.0.img', 'characters.1.img',
                'zones.0.levels.0.img', 'zones.0.levels.0.nodes.0.img',
            ]);
        $this->assertStringNotContainsString($missing, $response->getContent());
        $this->assertSame($archives, glob(sys_get_temp_dir().'/case-bundle-*'));
        Http::assertNothingSent();
    }

    public function test_export_rejects_reports_that_the_importer_cannot_open(): void
    {
        $case = GameCase::create(['title' => 'Invalid reports', 'story' => 'Story', 'XP_on_solve' => 10]);
        $record = ['case_id' => $case->id, 'title' => 'Report', 'evidence_type' => 'document'];
        Evidence::create([...$record, 'metadata' => ['template' => [
            'id' => 'background_check', 'version' => 999, 'values' => ['subject' => 'Case subject'],
        ]]]);
        Evidence::create([...$record, 'metadata' => ['template' => [
            'id' => 'background_check', 'version' => 3, 'values' => [],
        ]]]);
        Evidence::create([...$record, 'metadata' => ['doc' => ['blocks' => []]]]);

        $this->getJson("/api/admin/cases/{$case->id}/export")->assertUnprocessable()
            ->assertJsonValidationErrors([
                'evidences.0.metadata.template.version',
                'evidences.1.metadata.template.values.subject',
                'evidences.2.metadata.template',
            ]);
    }

    public function test_missing_metadata_images_report_their_full_paths(): void
    {
        $case = GameCase::create(['title' => 'Missing document images', 'story' => 'Story', 'XP_on_solve' => 10]);
        $missing = "/api/case-media/{$case->id}/".str_repeat('a', 64).'.png';
        $metadata = ['url' => $missing, 'template' => [
            'id' => 'background_check', 'version' => 3,
            'values' => ['subject' => 'Case subject', 'portrait' => $missing],
        ]];
        Evidence::create(['case_id' => $case->id, 'title' => 'Document', 'evidence_type' => 'document', 'metadata' => $metadata]);
        $archives = glob(sys_get_temp_dir().'/case-bundle-*');

        $this->getJson("/api/admin/cases/{$case->id}/export")->assertUnprocessable()
            ->assertJsonValidationErrors([
                'evidences.0.metadata.url', 'evidences.0.metadata.template.values.portrait',
            ]);
        $this->assertSame($archives, glob(sys_get_temp_dir().'/case-bundle-*'));
    }

    #[DataProvider('archiveFailures')]
    public function test_archive_failures_never_return_a_download_or_leave_temporary_files(string $failure): void
    {
        $case = GameCase::create([
            'title' => 'Archive failure', 'story' => 'Story', 'XP_on_solve' => 10,
        ]);
        $case->update(['img_url' => $this->privateImage($case, 'cover')]);
        $archive = Mockery::mock(ZipArchive::class)->makePartial();
        $this->app->instance(ZipArchive::class, $archive);
        if ($failure === 'reopen') {
            $archive->shouldReceive('open')->once()->ordered()->passthru();
            $archive->shouldReceive('open')->once()->ordered()->andReturn(ZipArchive::ER_READ);
        } elseif ($failure === 'close') {
            $archive->shouldReceive('close')->once()->andReturnUsing(function () use ($archive) {
                (new \ReflectionMethod(ZipArchive::class, 'close'))->invoke($archive);

                return false;
            });
        } elseif (str_starts_with($failure, 'missing ')) {
            $entry = $failure === 'missing manifest' ? 'case.json' : 'media/cover.png';
            $archive->shouldReceive('locateName')->with($entry)->once()->andReturn(false);
        } else {
            $archive->shouldReceive($failure)->once()->andReturn(false);
        }

        $archives = glob(sys_get_temp_dir().'/case-bundle-*');
        $response = $this->getJson("/api/admin/cases/{$case->id}/export");
        if ($failure === 'addFile') {
            $response->assertUnprocessable()->assertJsonValidationErrors('case.cover');
        } else {
            $response->assertStatus(500)->assertExactJson(['message' => 'The case bundle could not be created. Please try again.']);
        }
        $this->assertSame($archives, glob(sys_get_temp_dir().'/case-bundle-*'));
    }

    public static function archiveFailures(): array
    {
        return array_map(fn (string $failure) => [$failure], [
            'open', 'addFile', 'addFromString', 'close', 'reopen', 'missing manifest', 'missing media',
        ]);
    }

    public function test_invalid_json_removes_the_archive_and_preserves_private_media(): void
    {
        $case = GameCase::create([
            'title' => 'Invalid manifest encoding', 'story' => "Invalid UTF-8: \xB1", 'XP_on_solve' => 10,
        ]);
        $cover = $this->privateImage($case, 'cover');
        $case->update(['img_url' => $cover]);
        $archives = glob(sys_get_temp_dir().'/case-bundle-*');

        $this->getJson("/api/admin/cases/{$case->id}/export")->assertStatus(500)
            ->assertExactJson(['message' => 'The case bundle could not be created. Please try again.']);

        $this->assertSame($archives, glob(sys_get_temp_dir().'/case-bundle-*'));
        Storage::disk('local')->assertExists(substr($cover, 5));
    }

    #[DataProvider('unsupportedMediaUrls')]
    public function test_export_rejects_retired_media_without_a_network_request(string $url): void
    {
        Http::fake();
        $case = GameCase::create(['title' => 'Unsupported media', 'story' => 'Story', 'XP_on_solve' => 10, 'img_url' => $url]);
        $archives = glob(sys_get_temp_dir().'/case-bundle-*');

        $this->getJson("/api/admin/cases/{$case->id}/export")->assertUnprocessable()
            ->assertJsonValidationErrors('case.cover');
        $this->assertSame($archives, glob(sys_get_temp_dir().'/case-bundle-*'));
        Http::assertNothingSent();
    }

    public static function unsupportedMediaUrls(): array
    {
        return [
            'legacy public file' => ['/assets/cases/test/Cover/cover.png'],
            'legacy provider file' => ['https://res.cloudinary.com/export-cloud/image/upload/cases/test/Cover/cover.png'],
        ];
    }

    #[DataProvider('mediaBudgets')]
    public function test_export_enforces_private_media_size_limits(array $limits, string $field): void
    {
        $case = GameCase::create(['title' => 'Media budget', 'story' => 'Story', 'XP_on_solve' => 10]);
        $case->update([
            'img_url' => $this->privateImage($case, 'cover'),
            'map_url' => $this->privateImage($case, 'case map'),
        ]);
        config($limits);
        $archives = glob(sys_get_temp_dir().'/case-bundle-*');

        $this->getJson("/api/admin/cases/{$case->id}/export")->assertUnprocessable()
            ->assertJsonValidationErrors($field);
        $this->assertSame($archives, glob(sys_get_temp_dir().'/case-bundle-*'));
    }

    public static function mediaBudgets(): array
    {
        return [
            'per file' => [['case_bundles.max_file_bytes' => 6], 'case.map'],
            'expanded total' => [['case_bundles.max_total_bytes' => 10], 'case.cover'],
        ];
    }

    public function test_export_reserves_an_archive_entry_for_the_manifest(): void
    {
        config(['case_bundles.max_entries' => 1]);
        $case = GameCase::create([
            'title' => 'Single archive entry', 'story' => 'Story', 'XP_on_solve' => 10,
        ]);
        $case->update(['img_url' => $this->privateImage($case, 'cover')]);
        Http::fake();

        $this->getJson("/api/admin/cases/{$case->id}/export")->assertUnprocessable()->assertJsonValidationErrors('case.cover');
        Http::assertNothingSent();
    }

    public function test_export_counts_manifest_bytes_in_the_total_limit(): void
    {
        config(['case_bundles.max_total_bytes' => 1]);
        $case = GameCase::create(['title' => 'Manifest budget', 'story' => 'Story', 'XP_on_solve' => 10]);

        $this->getJson("/api/admin/cases/{$case->id}/export")->assertUnprocessable()->assertJsonValidationErrors('file');
    }

    private function privateImage(GameCase $case, string $bytes): string
    {
        $key = "case-media/{$case->id}/".hash('sha256', $bytes).'.png';
        Storage::disk('local')->put($key, $bytes);

        return '/api/'.$key;
    }

    private function openExport(GameCase $case): ZipArchive
    {
        $response = $this->get("/api/admin/cases/{$case->id}/export");
        $response->assertOk();
        $response->assertDownload();

        $zip = new ZipArchive;
        $opened = $zip->open($response->baseResponse->getFile()->getPathname());

        $this->assertTrue($opened === true, 'Exported bundle is not a valid ZIP.');

        return $zip;
    }
}
