<?php

namespace App\Services;

use App\Support\RoomBroadcastChannels;
use Illuminate\Broadcasting\Broadcasters\PusherBroadcaster;
use Illuminate\Support\Facades\Broadcast;

final class RoomSocketRenewal
{
    public function __invoke(): void
    {
        $broadcaster = Broadcast::connection();
        if (! $broadcaster instanceof PusherBroadcaster) {
            return;
        }

        $occupied = $broadcaster->getPusher()->get('/channels', ['filter_by_prefix' => 'private-room.']);
        foreach (array_chunk(array_keys((array) $occupied->channels), 200) as $channels) {
            foreach (RoomBroadcastChannels::renewals($channels) as $renewal) {
                $broadcaster->broadcast($renewal['channels'], 'RoomAccessRenewed', [
                    'room_id' => $renewal['room_id'],
                    'room_revision' => $renewal['room_revision'],
                ]);
            }
        }
    }
}
