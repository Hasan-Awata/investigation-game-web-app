<?php

namespace Tests\Feature\Admin;

use App\Models\Evidence;
use App\Models\GameCase;
use App\Services\Case\CaseBundleMediaResolver;
use App\Services\Case\CaseExportService;
use App\Services\MediaService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\Feature\Admin\Concerns\ImportsCaseBundles;
use Tests\TestCase;
use ZipArchive;

class MediaOwnershipTest extends TestCase
{
    use ImportsCaseBundles;
    use RefreshDatabase;

    #[DataProvider('unsafeLocalUrls')]
    public function test_unowned_urls_cannot_read_or_delete_local_files(string $url): void
    {
        config(['app.url' => 'https://game.test']);
        File::ensureDirectoryExists(public_path('assets/cases/test/Cover'));
        file_put_contents(public_path('marker.png'), 'outside');
        file_put_contents(public_path('assets/marker.png'), 'outside');
        file_put_contents(public_path('assets/cases/test/Cover/owned.png'), 'owned');

        $this->assertNull(app(CaseBundleMediaResolver::class)->archiveLocal($url, 1));
        app(MediaService::class)->delete($url);

        $this->assertFileExists(public_path('marker.png'));
        $this->assertFileExists(public_path('assets/marker.png'));
        $this->assertFileExists(public_path('assets/cases/test/Cover/owned.png'));
    }

    public static function unsafeLocalUrls(): array
    {
        return array_map(fn (string $url) => [$url], [
            '/assets/cases/../../marker.png',
            '/assets/cases/../marker.png',
            '/assets/cases/%2e%2e/marker.png',
            '/assets/cases/..\\marker.png',
            '/assets/marker.png',
            'https://unrelated.test/assets/cases/test/Cover/owned.png',
            '//unrelated.test/assets/cases/test/Cover/owned.png',
            'https://game.test:444/assets/cases/test/Cover/owned.png',
        ]);
    }

    #[DataProvider('filesystemAliases')]
    public function test_filesystem_alias_cannot_authorize_media_access(bool $directoryAlias): void
    {
        config(['app.url' => 'https://game.test']);
        Http::fake();
        $disk = Storage::disk('local');
        $case = GameCase::create(['title' => 'Aliased media', 'story' => 'Story', 'XP_on_solve' => 10]);
        $bytes = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=');
        $filename = hash('sha256', $bytes).'.png';
        $directory = "case-media/{$case->id}";
        $key = "{$directory}/{$filename}";
        $target = public_path($filename);
        file_put_contents($target, $bytes);

        if ($directoryAlias) {
            $disk->makeDirectory('case-media');
            $link = $disk->path($directory);
            // Laravel creates a junction for directory links on Windows.
            @File::link(public_path(), $link);
            if (! is_dir($link)) {
                $this->markTestSkipped('Creating directory aliases requires OS permission.');
            }
        } else {
            $disk->makeDirectory($directory);
            $link = $disk->path($key);
            if (windows_os()) {
                // mklink can use Developer Mode's unprivileged symlink support.
                exec('mklink '.escapeshellarg($link).' '.escapeshellarg($target).' 2>&1', $output, $exitCode);
                $created = $exitCode === 0;
            } else {
                $created = @symlink($target, $link);
            }
            if (! $created) {
                $this->markTestSkipped('Creating file symlinks requires OS permission.');
            }
        }

        try {
            $url = '/api/'.$key;
            $this->assertSame(realpath($target), realpath($disk->path($key)));
            $this->assertNull(app(CaseBundleMediaResolver::class)->archiveLocal($url, $case->id));
            $case->update(['img_url' => 'https://game.test'.$url]);
            $this->actingAsAdmin();
            $this->getJson('/api/admin/'.$key)->assertNotFound();
            $this->getJson("/api/admin/cases/{$case->id}/export")
                ->assertUnprocessable()->assertJsonValidationErrors('case.cover');
            $this->post('/api/admin/evidences', [
                'case_id' => $case->id, 'title' => 'Upload', 'evidence_type' => 'image',
                'image' => UploadedFile::fake()->createWithContent('photo.png', $bytes),
                'is_initial' => false, 'is_vital_for_conviction' => false,
            ], ['Accept' => 'application/json'])->assertUnprocessable()->assertJsonValidationErrors('media');
            $this->postJson('/api/admin/evidences', [
                'case_id' => $case->id, 'title' => 'Exhibit', 'evidence_type' => 'document',
                'is_initial' => false, 'is_vital_for_conviction' => false,
                'metadata' => ['template' => ['id' => 'evidence_log', 'version' => 2, 'values' => [
                    'exhibits' => [['description' => 'Brass key', 'photo' => $url]],
                ]]],
            ])->assertUnprocessable()->assertJsonValidationErrors('metadata.template.values.exhibits.0.photo');
            $this->assertDatabaseCount('evidences', 0);
            Http::assertNothingSent();
            app(MediaService::class)->delete($url);
            $this->assertSame($bytes, file_get_contents($target));
        } finally {
            if ($directoryAlias && windows_os()) {
                rmdir($link);
            } else {
                unlink($link);
            }
        }
    }

