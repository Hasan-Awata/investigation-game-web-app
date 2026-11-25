<?php

namespace Tests\Feature\Admin;

use App\Models\Evidence;
use App\Models\GameCase;
use App\Services\Case\CaseBundleMediaResolver;
use App\Services\Case\CaseExportService;
use App\Services\MediaService;
use Cloudinary\Api\Upload\UploadApi;
use Cloudinary\Cloudinary;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Mockery;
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

        $this->assertNull(app(CaseBundleMediaResolver::class)->archiveLocal($url));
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

    public function test_symlink_escape_cannot_authorize_reads_or_deletes(): void
    {
        config(['app.url' => 'https://game.test']);
        Http::fake();
        File::ensureDirectoryExists(public_path('assets/cases/test'));
        file_put_contents(public_path('marker.png'), 'outside');
        $link = public_path('assets/cases/test/linked.png');
        if (!@symlink(public_path('marker.png'), $link)) {
            $this->markTestSkipped('Creating symlinks requires OS permission.');
        }

        try {
            $url = '/assets/cases/test/linked.png';
            $this->assertTrue(is_link($link));
            $this->assertSame(realpath(public_path('marker.png')), realpath($link));
            $this->assertFalse(str_starts_with(
                str_replace('\\', '/', (string) realpath($link)),
                str_replace('\\', '/', (string) realpath(public_path('assets/cases'))).'/',
            ));
            $this->assertNull(app(CaseBundleMediaResolver::class)->archiveLocal($url));
            $case = GameCase::create([
                'title' => 'Symlink escape', 'story' => 'Story', 'XP_on_solve' => 10,
                'img_url' => 'https://game.test'.$url,
            ]);
            $this->actingAsAdmin();
            $this->getJson("/api/admin/cases/{$case->id}/export")
                ->assertUnprocessable()->assertJsonValidationErrors('case.cover');
            Http::assertNothingSent();
            app(MediaService::class)->delete($url);
            $this->assertFileExists(public_path('marker.png'));
            $this->assertSame('outside', file_get_contents(public_path('marker.png')));
        } finally {
            if (is_link($link)) {
                unlink($link);
            }
        }
    }

    public function test_owned_media_exports_and_is_deleted_only_after_its_last_reference(): void
    {
        config(['app.url' => 'https://game.test']);
        $url = '/assets/cases/test/Cover/owned.png';
        File::ensureDirectoryExists(dirname(public_path($url)));
        file_put_contents(public_path($url), 'owned');
        $case = GameCase::create([
            'title' => 'Shared local media', 'story' => 'Story', 'XP_on_solve' => 10,
            'img_url' => 'https://GAME.test:443' . str_replace('owned', '%6fwned', $url),
        ]);

        $zipPath = app(CaseExportService::class)->export($case);
        $zip = new ZipArchive;
        $this->assertTrue($zip->open($zipPath));
        $this->assertSame('owned', $zip->getFromName('media/cover.png'));
        $zip->close();
        unlink($zipPath);

        app(MediaService::class)->delete(ltrim($url, '/'));
        $this->assertFileExists(public_path($url));
        $case->update(['img_url' => null]);
        app(MediaService::class)->delete('https://game.test' . $url);
        $this->assertFileDoesNotExist(public_path($url));
    }

    public function test_shipped_signatures_are_readable_but_never_deleted(): void
    {
        $url = '/assets/signatures/signature-18.svg';
        $canonical = '/assets/documents/signatures/signature_19.svg';
        $path = public_path($canonical);
        File::ensureDirectoryExists(dirname($path));
        file_put_contents($path, '<svg/>');
        $this->get($url)->assertStatus(301)->assertRedirect($canonical);
        $this->get('/assets/signatures/signature-19.svg')->assertNotFound();
        $this->assertSame(realpath($path), app(CaseBundleMediaResolver::class)->archiveLocal($url));
        $this->assertSame(realpath($path), app(CaseBundleMediaResolver::class)->archiveLocal($canonical));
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

    public function test_cloudinary_cleanup_preserves_shared_assets_and_dotted_public_ids(): void
    {
        config(['filesystems.disks.cloudinary.cloud' => 'owned-cloud']);
        $url = 'https://res.cloudinary.com/owned-cloud/video/upload/v123/cases/test/Evidences/voice.part.one.mp3';
        $case = GameCase::create(['title' => 'Cloud media', 'story' => 'Story', 'XP_on_solve' => 10]);
        $evidence = Evidence::create([
            'case_id' => $case->id, 'title' => 'Recording', 'evidence_type' => 'audio',
            'audio_url' => str_replace('/v123/', '/v456/', $url),
        ]);
        $api = Mockery::mock(UploadApi::class);
        $api->shouldReceive('destroy')->once()->with('cases/test/Evidences/voice.part.one', ['resource_type' => 'video'])->andReturn([]);
        $cloudinary = Mockery::mock(Cloudinary::class);
        $cloudinary->shouldReceive('uploadApi')->once()->andReturn($api);
        $this->app->bind(Cloudinary::class, fn () => $cloudinary);

        app(MediaService::class)->delete($url);
        $evidence->delete();
        app(MediaService::class)->delete($url);
    }

    #[DataProvider('unownedCloudinaryUrls')]
    public function test_unrecognized_provider_urls_never_authorize_deletion(string $url): void
    {
        config(['filesystems.disks.cloudinary.cloud' => 'owned-cloud']);
        $this->app->bind(Cloudinary::class, function () {
            $this->fail('Unowned URLs must not construct a provider client.');
        });

        app(MediaService::class)->delete($url);
        $this->assertTrue(true);
    }

    public static function unownedCloudinaryUrls(): array
    {
        return array_map(fn (string $url) => [$url], [
            'https://other.test/owned-cloud/image/upload/cases/test/Cover/id.png',
            'https://res.cloudinary.com/other-cloud/image/upload/cases/test/Cover/id.png',
            'https://res.cloudinary.com/owned-cloud/image/upload/unrelated/id.png',
            'https://res.cloudinary.com/owned-cloud/image/upload/w_100/cases/test/Cover/id.png',
            'http://res.cloudinary.com/owned-cloud/image/upload/cases/test/Cover/id.png',
            'https://res.cloudinary.com/owned-cloud/image/upload/cases/test/Cover/...png',
        ]);
    }

    public function test_evidence_cleanup_preserves_absolute_local_and_metadata_references(): void
    {
        config(['app.url' => 'https://game.test']);
        $this->actingAsAdmin();
        $url = '/assets/cases/test/Evidences/shared.png';
        File::ensureDirectoryExists(dirname(public_path($url)));
        file_put_contents(public_path($url), 'shared');
        $case = GameCase::create(['title' => 'Evidence cleanup', 'story' => 'Story', 'XP_on_solve' => 10]);
        $evidence = Evidence::create([
            'case_id' => $case->id, 'title' => 'Image', 'evidence_type' => 'image', 'img_url' => $url,
        ]);
        $retained = $evidence->replicate();
        $retained->img_url = 'https://game.test' . $url;
        $retained->save();

        $this->putJson("/api/admin/evidences/{$evidence->id}", [
            'case_id' => $case->id, 'title' => 'Image', 'evidence_type' => 'image', 'clear_img' => true,
            'is_initial' => false, 'is_vital_for_conviction' => false, 'store_locally' => true,
        ])->assertOk();
        $this->assertFileExists(public_path($url));

        $retained->update(['img_url' => null, 'evidence_type' => 'document', 'metadata' => ['template' => [
            'id' => 'background_check', 'version' => 3,
            'values' => ['subject' => 'Case subject', 'portrait' => 'https://game.test'.$url],
        ]]]);
        $this->deleteJson("/api/admin/evidences/{$evidence->id}")->assertOk();
        app(MediaService::class)->delete($url);
        $this->assertFileExists(public_path($url));
        $this->deleteJson("/api/admin/evidences/{$retained->id}")->assertOk();
        $this->assertFileDoesNotExist(public_path($url));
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
            'store_locally' => true,
        ];
        $path = '/api/admin/evidences';
        if ($evidence !== null) {
            $path .= '/'.$evidence->id;
            $data['_method'] = 'PUT';
        }

        $this->post($path, $data, ['Accept' => 'application/json'])->assertStatus(500);

        $this->assertDatabaseCount('evidences', $updating ? 1 : 0);
        $this->assertNull($evidence?->fresh()->getRawOriginal('img_url'));
        $this->assertSame([], \Illuminate\Support\Facades\Storage::disk('local')->allFiles('case-media'));
    }

    public static function evidenceMutations(): array
    {
        return ['create' => [false], 'update' => [true]];
    }
}
