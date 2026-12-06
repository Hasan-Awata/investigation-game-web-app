<?php

namespace App\Services;

use App\Events\RoomUpdated;
use App\Models\GameRoom;
use App\Support\Concerns\BroadcastsAfterCommit;
use Illuminate\Contracts\Support\Arrayable;
use Illuminate\Support\Facades\DB;

final class RoomUpdates
{
    use BroadcastsAfterCommit;

    private const RETAINED_REVISIONS = 512;

    private const PAGE_SIZE = 50;

    public static function members(GameRoom $room): array
    {
        return $room->users()->with('user:id,username,name,XP')->orderBy('id')
            ->get(['id', 'room_id', 'user_id', 'role'])->toArray();
    }

    /** Capture only the state and record revisions already authorized by the player projection. */
    public static function release(GameRoom $room): array
    {
        $projection = app(RoomContent::class)->project(clone $room);
        $stamps = self::recordStamps($projection['records']);

        return [
            'state' => array_map(fn ($value) => $value instanceof Arrayable ? $value->toArray() : $value, $projection['state']),
            'stamps' => $stamps,
        ];
    }

    public static function recordStamps(array $records): array
    {
        return array_map(fn (array $record) => RoomContent::stamp($record['payload']), $records);
    }

    public function inspection(GameRoom $room, array $before): array
    {
        $after = self::release($room);
        $patch = array_filter($after['state'], fn ($value, $key) => $value !== $before['state'][$key], ARRAY_FILTER_USE_BOTH);

        return $this->publish($room, $patch, content: [
            'changed' => (object) array_diff_assoc($after['stamps'], $before['stamps']),
            'removed' => array_keys(array_diff_key($before['stamps'], $after['stamps'])),
        ]);
    }

    /** The caller holds the room write lock for the entire player-visible mutation. */
    public function publish(GameRoom $room, array $patch, ?array $notice = null, ?array $content = null): array
    {
        $room->increment('room_revision');
        // The atomic increment uses the persisted value even if the caller's model was stale.
        $room->room_revision = (int) GameRoom::query()->whereKey($room->id)->value('room_revision');
        $room->syncOriginalAttribute('room_revision');
        $update = [
            'room_id' => $room->id,
            'case_id' => $room->case_id,
            'room_revision' => $room->room_revision,
            'patch' => (object) $patch,
        ];
        if ($content !== null) {
            $update['content'] = $content;
        }
        DB::table('room_changes')->insert([
            'room_id' => $room->id,
            'room_revision' => $room->room_revision,
            'payload' => json_encode($update, JSON_THROW_ON_ERROR),
        ]);
        if ($room->room_revision > self::RETAINED_REVISIONS) {
            DB::table('room_changes')->where('room_id', $room->id)
                ->where('room_revision', '<=', $room->room_revision - self::RETAINED_REVISIONS)->delete();
        }
        if ($notice !== null) {
            $update['notice'] = $notice;
        }
        $this->broadcastAfterCommit(new RoomUpdated($update));

        return $update;
    }

    /** Read under the same room lock used to check current membership. */
    public function replay(GameRoom $room, int $after, int $joinedRevision, RoomContent $content): ?array
    {
        $revision = $room->room_revision;
        if ($after < max($joinedRevision, $revision - self::RETAINED_REVISIONS) || $after > $revision) {
            return null;
        }

        $count = min(self::PAGE_SIZE, $revision - $after);
        if ($count === 0) {
            return ['changes' => [], 'room_revision' => $revision, 'next_cursor' => $after];
        }

        $rows = DB::table('room_changes')->where('room_id', $room->id)
            ->whereBetween('room_revision', [$after + 1, $after + $count])
            ->orderBy('room_revision')->limit(self::PAGE_SIZE)->get(['room_revision', 'payload']);
        if ($rows->count() !== $count) {
            return null;
        }

        $changes = [];
        $released = null;
        foreach ($rows as $row) {
            $change = json_decode($row->payload);
            if (($change->room_id ?? null) !== $room->id || ($change->case_id ?? null) !== $room->case_id
                || ($change->room_revision ?? null) !== (int) $row->room_revision || ! is_object($change->patch ?? null)) {
                return null;
            }

            $references = self::references($change);
            if ($references !== []) {
                $released ??= $content->project($room)['records'];
                foreach ($references as $reference) {
                    if (! isset($released[$reference])) {
                        return null;
                    }
                }
                foreach ((array) ($change->content->changed ?? []) as $reference => $stamp) {
                    if ($stamp !== RoomContent::stamp($released[$reference]['payload'])) {
                        return null;
                    }
                }
            }
            $changes[] = $change;
        }

        return ['changes' => $changes, 'room_revision' => $revision, 'next_cursor' => $after + $count];
    }

    private static function references(object $change): array
    {
        $references = [
            ...array_keys((array) ($change->content->changed ?? [])),
            ...($change->content->removed ?? []),
        ];
        $patch = $change->patch;
        foreach ([
            'unlocked_levels' => 'level', 'released_zones' => 'zone', 'released_questions' => 'question',
            'released_points' => 'point', 'released_characters' => 'character',
        ] as $field => $kind) {
            foreach ($patch->{$field} ?? [] as $reference) {
                $references[] = "{$kind}:{$reference->id}";
            }
        }
        foreach ($patch->inspections ?? [] as $inspection) {
            $references[] = "point:{$inspection->choice_id}";
        }
        foreach ($patch->available_location_point_ids ?? [] as $point) {
            $references[] = "point:{$point}";
        }
        foreach ($patch->released_evidence_ids ?? [] as $evidence) {
            $references[] = "evidence:{$evidence}";
        }

        return $references;
    }
}
