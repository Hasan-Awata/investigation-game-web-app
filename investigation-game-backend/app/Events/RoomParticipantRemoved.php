<?php

namespace App\Events;

use App\Support\RoomBroadcastChannels;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;

class RoomParticipantRemoved implements ShouldBroadcastNow
{
    public function __construct(
        public readonly int $roomId,
        public readonly int $membershipId,
        public readonly int $userId,
    ) {}

    public function broadcastOn(): array
    {
        return [
            ...RoomBroadcastChannels::forRoom($this->roomId),
            ...RoomBroadcastChannels::forDepartedMember($this->roomId, $this->membershipId, $this->userId),
        ];
    }

    public function broadcastWith(): array
    {
        return ['room_id' => $this->roomId];
    }
}
