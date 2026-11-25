<?php

namespace App\Services;

use App\Models\Character;
use App\Models\GameRoom;

final class RoomCharacterOutcomes
{
    /** Apply a choice's changes while the caller holds the room lock. */
    public function apply(GameRoom $room, array $updates): array
    {
        $changes = [];
        foreach ($updates as $update) {
            $id = $update['id'] ?? null;
            if ((! is_int($id) && ! is_string($id)) || ! ctype_digit((string) $id)) {
                continue;
            }
            $fields = array_intersect_key($update, ['status' => true, 'is_unlocked' => true]);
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
        $refresh = false;
        foreach ($characters as $character) {
            $id = $character->id;
            $previous = $pivots->get($id)?->pivot;
            $wasVisible = (bool) ($previous?->is_unlocked ?? false);
            $oldStatus = $previous?->status ?? $character->default_status->value;
            $visible = (bool) ($changes[$id]['is_unlocked'] ?? $wasVisible);
            $status = $changes[$id]['status'] ?? $oldStatus;
            $room->characters()->syncWithoutDetaching([$id => ['status' => $status, 'is_unlocked' => $visible]]);

            if (! $visible) {
                $refresh = $refresh || $wasVisible;
            } elseif (! $wasVisible) {
                $deltas[] = ['id' => $id, 'status' => $status, 'is_unlocked' => true];
            } elseif ($status !== $oldStatus) {
                $deltas[] = ['id' => $id, 'status' => $status];
            }
        }

        return ['deltas' => $deltas, 'refresh' => $refresh];
    }
}
