<?php

namespace App\Events;

use App\Models\Evidence;
use App\Models\GameRoom;
use App\Support\RoomBroadcastChannels;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class ItemsUnlocked implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(
        public readonly GameRoom $room,
        public readonly ?Collection $unlockedEvidences = null,
        public readonly ?Collection $unlockedLevels = null,
        public readonly ?array $characterUpdates = null,
        public readonly ?array $unlockedLocationPointIds = null,
        public readonly bool $refreshCharacters = false,
    ) {}

    public function broadcastOn(): array
    {
        return RoomBroadcastChannels::forRoom($this->room->id);
    }

    public function broadcastWith(): array
    {
        $updates = $this->characterUpdates ?? [];
        $visible = $updates === [] ? [] : $this->room->unlockedCharacters()
            ->where('characters.case_id', $this->room->case_id)
            ->whereIn('characters.id', array_column($updates, 'id'))
            ->pluck('characters.id')->flip()->all();
        $releasedUpdates = array_values(array_filter($updates, fn ($update) => isset($visible[$update['id']])));
        $refresh = $this->refreshCharacters || count($releasedUpdates) !== count($updates);

        // Evidences are stripped of the conviction flag so the realtime
        // payload stays identical to the sanitized REST room payload.
        return [
            'unlocked_evidences' => $this->unlockedEvidences
                ? $this->unlockedEvidences
                    ->map(fn (Evidence $evidence) => $evidence->makeHidden(['is_vital_for_conviction']))
                    ->values()
                    ->toArray()
                : [],
            'unlocked_levels' => $this->unlockedLevels ? $this->unlockedLevels->toArray() : [],
            'character_updates' => $releasedUpdates,
            'unlocked_location_point_ids' => $this->unlockedLocationPointIds ?? [],
            ...($refresh ? ['refresh_characters' => true] : []),
        ];
    }
}