    public static function filesystemAliases(): array
    {
        return ['file symlink' => [false], 'directory alias' => [true]];
    }

    public function test_owned_media_exports_and_is_deleted_only_after_its_last_reference(): void
    {
        config(['app.url' => 'https://game.test']);
        $case = GameCase::create(['title' => 'Shared local media', 'story' => 'Story', 'XP_on_solve' => 10]);
        $key = "case-media/{$case->id}/".hash('sha256', 'owned').'.png';
        $disk = Storage::disk('local');
        $disk->put($key, 'owned');
        $url = '/api/'.$key;
        $case->update(['img_url' => 'https://GAME.test:443'.str_replace('.png', '.%70ng', $url)]);

        $zipPath = app(CaseExportService::class)->export($case);
        $zip = new ZipArchive;
        $this->assertTrue($zip->open($zipPath));
        $this->assertSame('owned', $zip->getFromName('media/cover.png'));
        $zip->close();
        unlink($zipPath);

        app(MediaService::class)->delete(ltrim($url, '/'));
        $disk->assertExists($key);
        $case->update(['img_url' => null]);
        app(MediaService::class)->delete('https://game.test'.$url);
        $disk->assertMissing($key);
    }

    public function test_shipped_signatures_are_readable_but_never_deleted(): void
    {
        $url = '/assets/signatures/signature-18.svg';
        $canonical = '/assets/documents/signatures/signature_19.svg';
        $public = storage_path('framework/testing/disks/document-library');
        $this->app->usePublicPath($public);
        $path = public_path($canonical);
        File::ensureDirectoryExists(dirname($path));
        file_put_contents($path, '<svg/>');
        $this->get($url)->assertNotFound();
        $this->get('/assets/signatures/signature-19.svg')->assertNotFound();
        $this->assertNull(app(CaseBundleMediaResolver::class)->archiveLocal($url, 1));
        $this->assertSame(realpath($path), app(CaseBundleMediaResolver::class)->archiveLocal($canonical, 1));
        app(MediaService::class)->delete($url);
        app(MediaService::class)->delete($canonical);
        $this->assertFileExists($path);
    }

    public function test_invalid_same_server_media_does_not_fall_back_to_http(): void
    {
        config(['app.url' => 'https://game.test']);
        Http::fake();
        $case = GameCase::create([
            'title' => 'Invalid cover', 'story' => 'Story', 'XP_on_solve' => 10,
            'img_url' => 'https://game.test/assets/cases/../../marker.png',
        ]);

        $this->actingAsAdmin();
        $this->getJson("/api/admin/cases/{$case->id}/export")->assertUnprocessable()
            ->assertJsonValidationErrors('case.cover');
        Http::assertNothingSent();
    }

