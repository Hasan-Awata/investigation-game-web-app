<?php

namespace App\Services;

use App\Enums\LevelPresentationType;
use App\Models\Choice;
use App\Models\Level;
use App\Models\Question;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class QuestionAuthoring
{
    public function __construct(private readonly ActiveInvestigationAuthoring $activeInvestigations) {}

    public function validate(Level $level, ?Question $question, ?array $submitted, ?Collection $lockedRooms = null): void
    {
        $case = $level->zone->gameCase;
        $levelId = (int) $level->id;
        $questionId = $question?->id;
        $deleting = $submitted === null;
        $moving = $question && (int) $question->level_id !== $levelId;
        $levels = Level::query()->whereHas('zone', fn ($query) => $query->where('case_id', $case->id))
            ->get(['id', 'presentation_type'])->keyBy('id');
        $questions = Question::query()->whereIn('level_id', $levels->modelKeys())
            ->pluck('level_id', 'id');
        $choices = Choice::query()->whereHas('question.level.zone', fn ($query) => $query->where('case_id', $case->id))
            ->get(['id', 'question_id', 'text', 'outcomes'])->keyBy('id');
        $byQuestion = $choices->groupBy('question_id');
        $projected = $choices->all();
        $previous = $question ? ($byQuestion->get($questionId) ?? collect()) : collect();
        $removed = array_fill_keys($previous->pluck('id')->all(), true);
        $changedPoints = [];
        $errors = [];
        $evidenceIds = [];
        $characterIds = [];

        foreach ($submitted ?? [] as $index => $choice) {
            $id = $choice['id'] ?? null;
            if ($id !== null && (! $question || (int) $choices->get($id)?->question_id !== (int) $questionId)) {
                $errors["choices.$index.id"][] = 'Choose a choice belonging to this question.';
            } elseif ($id !== null) {
                unset($removed[$id]);
                $projected[$id] = (clone $choices[$id])->forceFill(['text' => $choice['text']]);
                if ($level->presentation_type === LevelPresentationType::Location
                    && $this->isCoordinate($choices[$id]) && ! $this->isCoordinate($projected[$id])) {
                    $changedPoints[] = $id;
                }
            }
            $outcomes = $choice['outcomes'] ?? [];
            $requirements = $choice['requirements'] ?? [];
            array_push($evidenceIds, ...($outcomes['unlock_evidence'] ?? []), ...($requirements['required_evidence'] ?? []));
            array_push($characterIds, ...array_column($outcomes['character_updates'] ?? [], 'id'));
        }
        $projected = array_diff_key($projected, $removed);
        $evidence = $case->evidences()->whereKey($evidenceIds)->pluck('evidences.id')->flip();
        $characters = $case->characters()->whereKey($characterIds)->pluck('characters.id')->flip();
        $pointIsValid = function (int $id) use ($projected, $questions, $levels, $questionId, $levelId): bool {
            $choice = $projected[$id] ?? null;
            $targetLevel = $choice && (int) $choice->question_id === $questionId
                ? $levelId : $questions->get($choice?->question_id);

            return $choice && $levels->get($targetLevel)?->presentation_type === LevelPresentationType::Location
                && $this->isCoordinate($choice);
        };

        foreach ($submitted ?? [] as $index => $choice) {
            $outcomes = $choice['outcomes'] ?? [];
            $requirements = $choice['requirements'] ?? [];
            $path = "choices.$index";
            $next = $outcomes['next_question_id'] ?? null;
            $destination = $next !== null && (int) $next === $questionId ? $levelId : $questions->get($next);
            if ($next !== null && (int) $destination !== $levelId) {
                $errors["$path.outcomes.next_question_id"][] = 'Choose a question in this level.';
            }
            $this->validateIds($errors, "$path.outcomes.unlock_evidence", $outcomes['unlock_evidence'] ?? [], $evidence->has(...));
            $this->validateIds($errors, "$path.outcomes.unlock_levels", $outcomes['unlock_levels'] ?? [], $levels->has(...));
            $this->validateIds($errors, "$path.outcomes.unlock_location_points", $outcomes['unlock_location_points'] ?? [], $pointIsValid);
            $this->validateIds($errors, "$path.requirements.required_evidence", $requirements['required_evidence'] ?? [], $evidence->has(...));
            foreach ($outcomes['character_updates'] ?? [] as $offset => $update) {
                if (! $characters->has($update['id'])) {
                    $errors["$path.outcomes.character_updates.$offset.id"][] = 'Choose a character in this case.';
                }
                if (array_key_exists('is_unlocked', $update) && ! RoomCharacterOutcomes::isReveal($update)) {
                    $errors["$path.outcomes.character_updates.$offset.is_unlocked"][] = 'A choice can reveal a character but cannot hide one.';
                }
            }
        }

        if ($question) {
            foreach ($choices as $choice) {
                if ((int) $choice->question_id === $questionId) {
                    continue;
                }
                $sourceLevel = (int) $questions[$choice->question_id];
                if (($deleting || $moving) && (int) ($choice->outcomes['next_question_id'] ?? 0) === $questionId
                    && $sourceLevel === (int) $question->level_id) {
                    $errors[$moving ? 'level_id' : 'choices'][] = 'Another question still links to this question.';
                }
                foreach ((array) ($choice->outcomes['unlock_location_points'] ?? []) as $target) {
                    if (! is_int($target) && ! is_string($target)) {
                        continue;
                    }
                    $old = $previous->get($target);
                    if ($old && $levels->get($question->level_id)?->presentation_type === LevelPresentationType::Location
                        && $this->isCoordinate($old) && ! $pointIsValid((int) $target)) {
                        $errors[$moving ? 'level_id' : 'choices'][] = 'Another question still unlocks an affected location point.';
                    }
                }
            }
            $affected = $moving || $deleting ? $previous->pluck('id')->all() : [...array_keys($removed), ...$changedPoints];
            if ($affected !== [] && $lockedRooms?->isNotEmpty() && $this->affectsActiveRoom($lockedRooms, $affected)) {
                $errors[$moving ? 'level_id' : 'choices'][] = 'This change would disrupt an active investigation.';
            }
        }
        if ($errors !== []) {
            throw ValidationException::withMessages(array_map(array_unique(...), $errors));
        }

        if ($question && $lockedRooms?->isNotEmpty()) {
            $levelFor = fn (Choice $choice) => $levels->get($questions[$choice->question_id]);
            $before = $this->activeInvestigations->revealSources($choices, $levelFor);
            $otherChoices = $choices->reject(fn (Choice $choice) => (int) $choice->question_id === $questionId)->values();
            $replacement = array_map(fn (array $choice) => (new Choice)->forceFill([
                'id' => isset($choice['id']) ? (int) $choice['id'] : null,
                'question_id' => $questionId,
                'outcomes' => $choice['outcomes'] ?? null,
            ]), $submitted ?? []);
            $after = $this->activeInvestigations->revealSources(
                $otherChoices->concat($replacement),
                fn (Choice $choice) => (int) $choice->question_id === $questionId ? $level : $levelFor($choice),
            );
            $this->activeInvestigations->preserveReveals($case, $lockedRooms, $before, $after, 'choices');
        }
    }

    private function affectsActiveRoom(Collection $rooms, array $choiceIds): bool
    {
        foreach (['room_inspections', 'room_unlocked_location_points'] as $table) {
            if (DB::table($table)->whereIntegerInRaw('room_id', $rooms)->whereIntegerInRaw('choice_id', $choiceIds)->exists()) {
                return true;
            }
        }

        return false;
    }

    private function validateIds(array &$errors, string $path, array $ids, callable $valid): void
    {
        foreach ($ids as $index => $id) {
            if (! $valid((int) $id)) {
                $errors["$path.$index"][] = 'Choose an available reference in this case.';
            }
        }
    }

    private function isCoordinate(Choice $choice): bool
    {
        return preg_match('/^\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\|.+$/u', $choice->text) === 1;
    }
}
