<?php

use Illuminate\Support\Facades\Broadcast;
use App\Models\RoomUser;
use App\Models\User;
use Laravel\Sanctum\PersonalAccessToken;

Broadcast::channel('room.{roomId}.member.{membershipId}.token.{tokenId}', function (User $user, string $roomId, string $membershipId, string $tokenId): bool {
    $token = $user->currentAccessToken();
    if (!$token instanceof PersonalAccessToken || (string) $token->getKey() !== $tokenId
        || !ctype_digit($roomId) || !ctype_digit($membershipId)) {
        return false;
    }

    return RoomUser::whereKey($membershipId)
        ->where('room_id', $roomId)
        ->where('user_id', $user->id)
        ->exists();
});