    public function test_cross_case_references_are_rejected_on_authoring_and_export(): void
    {
        $this->actingAsAdmin();
        $case = GameCase::create(['title' => 'Destination', 'story' => 'Story', 'XP_on_solve' => 10]);
        $owner = GameCase::create(['title' => 'Owner', 'story' => 'Story', 'XP_on_solve' => 10]);
        $bytes = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=');
        $key = "case-media/{$owner->id}/".hash('sha256', $bytes).'.png';
        Storage::disk('local')->put($key, $bytes);
        $url = '/api/'.$key;
        $data = ['case_id' => $case->id, 'title' => 'Attachment', 'is_initial' => false, 'is_vital_for_conviction' => false];
        $metadata = ['template' => ['id' => 'evidence_log', 'version' => 2, 'values' => [
            'exhibits' => [['description' => 'Brass key', 'photo' => $url]],
        ]]];

        $this->postJson('/api/admin/evidences', $data + ['evidence_type' => 'image', 'img_url' => $url])
            ->assertUnprocessable()->assertJsonValidationErrors('img_url');
        $this->postJson('/api/admin/evidences', $data + ['evidence_type' => 'document', 'metadata' => $metadata])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template.values.exhibits.0.photo');
        $this->assertDatabaseCount('evidences', 0);

        $case->update(['img_url' => $url]);
        $case->evidences()->create($data + ['evidence_type' => 'document', 'metadata' => $metadata]);
        $this->getJson("/api/admin/cases/{$case->id}/export")->assertUnprocessable()
            ->assertJsonValidationErrors(['case.cover', 'evidences.0.metadata.template.values.exhibits.0.photo']);
        Storage::disk('local')->assertExists($key);
    }

    public function test_evidence_cleanup_preserves_absolute_local_and_metadata_references(): void
    {
        config(['app.url' => 'https://game.test']);
        $this->actingAsAdmin();
        $case = GameCase::create(['title' => 'Evidence cleanup', 'story' => 'Story', 'XP_on_solve' => 10]);
        $key = "case-media/{$case->id}/".hash('sha256', 'shared').'.png';
        $disk = Storage::disk('local');
        $disk->put($key, 'shared');
        $url = '/api/'.$key;
        $evidence = Evidence::create([
            'case_id' => $case->id, 'title' => 'Image', 'evidence_type' => 'image', 'img_url' => $url,
        ]);
        $retained = $evidence->replicate();
        $retained->img_url = 'https://game.test'.$url;
        $retained->save();

        $this->putJson("/api/admin/evidences/{$evidence->id}", [
            'case_id' => $case->id, 'title' => 'Image', 'evidence_type' => 'image', 'clear_img' => true,
            'is_initial' => false, 'is_vital_for_conviction' => false,
        ])->assertOk();
        $disk->assertExists($key);

        $retained->update(['img_url' => null, 'evidence_type' => 'document', 'metadata' => ['template' => [
            'id' => 'background_check', 'version' => 4,
            'values' => ['subject' => 'Case subject', 'portrait' => 'https://game.test'.$url],
        ]]]);
        $this->deleteJson("/api/admin/evidences/{$evidence->id}")->assertOk();
        app(MediaService::class)->delete($url);
        $disk->assertExists($key);
        $this->deleteJson("/api/admin/evidences/{$retained->id}")->assertOk();
        $disk->assertMissing($key);
    }

    #[DataProvider('evidenceMutations')]
    public function test_failed_evidence_save_cleans_up_the_new_upload(bool $updating): void
    {
        $this->actingAsAdmin();
        $case = GameCase::create(['title' => 'Evidence upload', 'story' => 'Story', 'XP_on_solve' => 10]);
        $evidence = $updating ? Evidence::create([
            'case_id' => $case->id, 'title' => 'Existing image', 'evidence_type' => 'image',
        ]) : null;
        Evidence::saving(static fn () => throw new RuntimeException('Fixture persistence failure.'));
        $image = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=');

        $data = [
            'case_id' => $case->id,
            'title' => 'New image',
            'evidence_type' => 'image',
            'image' => UploadedFile::fake()->createWithContent('image.png', $image),
            'is_initial' => false,
            'is_vital_for_conviction' => false,
        ];
        $path = '/api/admin/evidences';
        if ($evidence !== null) {
            $path .= '/'.$evidence->id;
            $data['_method'] = 'PUT';
        }

        $this->post($path, $data, ['Accept' => 'application/json'])->assertStatus(500);

        $this->assertDatabaseCount('evidences', $updating ? 1 : 0);
        $this->assertNull($evidence?->fresh()->getRawOriginal('img_url'));
        $this->assertSame([], Storage::disk('local')->allFiles('case-media'));
    }

    public static function evidenceMutations(): array
    {
        return ['create' => [false], 'update' => [true]];
    }
}
