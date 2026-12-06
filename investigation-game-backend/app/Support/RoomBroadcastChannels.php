<?php

namespace App\Support;

use App\Models\User;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\PersonalAccessToken;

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

    public static function hasActiveToken(User $user): bool
    {
        $token = $user->currentAccessToken();

        return $token instanceof PersonalAccessToken && self::activeTokens()
            ->where('id', $token->getKey())->where('tokenable_id', $user->id)
            ->sharedLock()->first(['id']) !== null;
    }

    /**
     * @param  list<string>  $occupied
     * @return list<array{room_id: int, room_revision: int, channels: list<string>}>
     */
    public static function renewals(array $occupied): array
    {
        $membershipIds = [];
        $tokenIds = [];
        foreach ($occupied as $channel) {
            if (preg_match('/^private-room\.([1-9][0-9]*)\.member\.([1-9][0-9]*)\.token\.([1-9][0-9]*)$/D', $channel, $match)) {
                $membershipIds[] = $match[2];
                $tokenIds[] = $match[3];
            }
        }
        if ($membershipIds === []) {
            return [];
        }

        $occupied = array_fill_keys($occupied, true);
        $eligible = self::activeTokens()
            ->join('room_users', 'room_users.user_id', '=', 'personal_access_tokens.tokenable_id')
            ->join('game_rooms', 'game_rooms.id', '=', 'room_users.room_id')
            ->whereIn('room_users.id', array_unique($membershipIds))
            ->whereIn('personal_access_tokens.id', array_unique($tokenIds))
            ->get(['game_rooms.id as room_id', 'game_rooms.room_revision', 'room_users.id as membership_id', 'personal_access_tokens.id as token_id']);

        $renewals = [];
        foreach ($eligible as $row) {
            $channel = 'private-'.self::name($row->room_id, $row->membership_id, $row->token_id);
            if (! isset($occupied[$channel])) {
                continue;
            }
            $renewals[$row->room_id] ??= [
                'room_id' => (int) $row->room_id, 'room_revision' => (int) $row->room_revision, 'channels' => [],
            ];
            $renewals[$row->room_id]['channels'][] = $channel;
        }

        return array_values($renewals);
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
