<?php

namespace App\Support;

use App\Models\User;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

class RoomBroadcastChannels
{
    public static function name(int $roomId, int $membershipId, int $tokenId): string
    {
        return "room.$roomId.member.$membershipId.token.$tokenId";
    }

    /** @return list<PrivateChannel> */
    public static function forRoom(int $roomId): array
    {
        return self::activeTokens()
            ->join('room_users', 'room_users.user_id', '=', 'personal_access_tokens.tokenable_id')
            ->where('room_users.room_id', $roomId)
            ->get(['room_users.id as membership_id', 'personal_access_tokens.id as token_id'])
            ->map(fn ($row) => new PrivateChannel(self::name($roomId, $row->membership_id, $row->token_id)))
            ->all();
    }

    /** @return list<PrivateChannel> */
    public static function forDepartedMember(int $roomId, int $membershipId, int $userId): array
    {
        return self::activeTokens()->where('tokenable_id', $userId)->pluck('id')
            ->map(fn ($tokenId) => new PrivateChannel(self::name($roomId, $membershipId, $tokenId)))
            ->all();
    }

    private static function activeTokens(): Builder
    {
        $now = now();
        $expiration = (int) config('sanctum.expiration');
        $tokens = DB::table('personal_access_tokens')
            ->where('personal_access_tokens.tokenable_type', (new User)->getMorphClass())
            ->where(fn (Builder $query) => $query->whereNull('personal_access_tokens.expires_at')
                ->orWhere('personal_access_tokens.expires_at', '>', $now));

        if ($expiration > 0) {
            $tokens->where('personal_access_tokens.created_at', '>', $now->copy()->subMinutes($expiration));
        }

        return $tokens;
    }
}
