<?php

namespace App\Console\Commands;

use App\Models\Evidence;
use App\Models\GameCase;
use App\Services\Case\CaseBundleMediaResolver;
use App\Services\MediaService;
use App\Support\MetadataImageReferences;
use Illuminate\Console\Command;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

final class PrivatizeCaseMedia extends Command
{
    protected $signature = 'case:privatize-media {case_id} {--apply} {--confirm-database=} {--source-root=} {--fetch-cloudinary} {--inventory=}';

    protected $description = 'Verify legacy case media and optionally switch one case to private references';

    public function handle(MediaService $media, CaseBundleMediaResolver $remote): int
    {
        $case = GameCase::with('characters', 'evidences', 'zones.levels.questions')->find($this->argument('case_id'));
        $apply = $this->option('apply');
        if (! $case || ($apply && $this->option('confirm-database') !== DB::connection()->getDatabaseName())) {
            $this->error('A case and, for apply, the exact database name are required.');

            return self::FAILURE;
        }

        $created = [];
        $inventory = [];
        $updates = [];
        try {
            $rows = [$case, ...$case->characters, ...$case->evidences];
            foreach ($case->zones->flatMap->levels as $level) {
                array_push($rows, $level, ...$level->questions);
            }

            foreach ($rows as $row) {
                $original = [];
                $replacement = [];
                foreach (['img_url', 'audio_url', 'map_url'] as $field) {
                    $url = $row->getRawOriginal($field);
                    if (is_string($url) && $url !== '') {
                        $newUrl = $this->inspect($url, $case, $field === 'audio_url', $media, $remote, $created, $inventory);
                        if ($newUrl !== $url) {
                            $original[$field] = $url;
                            $replacement[$field] = $newUrl;
                        }
                    }
                }

                $metadata = $row->getAttribute('metadata');
                if (is_array($metadata)) {
                    $newMetadata = $metadata;
                    foreach (MetadataImageReferences::paths($metadata) as $field => $url) {
                        if (is_string($url) && $url !== '') {
                            $audio = $field === 'url' && $row instanceof Evidence && $row->evidence_type->value === 'audio';
                            data_set($newMetadata, $field, $this->inspect($url, $case, $audio, $media, $remote, $created, $inventory));
                        }
                    }
                    if ($newMetadata !== $metadata) {
                        $original['metadata'] = $row->getRawOriginal('metadata');
                        $replacement['metadata'] = $newMetadata;
                    }
                }
                if ($replacement !== []) {
                    $updates[] = [$row, $original, $replacement];
                }
            }

            if ($this->option('inventory')) {
                $stream = fopen((string) $this->option('inventory'), 'xb');
                if ($stream === false) {
                    throw new RuntimeException('Could not create the private inventory.');
                }
                try {
                    if (fwrite($stream, json_encode($inventory, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR)) === false) {
                        throw new RuntimeException('Could not write the private inventory.');
                    }
                } finally {
                    fclose($stream);
                }
            }

            if ($apply) {
                DB::transaction(function () use ($case, $updates): void {
                    GameCase::query()->lockForUpdate()->findOrFail($case->id);
                    foreach ($updates as [$row, $original, $replacement]) {
                        /** @var Model $row */
                        $current = $row->newModelQuery()->lockForUpdate()->findOrFail($row->getKey());
                        foreach ($original as $key => $value) {
                            if ($current->getRawOriginal($key) !== $value) {
                                throw new RuntimeException('A case media reference changed during verification.');
                            }
                        }
                        $current->forceFill($replacement)->saveOrFail();
                    }
                });
            }
        } catch (Throwable) {
            foreach ($created as $reference) {
                $media->delete($reference);
            }
            $this->error('Verification failed. Check the case references, ownership, media type, and source availability.');

            return self::FAILURE;
        }

        $this->info(count($inventory).' legacy files verified. '.($apply ? 'Private references saved.' : 'Database and media unchanged.'));

        return self::SUCCESS;
    }

    private function inspect(string $url, GameCase $case, bool $audio, MediaService $media, CaseBundleMediaResolver $remote, array &$created, array &$inventory): string
    {
        if (MediaService::privateReference($url, $case->id) && $media->localPath($url)) {
            return $url;
        }
        if (isset($inventory[$url])) {
            return $inventory[$url]['reference'] ?? $url;
        }

        $path = parse_url($url, PHP_URL_PATH);
        if (! $audio && preg_match('#\A/assets/documents/[a-z-]+/[a-z0-9_-]+\.(?:png|svg)\z#i', $url)) {
            return $url;
        }

        $local = $media->ownsLegacyLocalAsset($url, $case);
        $cloud = $media->ownsCloudinaryAsset($url, $case->id);
        $file = $local ? $media->localPath($url) : null;
        $download = null;
        if ($local && ! $file && is_string($path) && $this->option('source-root')) {
            $root = realpath((string) $this->option('source-root'));
            $candidate = $root === false ? false : realpath($root.$path);
            if ($candidate !== false && str_starts_with($candidate, $root.DIRECTORY_SEPARATOR)) {
                $file = $candidate;
            }
        }
        if ($cloud && $this->option('fetch-cloudinary')) {
            $download = $remote->fetchRemote($url, 10 * 1024 * 1024);
            $file = $download;
        }
        if (! $file || ! is_string($path)) {
            throw new RuntimeException('A required media source is missing.');
        }

        try {
            $name = basename($path);
            $media->validateFromPath($file, $name, $audio);
            $digest = hash_file('sha256', $file);
            $reference = $this->option('apply')
                ? $media->storeFromPath($file, $name, $case->title, '', true, $case->id, $audio, $created)
                : null;
            if ($reference !== null) {
                $stored = $media->localPath($reference);
                if ($stored === null || hash_file('sha256', $stored) !== $digest) {
                    throw new RuntimeException('The copied media did not match.');
                }
            }
            $inventory[$url] = ['sha256' => $digest, 'reference' => $reference];

            return $reference ?? $url;
        } finally {
            if ($download !== null) {
                unlink($download);
            }
        }
    }
}
