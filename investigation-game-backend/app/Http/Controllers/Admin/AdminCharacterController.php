<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\StoreCharacterRequest;
use App\Http\Requests\Admin\UpdateCharacterRequest;
use App\Models\Character;
use App\Models\GameCase;
use App\Services\CharacterAuthoring;
use App\Services\MediaService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Throwable;

class AdminCharacterController extends Controller
{
    public function __construct(
        private readonly MediaService $mediaService,
        private readonly CharacterAuthoring $authoring,
    ) {}

    public function store(StoreCharacterRequest $request): JsonResponse
    {
        $character = $this->save($request);

        return response()->json(['message' => 'Character added successfully.', 'character' => $character], 201);
    }

    public function update(UpdateCharacterRequest $request, Character $character): JsonResponse
    {
        $character = $this->save($request, $character);

        return response()->json(['message' => 'Character profile updated.', 'character' => $character]);
    }

    public function destroy(Character $character): JsonResponse
    {
        DB::transaction(function () use ($character) {
            GameCase::query()->lockForUpdate()->findOrFail($character->case_id);
            $character->refresh();
            $this->authoring->validateDeletion($character);
            $image = $character->getRawOriginal('img_url');
            $character->delete();
            DB::afterCommit(fn () => $this->cleanupMedia($character->case_id, [$image]));
        }, 3);

        return response()->json(['message' => 'Character deleted.']);
    }

    private function save(StoreCharacterRequest|UpdateCharacterRequest $request, ?Character $character = null): Character
    {
        $data = $request->safe()->only(['case_id', 'zone_id', 'name', 'statement', 'background', 'is_guilty', 'charge', 'default_status']);
        $data['background'] ??= null;
        $data['charge'] ??= null;
        $data['is_guilty'] = $request->boolean('is_guilty');
        $created = [];

        try {
            return DB::transaction(function () use ($request, $character, $data, &$created) {
                $case = GameCase::query()->lockForUpdate()->findOrFail($data['case_id']);
                $zoneId = (int) $data['zone_id'];
                if (! $case->zones()->whereKey($zoneId)->exists()) {
                    throw ValidationException::withMessages(['zone_id' => 'Choose an available zone in this case.']);
                }

                $saved = $character?->refresh() ?? new Character;
                if ($character !== null) {
                    $this->authoring->validateUpdate($saved, $zoneId, $data['is_guilty']);
                } else {
                    $this->authoring->validateCreation($case, $data['is_guilty']);
                }
                $oldImage = $saved->getRawOriginal('img_url');
                $image = $this->mediaService->store($request->file('image'), $case->title, 'Characters', $request->boolean('store_locally'), $case->id, $created);
                $saved->fill($data);
                if ($image !== null || $character === null) {
                    $saved->img_url = $image;
                }
                $saved->save();
                if ($image !== null && $oldImage !== null && $image !== $oldImage) {
                    DB::afterCommit(fn () => $this->cleanupMedia($case->id, [$oldImage]));
                }

                return $saved->refresh();
            }, 3);
        } catch (Throwable $exception) {
            $this->cleanupMedia((int) $data['case_id'], $created);
            throw $exception;
        }
    }

    private function cleanupMedia(int $caseId, array $urls): void
    {
        if (array_filter($urls) === []) {
            return;
        }
        try {
            DB::transaction(function () use ($caseId, $urls) {
                GameCase::query()->lockForUpdate()->find($caseId);
                foreach ($urls as $url) {
                    $this->mediaService->delete($url);
                }
            }, 3);
        } catch (Throwable $exception) {
            Log::warning('Failed to clean up character media.', ['exception_class' => $exception::class]);
        }
    }
}
