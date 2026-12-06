<?php

namespace App\Events;

use App\Support\RoomBroadcastChannels;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;

final class RoomUpdated implements ShouldBroadcastNow
{
    public function __construct(private readonly array $update) {}

    public function broadcastOn(): array
    {
        return RoomBroadcastChannels::forRoom($this->update['room_id']);
    }

    public function broadcastWith(): array
    {
        return $this->update;
    }
}
