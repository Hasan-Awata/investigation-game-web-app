<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\StoreQuestionRequest;
use App\Http\Requests\Admin\UpdateQuestionRequest;
use App\Models\GameCase;
use App\Models\Level;
use App\Models\Question;
use App\Services\ActiveInvestigationAuthoring;
use App\Services\MediaService;
use App\Services\QuestionAuthoring;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Throwable;

class AdminQuestionController extends Controller
{
    public function __construct(
        private readonly MediaService $mediaService,
        private readonly QuestionAuthoring $authoring,
        private readonly ActiveInvestigationAuthoring $activeInvestigations,
    ) {}

    public function store(StoreQuestionRequest $request): JsonResponse
    {
        $question = $this->save($request, null);

        return response()->json([
            'message' => 'Question and choices created successfully.',
            'question' => $question,
        ], 201);
    }

    public function update(UpdateQuestionRequest $request, Question $question): JsonResponse
    {
        $question = $this->save($request, $question);

        return response()->json(['message' => 'Question updated.', 'question' => $question]);
    }

    public function destroy(Question $question): JsonResponse
    {
        $caseId = $question->level->zone->case_id;
        DB::transaction(function () use ($caseId, $question) {
            $case = GameCase::query()->lockForUpdate()->findOrFail($caseId);
            $rooms = $this->activeInvestigations->lockActiveRooms($case);
            $question->refresh();
            $this->authoring->validate($question->level, $question, null, $rooms);
            $image = $question->getRawOriginal('img_url');
            $question->delete();
            DB::afterCommit(fn () => $this->cleanupMedia($caseId, [$image]));
        }, 3);

        return response()->json(['message' => 'Question deleted.']);
    }

    private function save(StoreQuestionRequest|UpdateQuestionRequest $request, ?Question $question): Question
    {
        $data = $request->validated();
        $level = Level::with('zone.gameCase')->findOrFail($data['level_id']);
        $case = $level->zone->gameCase;
        $choices = $data['choices'] ?? [];
        $this->authoring->validate($level, $question, $choices);
        $created = [];
        try {
            return DB::transaction(function () use ($case, $level, $question, $data, $choices, $request, &$created) {
                $lockedCase = GameCase::query()->lockForUpdate()->findOrFail($case->id);
                $rooms = $question ? $this->activeInvestigations->lockActiveRooms($lockedCase) : null;
                $destination = $level->fresh('zone.gameCase');
                $current = $question?->fresh('level.zone');
                if (! $destination || (int) $destination->zone->case_id !== (int) $case->id
                    || ($question && (int) $current?->level->zone->case_id !== (int) $case->id)) {
                    throw ValidationException::withMessages(['level_id' => 'Choose an available level in this case.']);
                }
                $this->authoring->validate($destination, $current, $choices, $rooms);
                $image = $this->mediaService->store(
                    $request->file('image'), $destination->zone->gameCase->title, 'Levels/'.Str::slug($destination->title),
                    $request->boolean('store_locally'), $case->id, $created,
                );
                $oldImage = $current?->getRawOriginal('img_url');
                $saved = $current ?? new Question;
                $saved->fill(['level_id' => $destination->id, 'text' => $data['text']]);
                if ($current === null || array_key_exists('order_index', $data)) {
                    $saved->order_index = (int) ($data['order_index'] ?? 0);
                }
                if ($image !== null || $current === null) {
                    $saved->img_url = $image;
                }
                $saved->save();
                $this->syncChoices($saved, $choices);
                if ($image !== null && $oldImage !== null && $image !== $oldImage) {
                    DB::afterCommit(fn () => $this->cleanupMedia($case->id, [$oldImage]));
                }

                return $saved->unsetRelations()->load('choices');
            }, 3);
        } catch (Throwable $exception) {
            $this->cleanupMedia($case->id, $created);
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
            Log::warning('Failed to clean up question media.', ['exception_class' => $exception::class]);
        }
    }

    /**
     * Reconcile a question's choices by id: update rows that still exist, create
     * new ones, and delete the ones that were removed. Choice ids are preserved
     * so `requirements.required_choices` references never dangle.
     *
     * @param  array<int, array<string, mixed>>  $choices
     */
    private function syncChoices(Question $question, array $choices): void
    {
        $existing = $question->choices()->get()->keyBy('id');
        $keptIds = [];

        foreach ($choices as $choiceData) {
            $id = isset($choiceData['id']) ? (int) $choiceData['id'] : null;
            $outcomes = $choiceData['outcomes'] ?? [];
            $requirements = $choiceData['requirements'] ?? [];
            foreach (['next_question_id', 'trust_loss'] as $field) {
                if (isset($outcomes[$field])) {
                    $outcomes[$field] = (int) $outcomes[$field];
                }
            }
            foreach (['unlock_evidence', 'unlock_levels', 'unlock_location_points'] as $field) {
                if (isset($outcomes[$field])) {
                    $outcomes[$field] = array_map(intval(...), $outcomes[$field]);
                }
            }
            foreach (['required_evidence', 'required_choices'] as $field) {
                if (isset($requirements[$field])) {
                    $requirements[$field] = array_map(intval(...), $requirements[$field]);
                }
            }
            foreach ($outcomes['character_updates'] ?? [] as $index => $update) {
                $update['id'] = (int) $update['id'];
                if (isset($update['is_unlocked'])) {
                    $update['is_unlocked'] = (bool) $update['is_unlocked'];
                }
                $outcomes['character_updates'][$index] = $update;
            }

            $attributes = [
                'text' => $choiceData['text'],
                'outcomes' => $outcomes ?: null,
                'requirements' => $requirements ?: null,
            ];

            if ($id !== null && $existing->has($id)) {
                $existing->get($id)->update($attributes);
                $keptIds[] = $id;
            } else {
                $keptIds[] = $question->choices()->create($attributes)->id;
            }
        }

        $existing->keys()->diff($keptIds)->each(function ($removedId) use ($existing) {
            $existing->get($removedId)->delete();
        });
    }
}
