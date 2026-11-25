<?php

namespace App\Services;

use App\Support\MediaValidationRules;
use App\Support\MetadataImageReferences;
use App\Support\SharedDocumentAssets;
use Cloudinary\Cloudinary;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class MediaService
{
    public function store(?UploadedFile $file, string $caseTitle, string $subfolder, bool $storeLocally, ?int $caseId = null, array &$createdMedia = []): ?string
    {
        if (!$file) return null;

        return $this->storeFile($file, $caseTitle, $subfolder, $storeLocally, $caseId, $createdMedia);
    }

    /**
     * Store an existing file through the same hashing and storage pipeline as
     * an uploaded file.
     */
    public function storeFromPath(
        string $absolutePath,
        string $originalName,
        string $caseTitle,
        string $subfolder,
        bool $storeLocally,
        ?int $caseId = null,
        bool $isAudio = false,
        array &$createdMedia = []
    ): ?string {
        $file = $this->validateFromPath($absolutePath, $originalName, $isAudio);

        return $this->storeFile($file, $caseTitle, $subfolder, $storeLocally, $caseId, $createdMedia);
    }

    public function validateFromPath(
        string $absolutePath,
        string $originalName,
        bool $isAudio = false,
        string $field = 'media'
    ): UploadedFile {
        if (!is_file($absolutePath) || !is_readable($absolutePath)) {
            throw ValidationException::withMessages([
                $field => ['The media file is missing or unreadable.'],
            ]);
        }

        $file = new UploadedFile($absolutePath, $originalName, null, null, true);
        $validator = Validator::make(
            ['media' => $file],
            ['media' => ['required', ...($isAudio ? MediaValidationRules::AUDIO : MediaValidationRules::IMAGE)]],
            [],
            ['media' => $field],
        );

        if ($validator->fails()) {
            throw ValidationException::withMessages([$field => $validator->errors()->get('media')]);
        }

        return $file;
    }

    public function resolveCaseFolder(string $caseTitle, ?int $caseId = null): string
    {
        $slug = Str::slug($caseTitle);
        if ($slug === '') {
            $slug = 'case-' . substr(hash('sha256', $caseTitle), 0, 10);
        }

        return $caseId ? "{$caseId}-{$slug}" : $slug;
    }

    private function storeFile(UploadedFile $file, string $caseTitle, string $subfolder, bool $storeLocally, ?int $caseId, array &$createdMedia = []): ?string
    {
        if ($caseId === null) {
            throw ValidationException::withMessages(['media' => 'A saved case is required for media storage.']);
        }

        return $this->storePrivate($file, $caseId, $createdMedia);

    }

    public function localPath(?string $url, bool $allowShipped = false): ?string
    {
        $parts = $url ? parse_url($url) : false;
        if ($parts === false || isset($parts['user']) || isset($parts['pass'])
            || isset($parts['scheme']) && (!isset($parts['host']) || !in_array(strtolower($parts['scheme']), ['http', 'https'], true))) {
            return null;
        }

        if (isset($parts['host'])) {
            $appUrl = parse_url((string) config('app.url'));
            $port = $parts['port'] ?? (strtolower($parts['scheme'] ?? $appUrl['scheme'] ?? 'http') === 'https' ? 443 : 80);
            $appPort = $appUrl['port'] ?? (strtolower($appUrl['scheme'] ?? 'http') === 'https' ? 443 : 80);
            if (strtolower($parts['host']) !== strtolower($appUrl['host'] ?? '') || $port !== $appPort) {
                return null;
            }
        }

        $path = '/' . ltrim(rawurldecode($parts['path'] ?? ''), '/');
        if (($reference = self::privateReference($path)) !== null) {
            $disk = \Illuminate\Support\Facades\Storage::disk('local');
            $root = realpath($disk->path('case-media'));
            $caseRoot = realpath($disk->path(dirname(str_replace('/api/', '', $reference))));
            $file = realpath($disk->path(str_replace('/api/', '', $reference)));

            return $root !== false && $caseRoot !== false && $file !== false && is_file($file)
                && dirname($caseRoot) === $root && dirname($file) === $caseRoot ? $file : null;
        }
        if (str_contains($path, '\\') || str_contains($path, "\0") || preg_match('#(^|/)\.{1,2}(/|$)#', $path)) {
            return null;
        }

        $root = 'assets/cases/';
        if (!str_starts_with($path, '/' . $root)) {
            if (!$allowShipped) {
                return null;
            }

            if (str_starts_with($path, '/assets/signatures/')) {
                $path = SharedDocumentAssets::legacySignaturePath(substr($path, strlen('/assets/signatures/'))) ?? '';
            }
            if (!str_starts_with($path, SharedDocumentAssets::SIGNATURES)
                || !preg_match('/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*\.(?:svg|png)$/iD', substr($path, strlen(SharedDocumentAssets::SIGNATURES)))) {
                return null;
            }
            $root = ltrim(SharedDocumentAssets::SIGNATURES, '/');
        }

        $public = realpath(public_path());
        $real = $public === false ? false : realpath($public . $path);
        if ($real === false || !is_file($real)) {
            return null;
        }

        $prefix = str_replace('\\', '/', $public) . '/' . $root;
        $candidate = str_replace('\\', '/', $real);
        if (PHP_OS_FAMILY === 'Windows') {
            $prefix = strtolower($prefix);
            $candidate = strtolower($candidate);
        }

        return str_starts_with($candidate, $prefix) ? $real : null;
    }

    public function ownsLegacyLocalAsset(string $url, \App\Models\GameCase $case): bool
    {
        $parts = parse_url($url);
        $app = parse_url((string) config('app.url'));
        if (!is_array($parts) || isset($parts['user']) || isset($parts['pass'])
            || (isset($parts['host']) && strcasecmp($parts['host'], $app['host'] ?? '') !== 0)) {
            return false;
        }
        $path = $parts['path'] ?? '';
        $legacySlug = preg_quote($this->resolveCaseFolder($case->title), '#');

        return (bool) preg_match('#\A/assets/cases/(?:'.$case->id.'-[a-z0-9-]+|'.$legacySlug.')/(?:Cover|Map|Characters|Levels(?:/Questions)?|Evidences(?:/Blocks)?)/[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp|mp3|wav|ogg)\z#i', $path);
    }

    public function ownsCloudinaryAsset(string $url, ?int $caseId = null): bool
    {
        $asset = $this->cloudinaryAsset($url);

        return $asset !== null && ($caseId === null || str_starts_with($asset['public_id'], "cases/{$caseId}-"));
    }

    public function caseImageReference(string $url, int $caseId): ?string
    {
        $reference = self::privateReference($url, $caseId);
        if ($reference && preg_match('/\.(?:jpeg|jpg|png|webp)\z/', $reference) && $this->localPath($url)) {
            return $reference;
        }
        if ($this->localPath($url) !== null) {
            $path = parse_url($url, PHP_URL_PATH);
            $path = '/'.ltrim((string) $path, '/');

            return preg_match('#^/assets/cases/'.$caseId.'-[^/]+/(?:Cover|Map|Characters|Evidences(?:/Blocks)?|Levels(?:/Questions)?)/[a-zA-Z0-9_.-]+\.(?:jpe?g|png|webp)$#iD', $path) ? $path : null;
        }

        $cloud = $this->cloudinaryAsset($url);

        return $cloud && $cloud['resource_type'] === 'image'
            && preg_match('#^cases/'.$caseId.'-[^/]+/#D', $cloud['public_id']) ? $url : null;
    }

    public static function privateReference(?string $url, ?int $caseId = null): ?string
    {
        $path = parse_url($url ?? '', PHP_URL_PATH);
        if (!is_string($path) || !preg_match('#\A/api/case-media/([1-9][0-9]*)/[0-9a-f]{64}\.(?:jpeg|jpg|png|webp|mp3|wav|ogg)\z#', $path, $matches)) {
            return null;
        }

        return $caseId === null || $matches[1] === (string) $caseId ? $path : null;
    }

    private function storePrivate(UploadedFile $file, int $caseId, array &$createdMedia): string
    {
        $extension = match ($file->getMimeType()) {
            'image/jpeg' => 'jpeg',
            'image/png' => 'png',
            'image/webp' => 'webp',
            'audio/mpeg', 'audio/mp3' => 'mp3',
            'audio/wav', 'audio/x-wav', 'audio/vnd.wave' => 'wav',
            'audio/ogg', 'application/ogg' => 'ogg',
            default => throw ValidationException::withMessages(['media' => 'Unsupported media type.']),
        };
        $hash = hash_file('sha256', $file->getRealPath());
        $key = "case-media/{$caseId}/{$hash}.{$extension}";
        $reference = "/api/{$key}";
        $disk = \Illuminate\Support\Facades\Storage::disk('local');
        if (! $disk->exists($key)) {
            $stream = fopen($file->getRealPath(), 'rb');
            if ($stream === false) {
                throw ValidationException::withMessages(['media' => 'The media file could not be opened.']);
            }
            try {
                $createdMedia[] = $reference;
                if (! $disk->put($key, $stream, 'private')) {
                    throw ValidationException::withMessages(['media' => 'The media file could not be stored.']);
                }
            } catch (\League\Flysystem\FilesystemException) {
                throw ValidationException::withMessages(['media' => 'The media file could not be stored.']);
            } finally {
                fclose($stream);
            }
        }

        return $reference;
    }

    private function cloudinaryAsset(string $url): ?array
    {
        $cloud = (string) config('filesystems.disks.cloudinary.cloud');
        if ($cloud === '' || !preg_match('#^https://res\.cloudinary\.com/' . preg_quote($cloud, '#') . '/(image|video)/upload/(?:v\d+/)?(cases/[a-z0-9-]+/(?:Cover|Map|Characters|Evidences(?:/Blocks)?|Levels(?:/Questions)?)/[a-zA-Z0-9_.-]+)\.[a-zA-Z0-9]+$#D', $url, $matches)) {
            return null;
        }
        if (in_array(basename($matches[2]), ['.', '..'], true)) {
            return null;
        }

        return ['resource_type' => $matches[1], 'public_id' => $matches[2]];
    }

    private function mediaIdentity(string $url): ?string
    {
        $local = $this->localPath($url);
        if ($local !== null) {
            return PHP_OS_FAMILY === 'Windows' ? strtolower($local) : $local;
        }

        $asset = $this->cloudinaryAsset($url);

        return $asset ? $asset['resource_type'] . ':' . $asset['public_id'] : null;
    }

    private function isStillReferenced(string $url): bool
    {
        $identity = $this->mediaIdentity($url);
        if ($identity === null) {
            return false;
        }

        foreach (['cases' => ['img_url', 'map_url'], 'levels' => ['img_url'], 'questions' => ['img_url'], 'characters' => ['img_url'], 'evidences' => ['img_url', 'audio_url', 'metadata']] as $table => $columns) {
            foreach (DB::table($table)->select(['id', ...$columns])->lazyById(100) as $row) {
                $urls = array_filter([$row->img_url, $row->audio_url ?? null, $row->map_url ?? null]);
                if (isset($row->metadata)) {
                    $urls = array_merge($urls, $this->extractMetadataImageUrls(json_decode($row->metadata, true)));
                }
                foreach ($urls as $reference) {
                    if ($this->mediaIdentity($reference) === $identity) {
                        return true;
                    }
                }
            }
        }

        return false;
    }

    /** @return array<int, string> */
    public function extractMetadataImageUrls(?array $metadata): array
    {
        $urls = [];
        foreach (MetadataImageReferences::paths($metadata) as $url) {
            if (is_string($url) && trim($url) !== '') {
                $urls[] = $url;
            }
        }

        return array_values(array_unique($urls));
    }

    public function cleanupOrphanedMetadataImages(?array $oldMetadata, ?array $newMetadata): void
    {
        $removedUrls = array_diff(
            $this->extractMetadataImageUrls($oldMetadata),
            $this->extractMetadataImageUrls($newMetadata),
        );

        foreach ($removedUrls as $url) {
            $this->delete($url);
        }
    }

    public function delete(?string $url): void
    {
        if (!$url) return;

        $fullPath = $this->localPath($url);
        if ($fullPath !== null) {
            if ($this->isStillReferenced($url)) {
                return;
            }

            try {
                if (File::exists($fullPath) && !File::delete($fullPath)) {
                    Log::warning('Failed to delete local media file.');
                }
            } catch (\Throwable $exception) {
                Log::warning('Failed to delete local media file.', ['exception_class' => $exception::class]);
            }
            return;
        }

        $asset = $this->cloudinaryAsset($url);
        if ($asset === null || $this->isStillReferenced($url)) {
            return;
        }

        $cloudinary = app(Cloudinary::class);

        try {
            $result = $cloudinary->uploadApi()->destroy($asset['public_id'], ['resource_type' => $asset['resource_type']]);
            if (!in_array($result['result'] ?? null, ['ok', 'not found'], true)) {
                Log::warning('Cloudinary deletion did not confirm removal.');
            }
        } catch (\Throwable $exception) {
            Log::warning('Cloudinary deletion failed.', ['exception_class' => $exception::class]);
        }
    }
}
