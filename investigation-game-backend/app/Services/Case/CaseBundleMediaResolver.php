<?php

namespace App\Services\Case;

use App\Services\MediaService;
use Illuminate\Validation\ValidationException;

/**
 * Bridges the media references inside a case bundle (`media/...` relative
 * paths) and the media service that actually owns the bytes.
 *
 * On import: take a path inside the extracted archive and hand the bytes to
 * {@see MediaService}. On export: take a stored media URL and resolve it to a
 * local absolute path.
 */
class CaseBundleMediaResolver
{
    public function __construct(private readonly MediaService $mediaService) {}

    /**
     * Resolve a manifest `media/...` reference to an absolute path inside the
     * extracted bundle. Returns null when the reference is malformed, escapes
     * the archive, or points at a file that does not exist.
     */
    public function absolutePath(string $extractDir, ?string $relPath): ?string
    {
        if ($relPath === null) {
            return null;
        }

        $relPath = ltrim(str_replace('\\', '/', trim($relPath)), '/');

        if ($relPath === '' || ! str_starts_with($relPath, 'media/')) {
            return null;
        }

        if (preg_match('#(^|/)\.\.(/|$)#', $relPath)) {
            return null;
        }

        $base = realpath($extractDir);
        if ($base === false) {
            return null;
        }

        $candidate = $base.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $relPath);
        $real = realpath($candidate);

        if ($real === false || ! is_file($real)) {
            return null;
        }

        $baseWithSeparator = rtrim($base, DIRECTORY_SEPARATOR).DIRECTORY_SEPARATOR;
        if (! str_starts_with($real, $baseWithSeparator)) {
            return null;
        }

        return $real;
    }

    /**
     * Store a bundle media reference through {@see MediaService}.
     *
     * @throws ValidationException when the reference cannot be resolved.
     */
    public function resolve(
        string $extractDir,
        ?string $relPath,
        int $caseId,
        bool $isAudio = false,
        array &$createdMedia = [],
        bool $isMap = false,
    ): ?string {
        if ($relPath === null || $relPath === '') {
            return null;
        }

        $absolutePath = $this->absolutePath($extractDir, $relPath);

        if ($absolutePath === null) {
            throw ValidationException::withMessages([
                'media' => ["Media asset '{$relPath}' could not be resolved inside the bundle."],
            ]);
        }

        $url = $this->mediaService->storeFromPath(
            $absolutePath,
            basename($absolutePath),
            $caseId,
            $isAudio,
            $createdMedia,
            $isMap,
        );

        if ($url === null || $url === '') {
            throw ValidationException::withMessages(['media' => 'The referenced media file could not be stored.']);
        }

        return $url;
    }

    /**
     * Resolve media owned by the case or a shipped signature for export.
     */
    public function archiveLocal(?string $url, int $caseId): ?string
    {
        return $this->mediaService->localPath($url, allowShipped: true, caseId: $caseId);
    }
}
