<?php

namespace App\Events;

use App\Models\GameRoom;
use App\Models\RoomFiledRequest;
use Illuminate\Broadcasting\InteractsWithSockets;
use App\Support\RoomBroadcastChannels;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class RequestFiled implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(public GameRoom $room, public RoomFiledRequest $request, public int $requestId) {}

    public function broadcastOn(): array
    {
        return RoomBroadcastChannels::forRoom($this->room->id);
    }

    public function broadcastWith(): array
    {
        return ['request_id' => $this->requestId, 'filed_request' => $this->request->toArray()];
    }
}
