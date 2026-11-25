<?php

namespace App\Events;

use App\Models\GameRoom;
use Illuminate\Broadcasting\InteractsWithSockets;
use App\Support\RoomBroadcastChannels;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class LevelTransitioned implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(
        public readonly GameRoom $room,
        public readonly ?string $message = null,
        public readonly ?array $stats = null
    ) {}

    public function broadcastOn(): array
    {
        return RoomBroadcastChannels::forRoom($this->room->id);
    }

    public function broadcastWith(): array
    {
        // 1 query to gather the newly updated completed levels state
        $caseId = $this->room->case_id;
        $completedLevels = $this->room->completedLevels()
            ->whereHas('zone', fn ($zone) => $zone->where('case_id', $caseId))->get();

        return [
            'room_id' => $this->room->id,
            'status' => $this->room->status->value,
            'message' => $this->message,
            'stats' => $this->stats,
            // The precise state patch to synchronize TanStack's cache
            'room_patch' => [
                'active_encounter_groups' => $this->room->encounterGroups()->where('status', 'active')
                    ->whereHas('level.zone', fn ($zone) => $zone->where('case_id', $caseId))->with('members')->get(),
                'status' => $this->room->status->value,
                'completed_levels' => $completedLevels->toArray(),
            ]
        ];
    }
}
