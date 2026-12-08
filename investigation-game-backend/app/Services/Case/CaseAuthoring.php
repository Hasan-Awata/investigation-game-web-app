<?php

namespace App\Services\Case;

use App\Models\GameCase;
use App\Services\MediaService;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Throwable;

final class CaseAuthoring
{
    public function __construct(
        private readonly MediaService $media,
        private readonly EvidenceMediaReadiness $evidenceMedia,
    ) {}

    public function save(
        array $attributes,
        ?UploadedFile $cover,
        ?UploadedFile $map,
        bool $clearMap,
        ?int $caseId = null,
    ): GameCase {
        $created = [];
        $replaced = [];
        try {
            $case = DB::transaction(function () use ($attributes, $cover, $map, $clearMap, &$caseId, &$created, &$replaced) {
                $case = $caseId === null
                    ? GameCase::create([...$attributes, 'img_url' => null, 'map_url' => null])
                    : GameCase::query()->lockForUpdate()->findOrFail($caseId);
                $caseId = $case->id;

                if ($attributes['is_published'] && ! $case->is_published) {
                    $this->evidenceMedia->assertCaseCanBePublished($case);
                }

                if ($cover !== null) {
                    $attributes['img_url'] = $this->media->store($cover, $caseId, $created);
                }
                if ($map !== null || $clearMap) {
                    $attributes['map_url'] = $this->media->store($map, $caseId, $created);
                }
                foreach (['img_url', 'map_url'] as $column) {
                    if (array_key_exists($column, $attributes) && $attributes[$column] !== $case->getRawOriginal($column)) {
                        $replaced[] = $case->getRawOriginal($column);
                    }
                }
                $case->update($attributes);

                return $case;
            });
        } catch (Throwable $exception) {
            if ($caseId !== null) {
                $this->media->deleteCaseOrphans($caseId, $created);
            }
            throw $exception;
        }

        $this->media->deleteCaseOrphans($case->id, $replaced);

        return $case;
    }
}
