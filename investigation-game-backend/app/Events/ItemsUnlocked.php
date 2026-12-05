<?php

namespace App\Events;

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
    ) {}

    public function broadcastOn(): array
    {
        return RoomBroadcastChannels::forRoom($this->room->id);
    }

    public function broadcastWith(): array
    {
        $updates = $this->characterUpdates ?? [];
        $visible = $updates === [] ? [] : $this->room->unlockedCharacters()
            ->whereIntegerInRaw('characters.id', array_column($updates, 'id'))
            ->pluck('characters.id')->flip()->all();
        $releasedUpdates = [];
        foreach ($updates as $update) {
            if (isset($visible[$update['id']])) {
                $releasedUpdates[] = array_intersect_key($update, ['id' => true, 'status' => true, 'is_unlocked' => true]);
            }
        }

        $evidenceIds = $this->unlockedEvidences?->modelKeys() ?? [];
        $releasedEvidence = array_values(array_intersect($evidenceIds, $this->room->getPossessedEvidenceIds()));

        return [
            'released_evidence_ids' => $releasedEvidence,
            'unlocked_levels' => $this->unlockedLevels?->map(fn ($level) => ['id' => $level->id])->values()->all() ?? [],
            'character_updates' => $releasedUpdates,
            'unlocked_location_point_ids' => $this->unlockedLocationPointIds ?? [],
        ];
    }
}
