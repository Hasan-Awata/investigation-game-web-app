<?php

namespace Tests\Feature\Admin;

use App\Models\GameCase;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Admin\Concerns\ImportsCaseBundles;
use Tests\Support\CaseBundleFactory;
use Tests\TestCase;

final class MediaValidationTest extends TestCase
{
    use ImportsCaseBundles;
    use RefreshDatabase;

    #[DataProvider('formats')]
    public function test_direct_upload_and_bundle_accept_supported_bytes(string $format, string $kind, string $extension): void
    {
        $this->actingAsAdmin();
        $case = GameCase::create(['title' => 'Direct', 'story' => 'Story', 'XP_on_solve' => 10]);
        $bytes = self::bytes($format);
        $column = $kind === 'image' ? 'img_url' : 'audio_url';
        $url = $this->upload($case, $kind, $bytes)->assertCreated()->json("evidence.{$column}");
        $this->assertSame("/api/case-media/{$case->id}/".hash('sha256', $bytes).".{$extension}", parse_url($url, PHP_URL_PATH));

        $this->importMedia($kind, $bytes)->assertCreated();
        $imported = GameCase::where('title', 'Factory Case')->firstOrFail();
        $this->assertSame(
            "/api/case-media/{$imported->id}/".hash('sha256', $bytes).".{$extension}",
            $imported->evidences()->sole()->getRawOriginal($column),
        );
    }

    public static function formats(): array
    {
        return [
            'WebP' => ['webp', 'image', 'webp'],
            'JPEG' => ['jpeg', 'image', 'jpeg'],
            'PNG at the dimension cap' => ['png', 'image', 'png'],
            'MP3' => ['mp3', 'audio', 'mp3'],
            'Ogg Opus' => ['ogg', 'audio', 'ogg'],
            'WAV' => ['wav', 'audio', 'wav'],
        ];
    }

    #[DataProvider('rejectedMedia')]
    public function test_direct_upload_and_bundle_reject_invalid_media_without_writing(string $format, string $kind): void
    {
        $this->actingAsAdmin();
        $case = GameCase::create(['title' => 'Direct', 'story' => 'Story', 'XP_on_solve' => 10]);
        $bytes = self::bytes($format);
        $field = $kind === 'image' ? 'img' : 'audio';

        $this->upload($case, $kind, $bytes)->assertUnprocessable()->assertJsonValidationErrors($kind);
        $this->importMedia($kind, $bytes)->assertUnprocessable()->assertJsonValidationErrors("evidences.0.{$field}");
        $this->assertDatabaseCount('cases', 1);
        $this->assertDatabaseCount('evidences', 0);
        $this->assertSame([], Storage::disk('local')->allFiles('case-media'));
    }

    public static function rejectedMedia(): array
    {
        return [
            'spoofed PNG' => ['text', 'image'],
            'spoofed MP3' => ['text', 'audio'],
            'image in audio field' => ['webp', 'audio'],
            'image too wide' => ['wide', 'image'],
            'image too tall' => ['tall', 'image'],
            'image too large' => ['large-image', 'image'],
            'audio too large' => ['large-audio', 'audio'],
        ];
    }

    private function upload(GameCase $case, string $kind, string $bytes): TestResponse
    {
        $name = $kind === 'image' ? 'upload.png' : 'upload.mp3';
        $file = UploadedFile::fake()->createWithContent($name, $bytes);

        return $this->post('/api/admin/evidences', [
            'case_id' => $case->id,
            'title' => 'Media',
            'evidence_type' => $kind,
            'is_initial' => false,
            'is_vital_for_conviction' => false,
            $kind => new UploadedFile($file->getPathname(), $name, $file->getClientMimeType(), null, true),
        ], ['Accept' => 'application/json']);
    }

    private function importMedia(string $kind, string $bytes): TestResponse
    {
        $path = $kind === 'image' ? 'media/upload.png' : 'media/upload.mp3';
        $field = $kind === 'image' ? 'img' : 'audio';
        $manifest = CaseBundleFactory::minimalManifest([
            'evidences' => [['ref_id' => 'fixture', 'title' => 'Media', 'evidence_type' => $kind, $field => $path]],
        ]);
        $zip = CaseBundleFactory::build($manifest, [$path => $bytes]);
        try {
            return $this->importBundle($zip);
        } finally {
            unlink($zip);
        }
    }

    private static function bytes(string $format): string
    {
        return match ($format) {
            'jpeg' => base64_decode('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AAA//2Q=='),
            'webp' => base64_decode('UklGRiQAAABXRUJQVlA4IBgAAABQAQCdASoCAAIAAUAmJaQABHQAAORAAAA='),
            'png' => self::png(4096, 4096),
            // MPEG Layer III frames with silent sample data.
            'mp3' => str_repeat("\xff\xfb\x90\xc4".str_repeat("\0", 413), 3),
            'ogg' => base64_decode('T2dnUwACAAAAAAAAAAABAAAAAAAAAIRs2SQBE09wdXNIZWFkAQEAAIC7AAAAAABPZ2dTAAAAAAAAAAAAAAEAAAABAAAAh1hgGgEQT3B1c1RhZ3MAAAAAAAAAAE9nZ1MABMADAAAAAAAAAQAAAAIAAAApk7DdAQP4//4='),
            'wav' => self::wav(2),
            'wide' => self::png(4097, 1),
            'tall' => self::png(1, 4097),
            'large-image' => self::png(1, 1, str_repeat('x', 4 * 1024 * 1024)),
            'large-audio' => self::wav(10 * 1024 * 1024),
            'text' => 'Not media bytes.',
        };
    }

    private static function png(int $width, int $height, string $comment = ''): string
    {
        $chunk = static fn (string $type, string $data) => pack('N', strlen($data)).$type.$data.pack('N', crc32($type.$data));

        return "\x89PNG\r\n\x1a\n"
            .$chunk('IHDR', pack('NNCCCCC', $width, $height, 8, 0, 0, 0, 0))
            .($comment !== '' ? $chunk('tEXt', "Comment\0".$comment) : '')
            .$chunk('IDAT', gzcompress(str_repeat("\0", ($width + 1) * $height)))
            .$chunk('IEND', '');
    }

    private static function wav(int $sampleCount): string
    {
        return 'RIFF'.pack('V', 36 + $sampleCount).'WAVEfmt '.pack('VvvVVvv', 16, 1, 1, 8000, 8000, 1, 8)
            .'data'.pack('V', $sampleCount).str_repeat("\x80", $sampleCount);
    }
}
