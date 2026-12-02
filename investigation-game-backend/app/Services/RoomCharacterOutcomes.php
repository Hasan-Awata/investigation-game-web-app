<?php

namespace App\Services;

use App\Models\Character;
use App\Models\Choice;
use App\Models\GameCase;
use App\Models\GameRoom;

final class RoomCharacterOutcomes
{
    public static function isReveal(array $update): bool
    {
        return in_array($update['is_unlocked'] ?? null, [true, 1, '1'], true);
    }

    /** @return array<int, true> */
    public static function revealTargetIds(GameCase $case): array
    {
        $targets = [];
        $choices = Choice::query()->whereNotNull('outcomes')
            ->whereHas('question.level.zone', fn ($zone) => $zone->where('case_id', $case->id));
        foreach ($choices->select(['id', 'outcomes'])->lazyById(500) as $choice) {
            foreach ($choice->outcomes['character_updates'] ?? [] as $update) {
                if (self::isReveal($update)) {
                    $targets[(int) $update['id']] = true;
                }
            }
        }

        return $targets;
    }

    /**
     * Apply a choice's changes while the caller holds the room lock.
     *
     * @return list<array{id: int, status: string, is_unlocked?: true}> Released character changes
     */
    public function apply(GameRoom $room, array $updates): array
    {
        $changes = [];
        foreach ($updates as $update) {
            $id = $update['id'] ?? null;
            if ((! is_int($id) && ! is_string($id)) || ! ctype_digit((string) $id)) {
                continue;
            }
            $fields = array_intersect_key($update, ['status' => true]);
            if (self::isReveal($update)) {
                $fields['is_unlocked'] = true;
            }
            if ($fields !== []) {
                $id = (int) $id;
                $changes[$id] = array_replace($changes[$id] ?? [], $fields);
            }
        }
        if ($changes === []) {
            return [];
        }

        $characters = Character::query()->where('case_id', $room->case_id)->whereKey(array_keys($changes))
            ->get(['id', 'default_status']);
        $pivots = $room->characters()->whereIn('characters.id', $characters->modelKeys())
            ->get(['characters.id'])->keyBy('id');
        $rows = [];
        $deltas = [];
        $now = now();
        foreach ($characters as $character) {
            $id = $character->id;
            $previous = $pivots->get($id)?->pivot;
            $storyWasSatisfied = (bool) ($previous?->is_unlocked ?? false);
            $oldStatus = $previous?->status ?? $character->default_status->value;
            $storySatisfied = $storyWasSatisfied || isset($changes[$id]['is_unlocked']);
            $status = $changes[$id]['status'] ?? $oldStatus;
            if ($previous !== null && $storySatisfied === $storyWasSatisfied && $status === $oldStatus) {
                continue;
            }

            $rows[] = [
                'room_id' => $room->id, 'character_id' => $id,
                'status' => $status, 'is_unlocked' => $storySatisfied,
                'created_at' => $now, 'updated_at' => $now,
            ];
            if ($storySatisfied && ! $storyWasSatisfied) {
                $deltas[] = ['id' => $id, 'status' => $status, 'is_unlocked' => true];
            } elseif ($storySatisfied && $status !== $oldStatus) {
                $deltas[] = ['id' => $id, 'status' => $status];
            }
        }

        foreach (array_chunk($rows, 100) as $batch) {
            $room->characters()->newPivotStatement()->upsert($batch, ['room_id', 'character_id'], ['status', 'is_unlocked', 'updated_at']);
        }

        if ($deltas === []) {
            return [];
        }

        $released = $room->unlockedCharacters()
            ->whereIntegerInRaw('characters.id', array_column($deltas, 'id'))->pluck('characters.id')->flip();

        return array_values(array_filter($deltas, fn ($delta) => $released->has($delta['id'])));
    }
}
