<?php

namespace App\Services;

use App\Models\GameCase;
use App\Support\MediaValidationRules;
use App\Support\MetadataImageReferences;
use App\Support\SharedDocumentAssets;
use finfo;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;
use League\Flysystem\FilesystemException;

class MediaService
{
    public function store(?UploadedFile $file, ?int $caseId, array &$createdMedia = []): ?string
    {
        if (! $file) {
            return null;
        }

        return $this->storePrivate($file, $caseId, $createdMedia);
    }

    /**
     * Store an existing file through the same hashing and storage pipeline as
     * an uploaded file.
     */
    public function storeFromPath(
        string $absolutePath,
        string $originalName,
        int $caseId,
        bool $isAudio = false,
        array &$createdMedia = [],
        bool $isMap = false,
    ): ?string {
        $file = $this->validateFromPath($absolutePath, $originalName, $isAudio, $isMap ? 'case.map' : 'media', $isMap);

        return $this->storePrivate($file, $caseId, $createdMedia);
    }

    public function validateFromPath(
        string $absolutePath,
        string $originalName,
        bool $isAudio = false,
        string $field = 'media',
        bool $isMap = false,
    ): UploadedFile {
        if (! is_file($absolutePath) || ! is_readable($absolutePath)) {
            throw ValidationException::withMessages([
                $field => ['The media file is missing or unreadable.'],
            ]);
        }

        $file = new UploadedFile($absolutePath, $originalName, null, null, true);
        $rules = match (true) {
            $isMap => MediaValidationRules::MAP,
            $isAudio => MediaValidationRules::AUDIO,
            default => MediaValidationRules::IMAGE,
        };
        $validator = Validator::make(
            ['media' => $file],
            ['media' => ['required', ...$rules]],
            [],
            ['media' => $field],
        );

        if ($validator->fails()) {
            throw ValidationException::withMessages([$field => $validator->errors()->get('media')]);
        }

        return $file;
    }

    public function localPath(?string $url, bool $allowShipped = false, ?int $caseId = null): ?string
    {
        $path = self::localUrlPath($url);
        if ($path === null) {
            return null;
        }

        if (self::isPrivatePath($path, $caseId)) {
            $disk = Storage::disk('local');
            $root = realpath($disk->path(''));
            $key = substr($path, strlen('/api/'));
            $file = realpath($disk->path($key));
            $expected = $root.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $key);

            return $root !== false && $file === $expected && is_file($file) ? $file : null;
        }

