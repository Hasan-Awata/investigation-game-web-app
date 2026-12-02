<?php

namespace App\Services;

use App\Enums\RoomStatus;
use App\Models\Character;
use App\Models\GameCase;
use App\Models\GameRoom;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Validation\ValidationException;

final class CharacterAuthoring
{
    public function validateCreation(GameCase $case, bool $isGuilty): void
    {
        if ($isGuilty && $case->rooms()->where('status', RoomStatus::Active->value)->exists()) {
            throw ValidationException::withMessages(['is_guilty' => 'Adding a required culprit would disrupt an active investigation.']);
        }
    }

    public function validateUpdate(Character $character, int $zoneId, bool $isGuilty): void
    {
        $moving = (int) $character->zone_id !== $zoneId;
        if (! $moving && $character->is_guilty === $isGuilty) {
            return;
        }

        $rooms = $this->activeRooms($character);
        if ($rooms->clone()->orderBy('id')->lockForUpdate()->get(['id'])->isEmpty()) {
            return;
        }

        if ($character->is_guilty !== $isGuilty) {
            throw ValidationException::withMessages(['is_guilty' => 'This change would alter the verdict for an active investigation.']);
        }

        $rooms->whereDoesntHave('unlockedLevels', fn ($query) => $query->where('levels.zone_id', $zoneId));
        if (! $isGuilty) {
            $rooms->whereHas('unlockedCharacters', fn ($query) => $query->where('characters.id', $character->id));
        }
        if ($rooms->exists()) {
            throw ValidationException::withMessages(['zone_id' => 'This change would place a discovered or required character in an undiscovered zone in an active investigation.']);
        }
    }

    public function validateDeletion(Character $character): void
    {
        if ($character->is_guilty && $this->activeRooms($character)->exists()) {
            throw ValidationException::withMessages(['character' => 'This character is required by an active investigation.']);
        }
    }

    /** @return Builder<GameRoom> */
    private function activeRooms(Character $character): Builder
    {
        return GameRoom::query()->where('case_id', $character->case_id)
            ->where('status', RoomStatus::Active->value);
    }
}
