<?php

namespace App\Services;

use App\Enums\LevelPresentationType;
use App\Enums\RoomStatus;
use App\Models\Choice;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\Level;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class ActiveInvestigationAuthoring
{
    /**
     * Call after taking the case lock and before reading gameplay state.
     *
     * @return Collection<int, int>
     */
    public function lockActiveRooms(GameCase $case): Collection
    {
        return $case->rooms()->where('status', RoomStatus::Active->value)
            ->orderBy('id')->lockForUpdate()->pluck('id');
    }

    /**
     * @param  iterable<Choice>  $choices
     * @param  callable(Choice): ?Level  $levelFor
     * @return array<int, array<string, array{choice: ?int, question: ?int, level: int, location: bool}>>
     */
    public function revealSources(iterable $choices, callable $levelFor): array
    {
        $sources = [];
        foreach ($choices as $index => $choice) {
            $level = $levelFor($choice);
            foreach ($choice->outcomes['character_updates'] ?? [] as $update) {
                if (! $level || ! RoomCharacterOutcomes::isReveal($update)) {
                    continue;
                }
                $location = $level->presentation_type === LevelPresentationType::Location;
                $key = implode(':', [$choice->id ?? "new-$index", $choice->question_id, $level->id, (int) $location]);
                $sources[(int) $update['id']][$key] = [
                    'choice' => $choice->id, 'question' => $choice->question_id, 'level' => $level->id, 'location' => $location,
                ];
            }
        }

        return $sources;
    }

    public function preserveReveals(GameCase $case, Collection $rooms, array $before, array $after, string $field): void
    {
        $affected = array_filter($before, fn ($sources, $id) => array_diff_key($sources, $after[$id] ?? []) !== [], ARRAY_FILTER_USE_BOTH);
        if ($affected === [] || $rooms->isEmpty()) {
            return;
        }

        $pending = DB::table('room_characters')->join('characters', 'characters.id', '=', 'room_characters.character_id')
            ->where('characters.case_id', $case->id)->whereIntegerInRaw('room_id', $rooms)
            ->whereIntegerInRaw('character_id', array_keys($affected))->where('is_unlocked', false)
            ->where('characters.is_guilty', true)->get(['room_id', 'character_id']);
        if ($pending->isEmpty()) {
            return;
        }

        $roomIds = $pending->pluck('room_id')->unique();
        $choiceIds = $questionIds = $levelIds = [];
        foreach (array_keys($affected) as $id) {
            foreach ($before[$id] + ($after[$id] ?? []) as $source) {
                if ($source['location']) {
                    $choiceIds[] = $source['choice'];
                } else {
                    $questionIds[] = $source['question'];
                    $levelIds[] = $source['level'];
                }
            }
        }
        $inspected = $this->consumed('room_inspections', 'choice_id', $roomIds, $choiceIds);
        $resolutions = DB::table('room_question_resolutions')->whereIntegerInRaw('room_id', $roomIds)
            ->whereIntegerInRaw('question_id', array_unique(array_filter($questionIds)))
            ->get(['room_id', 'level_id', 'question_id']);
        $resolved = $resolutions->groupBy('room_id')->map(
            fn ($rows) => $rows->keyBy(fn ($row) => "$row->level_id:$row->question_id")->all(),
        )->all();
        $completed = $this->consumed('room_completed_levels', 'level_id', $roomIds, $levelIds);

        foreach ($pending as $pivot) {
            $room = $pivot->room_id;
            $available = fn (array $source) => $source['location']
                ? ! isset($inspected[$room][$source['choice']])
                : ! isset($resolved[$room][$source['level'].':'.$source['question']])
                    && ! isset($completed[$room][$source['level']]);
            $id = $pivot->character_id;
            if (array_filter($before[$id], $available) !== [] && array_filter($after[$id] ?? [], $available) === []) {
                throw ValidationException::withMessages([$field => 'Keep a usable way to reveal the culprit in active investigations.']);
            }
        }
    }

    public function preserveRevealsAfterLevelDeletion(GameCase $case, Collection $rooms, array $levelIds, string $field): void
    {
        if ($rooms->isEmpty() || $levelIds === []) {
            return;
        }

        $choices = Choice::query()->whereNotNull('outcomes')->with('question.level')
            ->whereHas('question.level.zone', fn ($query) => $query->where('case_id', $case->id))->lazyById(500);
        $before = $this->revealSources($choices, fn (Choice $choice) => $choice->question->level);
        $after = array_map(fn ($sources) => array_filter($sources, fn ($source) => ! in_array($source['level'], $levelIds, true)), $before);
        $this->preserveReveals($case, $rooms, $before, $after, $field);
    }

    public function preserveZoneDiscovery(GameCase $case, Collection $rooms, Level $level, string $field): void
    {
        $zone = $level->zone_id;
        $withdrawsCharacter = GameRoom::query()->where('case_id', $case->id)->whereIntegerInRaw('id', $rooms)
            ->whereHas('unlockedLevels', fn ($query) => $query->where('levels.id', $level->id))
            ->whereHas('unlockedCharacters', fn ($query) => $query->where('characters.case_id', $case->id)->where('characters.zone_id', $zone))
            ->whereDoesntHave('unlockedLevels', fn ($query) => $query->where('levels.zone_id', $zone)->where('levels.id', '!=', $level->id))
            ->exists();
        if ($withdrawsCharacter) {
            throw ValidationException::withMessages([$field => 'Keep a discovered level in this zone for active investigations.']);
        }
    }

    private function consumed(string $table, string $column, Collection $roomIds, array $ids): array
    {
        return DB::table($table)->whereIntegerInRaw('room_id', $roomIds)
            ->whereIntegerInRaw($column, array_unique(array_filter($ids)))->get(['room_id', $column])
            ->groupBy('room_id')->map(fn ($rows) => $rows->pluck($column)->flip()->all())->all();
    }
}