        return $allowShipped ? $this->shippedPath($path) : null;
    }

    private static function localUrlPath(?string $url): ?string
    {
        $parts = $url ? parse_url($url) : false;
        if ($parts === false || isset($parts['user']) || isset($parts['pass'])
            || isset($parts['scheme']) && (! isset($parts['host']) || ! in_array(strtolower($parts['scheme']), ['http', 'https'], true))) {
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

        $path = '/'.ltrim(rawurldecode($parts['path'] ?? ''), '/');

        return str_contains($path, '\\') || str_contains($path, "\0") || preg_match('#(^|/)\.{1,2}(/|$)#', $path)
            ? null : $path;
    }

    private function shippedPath(string $path): ?string
    {
        if (! str_starts_with($path, SharedDocumentAssets::SIGNATURES)
            || ! preg_match('/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*\.(?:svg|png)$/iD', substr($path, strlen(SharedDocumentAssets::SIGNATURES)))) {
            return null;
        }

        $public = realpath(public_path());
        $real = $public === false ? false : realpath($public.$path);
        if ($real === false || ! is_file($real)) {
            return null;
        }

        $prefix = str_replace('\\', '/', $public).'/'.ltrim(SharedDocumentAssets::SIGNATURES, '/');
        $candidate = str_replace('\\', '/', $real);
        if (PHP_OS_FAMILY === 'Windows') {
            $prefix = strtolower($prefix);
            $candidate = strtolower($candidate);
        }

        return str_starts_with($candidate, $prefix) ? $real : null;
    }

    public function existingCaseReference(?string $url, int $caseId, ?bool $isAudio = null): ?string
    {
        $reference = self::privateReference($url, $caseId);
        $path = $reference === null ? null : $this->localPath($reference, caseId: $caseId);

        if ($path === null || ($isAudio !== null && ! is_readable($path))) {
            return null;
        }
        if ($isAudio === null) {
            return $reference;
        }

        $mime = $this->detectMimeType($path);

        return $mime !== null && str_starts_with($mime, $isAudio ? 'audio/' : 'image/') ? $reference : null;
    }

    public function caseImageReference(string $url, int $caseId): ?string
    {
        $reference = $this->existingCaseReference($url, $caseId);

        return $reference !== null && preg_match('/\.(?:jpeg|jpg|png|webp)\z/', $reference)
            ? $reference : null;
    }

    public static function privateReference(?string $url, ?int $caseId = null): ?string
    {
        $path = self::localUrlPath($url);

        return $path !== null && self::isPrivatePath($path, $caseId) ? $path : null;
    }

    private static function isPrivatePath(string $path, ?int $caseId): bool
    {
        return preg_match('#\A/api/case-media/([1-9][0-9]*)/[0-9a-f]{64}\.(?:jpeg|jpg|png|webp|mp3|wav|ogg)\z#', $path, $matches)
            && ($caseId === null || $matches[1] === (string) $caseId);
    }

    public function detectMimeType(string $path): ?string
    {
        return match ((new finfo(FILEINFO_MIME_TYPE))->file($path)) {
            'image/jpeg' => 'image/jpeg',
            'image/png' => 'image/png',
            'image/webp' => 'image/webp',
            'audio/mpeg', 'audio/mp3' => 'audio/mpeg',
            'audio/ogg', 'application/ogg' => 'audio/ogg',
            'audio/wav', 'audio/x-wav', 'audio/vnd.wave', 'audio/wave' => 'audio/wav',
            default => null,
        };
    }

    private function storePrivate(UploadedFile $file, ?int $caseId, array &$createdMedia): string
    {
        if ($caseId === null) {
            throw ValidationException::withMessages(['media' => 'A saved case is required for media storage.']);
        }

        $extension = match ($this->detectMimeType($file->getPathname())) {
            'image/jpeg' => 'jpeg',
            'image/png' => 'png',
            'image/webp' => 'webp',
            'audio/mpeg' => 'mp3',
            'audio/wav' => 'wav',
            'audio/ogg' => 'ogg',
            default => throw ValidationException::withMessages(['media' => 'Unsupported media type.']),
        };
        $hash = hash_file('sha256', $file->getRealPath());
        $key = "case-media/{$caseId}/{$hash}.{$extension}";
        $reference = "/api/{$key}";
        $disk = Storage::disk('local');
        foreach (['case-media', "case-media/{$caseId}"] as $directory) {
            $path = $disk->path($directory);
            if (is_link($path) || (! is_dir($path) && ! $disk->makeDirectory($directory))
                || realpath($path) !== realpath($disk->path('')).DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $directory)) {
                throw ValidationException::withMessages(['media' => 'The media directory could not be opened.']);
            }
        }
        $exists = $disk->exists($key);
        if (is_link($disk->path($key)) || ($exists && $this->localPath($reference) === null)) {
            throw ValidationException::withMessages(['media' => 'The media file could not be opened.']);
        }
        if (! $exists) {
            $stream = fopen($file->getRealPath(), 'rb');
            if ($stream === false) {
                throw ValidationException::withMessages(['media' => 'The media file could not be opened.']);
            }
            try {
                $createdMedia[] = $reference;
                if (! $disk->put($key, $stream, 'private')) {
                    throw ValidationException::withMessages(['media' => 'The media file could not be stored.']);
                }
            } catch (FilesystemException) {
                throw ValidationException::withMessages(['media' => 'The media file could not be stored.']);
            } finally {
                fclose($stream);
            }
        }

        return $reference;
    }

    private function mediaIdentity(string $url): ?string
    {
        $local = $this->localPath($url);

        return $local !== null && PHP_OS_FAMILY === 'Windows' ? strtolower($local) : $local;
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
        $fullPath = $this->localPath($url);
        if ($fullPath === null || $this->isStillReferenced($url)) {
            return;
        }

        try {
            if (File::exists($fullPath) && ! File::delete($fullPath)) {
                Log::warning('Failed to delete local media file.');
            }
        } catch (\Throwable $exception) {
            Log::warning('Failed to delete local media file.', ['exception_class' => $exception::class]);
        }
    }

    /** @param array<int, string|null> $urls */
    public function deleteCaseOrphans(int $caseId, array $urls): void
    {
        $references = array_unique(array_filter(array_map(fn ($url) => self::privateReference($url, $caseId), $urls)));
        if ($references === []) {
            return;
        }

        try {
            DB::transaction(function () use ($caseId, $references) {
                // Serialize cleanup with uploads that can reuse the same content hash.
                GameCase::query()->lockForUpdate()->find($caseId);
                foreach ($references as $reference) {
                    $this->delete($reference);
                }
            });
        } catch (\Throwable $exception) {
            Log::warning('Failed to clean up case media.', ['exception_class' => $exception::class]);
        }
    }
}
