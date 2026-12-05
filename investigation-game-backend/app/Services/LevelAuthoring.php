<?php

namespace App\Services;

use App\Models\GameCase;
use App\Models\Level;
use App\Models\Question;
use App\Models\Zone;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Throwable;

final class LevelAuthoring
{
    public function __construct(
        private readonly ActiveInvestigationAuthoring $activeInvestigations,
        private readonly MediaService $media,
    ) {}

    public function create(array $attributes, ?UploadedFile $upload): Level
    {
        $zone = Zone::query()->findOrFail($attributes['zone_id']);
        $created = [];
        try {
            return DB::transaction(function () use ($zone, $attributes, $upload, &$created) {
                $case = GameCase::query()->lockForUpdate()->findOrFail($zone->case_id);
                $currentZone = $case->zones()->findOrFail($zone->id);
                $image = $this->media->store($upload, $case->id, $created);

                return $currentZone->levels()->create([...$attributes, 'img_url' => $image]);
            });
        } catch (Throwable $exception) {
            $this->media->deleteCaseOrphans($zone->case_id, $created);
            throw $exception;
        }
    }

    public function update(Level $level, array $attributes, ?UploadedFile $upload): Level
    {
        $caseId = $level->zone->case_id;
        $created = [];
        try {
            return DB::transaction(function () use ($caseId, $level, $attributes, $upload, &$created) {
                $case = GameCase::query()->lockForUpdate()->findOrFail($caseId);
                $rooms = $this->activeInvestigations->lockActiveRooms($case);
                $current = $case->levels()->findOrFail($level->id);
                $zoneId = (int) $attributes['zone_id'];
                if (! $case->zones()->whereKey($zoneId)->exists()) {
                    throw ValidationException::withMessages(['zone_id' => 'Choose an available zone in this case.']);
                }
                if ($zoneId !== (int) $current->zone_id) {
                    $this->activeInvestigations->preserveZoneDiscovery($case, $rooms, $current, 'zone_id');
                }

                $oldImage = $current->getRawOriginal('img_url');
                $newImage = $this->media->store($upload, $case->id, $created);
                if ($newImage !== null) {
                    $attributes['img_url'] = $newImage;
                }
                $current->update($attributes);
                $unused = $newImage !== null && $newImage !== $oldImage ? [$oldImage] : [];
                $this->cleanupAfterCommit($caseId, [...$created, ...$unused]);

                return $current;
            }, 3);
        } catch (Throwable $exception) {
            $this->cleanup($caseId, $created);
            throw $exception;
        }
    }

    public function deleteLevel(Level $level): void
    {
        $caseId = $level->zone->case_id;
        DB::transaction(function () use ($caseId, $level) {
            $case = GameCase::query()->lockForUpdate()->findOrFail($caseId);
            $rooms = $this->activeInvestigations->lockActiveRooms($case);
            $current = $case->levels()->findOrFail($level->id);
            $this->activeInvestigations->preserveZoneDiscovery($case, $rooms, $current, 'level_id');
            $this->activeInvestigations->preserveRevealsAfterLevelDeletion($case, $rooms, [$current->id], 'level_id');
            $images = [$current->getRawOriginal('img_url'), ...$this->questionImages([$current->id])];
            $current->delete();
            $this->cleanupAfterCommit($caseId, $images);
        }, 3);
    }

    public function deleteZone(Zone $zone): void
    {
        DB::transaction(function () use ($zone) {
            $case = GameCase::query()->lockForUpdate()->findOrFail($zone->case_id);
            $rooms = $this->activeInvestigations->lockActiveRooms($case);
            $current = $case->zones()->findOrFail($zone->id);
            if ($current->characters()->exists()) {
                throw ValidationException::withMessages(['zone_id' => 'Reassign the characters in this zone before deleting it.']);
            }
            $levels = $current->levels()->get(['id', 'img_url']);
            $ids = $levels->modelKeys();
            $this->activeInvestigations->preserveRevealsAfterLevelDeletion($case, $rooms, $ids, 'zone_id');
            $images = $levels->map(fn (Level $level) => $level->getRawOriginal('img_url'))->all();
            $images = [...$images, ...$this->questionImages($ids)];
            $current->delete();
            $this->cleanupAfterCommit($case->id, $images);
        }, 3);
    }

    private function questionImages(array $levelIds): array
    {
        return Question::query()->whereIntegerInRaw('level_id', $levelIds)->whereNotNull('img_url')->toBase()->pluck('img_url')->all();
    }

    private function cleanupAfterCommit(int $caseId, array $images): void
    {
        if (array_filter($images) !== []) {
            DB::afterCommit(fn () => $this->cleanup($caseId, $images));
        }
    }

    private function cleanup(int $caseId, array $images): void
    {
        $images = array_unique(array_filter($images));
        if ($images === []) {
            return;
        }
        try {
            DB::transaction(function () use ($caseId, $images) {
                GameCase::query()->lockForUpdate()->find($caseId);
                foreach ($images as $image) {
                    $this->media->delete($image);
                }
            }, 3);
        } catch (Throwable $exception) {
            Log::warning('Failed to clean up level or question media.', ['exception_class' => $exception::class]);
        }
    }
}
