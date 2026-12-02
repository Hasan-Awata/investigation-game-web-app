<?php

namespace App\Services;

use App\Models\Character;
use App\Models\Choice;
use App\Models\GameCase;
use App\Models\GameRoom;

final class RoomCharacterOutcomes
{
    /** @return array<int, true> */
    public static function revealTargetIds(GameCase $case): array
    {
        $targets = [];
        $choices = Choice::query()->whereNotNull('outcomes')
            ->whereHas('question.level.zone', fn ($zone) => $zone->where('case_id', $case->id));
        foreach ($choices->select(['id', 'outcomes'])->lazyById(500) as $choice) {
            foreach ($choice->outcomes['character_updates'] ?? [] as $update) {
                if (in_array($update['is_unlocked'] ?? null, [true, 1, '1'], true)) {
                    $targets[(int) $update['id']] = true;
                }
            }
        }

        return $targets;
    }

    /** Apply a choice's changes while the caller holds the room lock. */
    public function apply(GameRoom $room, array $updates): array
    {
        $changes = [];
        foreach ($updates as $update) {
            $id = $update['id'] ?? null;
            if ((! is_int($id) && ! is_string($id)) || ! ctype_digit((string) $id)) {
                continue;
            }
            $fields = array_intersect_key($update, ['status' => true]);
            if (in_array($update['is_unlocked'] ?? null, [true, 1, '1'], true)) {
                $fields['is_unlocked'] = true;
            }
            if ($fields !== []) {
                $id = (int) $id;
                $changes[$id] = array_replace($changes[$id] ?? [], $fields);
            }
        }
        if ($changes === []) {
            return ['deltas' => [], 'refresh' => false];
        }

        $characters = Character::query()->where('case_id', $room->case_id)->whereKey(array_keys($changes))
            ->get(['id', 'default_status']);
        $pivots = $room->characters()->whereIn('characters.id', $characters->modelKeys())
            ->get(['characters.id'])->keyBy('id');
        $deltas = [];
        foreach ($characters as $character) {
            $id = $character->id;
            $previous = $pivots->get($id)?->pivot;
            $wasVisible = (bool) ($previous?->is_unlocked ?? false);
            $oldStatus = $previous?->status ?? $character->default_status->value;
            $visible = (bool) ($changes[$id]['is_unlocked'] ?? $wasVisible);
            $status = $changes[$id]['status'] ?? $oldStatus;
            $room->characters()->syncWithoutDetaching([$id => ['status' => $status, 'is_unlocked' => $visible]]);

            if ($visible && ! $wasVisible) {
                $deltas[] = ['id' => $id, 'status' => $status, 'is_unlocked' => true];
            } elseif ($visible && $status !== $oldStatus) {
                $deltas[] = ['id' => $id, 'status' => $status];
            }
        }

        if ($deltas !== []) {
            $released = $room->unlockedCharacters()
                ->whereIn('characters.id', array_column($deltas, 'id'))->pluck('characters.id')->flip();
            $deltas = array_values(array_filter($deltas, fn ($delta) => $released->has($delta['id'])));
        }

        return ['deltas' => $deltas, 'refresh' => false];
    }
}
