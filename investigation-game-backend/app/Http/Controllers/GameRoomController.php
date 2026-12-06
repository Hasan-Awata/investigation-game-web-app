<?php

namespace App\Http\Controllers;

use App\Enums\RoomLeaveReason;
use App\Enums\RoomStatus;
use App\Exceptions\PurchaseRequired;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Services\GameRoomService;
use App\Services\LocationInspectionService;
use App\Services\RoomContent;
use App\Services\RoomUpdates;
use App\Support\RoomBroadcastChannels;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Laravel\Sanctum\PersonalAccessToken;

class GameRoomController extends Controller
{
    public function __construct(
        private readonly GameRoomService $roomService,
        private readonly LocationInspectionService $locationInspections,
    ) {}

    public function resumable(Request $request): JsonResponse
    {
        $validated = $request->validate(['before_id' => ['sometimes', 'required', 'integer', 'min:1']]);
        $userId = $request->user()->id;
        $pageSize = 20;
        $rooms = GameRoom::query()
            ->join('cases', 'cases.id', '=', 'game_rooms.case_id')
            ->where('cases.is_published', false)
            ->where('game_rooms.status', RoomStatus::Active->value)
            ->whereHas('users', fn ($members) => $members->where('user_id', $userId))
            ->when($validated['before_id'] ?? null, fn ($query, $id) => $query->where('game_rooms.id', '<', $id))
            ->orderByDesc('game_rooms.id')
            ->limit($pageSize + 1)
            ->get(['game_rooms.id', 'game_rooms.invite_code', 'game_rooms.created_at', 'cases.title as case_title']);
        $page = $rooms->take($pageSize);

        return response()->json([
            'sessions' => $page->map(fn (GameRoom $room) => [
                'id' => $room->id,
                'case_title' => $room->case_title,
                'created_at' => $room->created_at->toISOString(),
                'invite_code' => $room->invite_code,
            ]),
            'next_before_id' => $rooms->count() > $pageSize ? $page->last()->id : null,
        ])->header('Cache-Control', 'private, no-store');
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'case_id' => ['required', 'integer', Rule::exists('cases', 'id')->where('is_published', true)],
        ]);

        $gameCase = GameCase::where('is_published', true)->findOrFail($validated['case_id']);
        $host = $request->user();

        try {
            $result = $this->roomService->createPublishedRoom($gameCase, $host);
        } catch (PurchaseRequired $exception) {
            return $this->purchaseRequired($exception);
        }

        if ($result->isFailure()) {
            return response()->json(['error' => 'Room Creation Failed', 'message' => $result->errorMessage], 400);
        }

        return response()->json(['message' => 'Room created successfully', 'room' => $result->value], 201);
    }

    public function restart(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'case_id' => 'required|integer|exists:cases,id',
            'invite_code' => 'required|string|max:6',
        ]);
        try {
            $result = $this->roomService->restartRoom(
                GameCase::findOrFail($validated['case_id']),
                $validated['invite_code'],
                $request->user()
            );
        } catch (PurchaseRequired $exception) {
            return $this->purchaseRequired($exception);
        }
        if ($result->isFailure()) {
            return response()->json(['error' => 'Restart Failed', 'message' => $result->errorMessage], 409);
        }

        return response()->json(['message' => 'Investigation restarted successfully', 'room' => $result->value], 200);
    }

    private function purchaseRequired(PurchaseRequired $exception): JsonResponse
    {
        return response()->json([
            'error' => 'PURCHASE_REQUIRED',
            'message' => $exception->getMessage(),
            'case_id' => $exception->caseId,
        ], 403);
    }

    public function join(Request $request): JsonResponse
    {
        $validated = $request->validate(['invite_code' => 'required|string', 'register_page' => 'sometimes|boolean']);
        $player = $request->user();
        $registerPage = $request->boolean('register_page');
        $result = $this->roomService->join($validated['invite_code'], $player, $registerPage);

        if ($result->isFailure()) {
            return response()->json(['error' => 'Join Failed', 'message' => $result->errorMessage], 404);
        }

        $response = response()->json(['message' => 'Successfully joined the room', ...$result->value], 200);

        return $registerPage ? $response->header('Cache-Control', 'private, no-store') : $response;
    }

    public function leave(Request $request, GameRoom $room): JsonResponse
    {
        $validated = $request->validate([
            'reason' => 'sometimes|string|in:explicit,pagehide',
            'departure_generation' => 'exclude_unless:reason,pagehide|sometimes|string|uuid',
        ]);
        $player = $request->user();
        $result = $this->roomService->leaveRoom(
            $room, $player, RoomLeaveReason::from($validated['reason'] ?? 'explicit'), $validated['departure_generation'] ?? null,
        );

        if ($result->isFailure()) {
            return response()->json(['error' => 'Disconnect Failed', 'message' => $result->errorMessage], 400);
        }

        return response()->json(['message' => $result->value['message']], 200);
    }

    public function removeParticipant(Request $request, GameRoom $room, string $membership): JsonResponse
    {
        $membershipId = filter_var($membership, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        if ($membershipId === false) {
            return response()->json(['message' => 'Player membership not found.'], 404);
        }

        $update = $this->roomService->removeParticipant($room, $request->user(), $membershipId);
        if ($update === null) {
            return response()->json(['message' => 'Unable to remove this player from the session.'], 403);
        }

        return response()->json(['message' => 'Player removed from the session.', 'update' => $update]);
    }

    public function inspect(Request $request, GameRoom $room): JsonResponse
    {
        $validated = $request->validate([
            'choice_id' => 'required|integer',
        ]);

        $result = $this->locationInspections->inspect($room, (int) $validated['choice_id'], $request->user());
        if ($result->isFailure()) {
            return response()->json(['error' => 'Inspection Failed', 'message' => $result->errorMessage], 403);
        }

        return response()->json(['message' => 'Location point inspected.', ...$result->value], 200);
    }

    public function show(Request $request, GameRoom $room, RoomContent $content): JsonResponse
    {
        return DB::transaction(function () use ($request, $room, $content) {
            $room = GameRoom::query()->sharedLock()->findOrFail($room->id);
            $room->load('host:id,username,name,XP');
            $user = $request->user();
            $members = RoomUpdates::members($room);
            $membership = collect($members)->firstWhere('user_id', $user->id);
            abort_unless($membership, 403, 'You are not a participant in this room.');

            $projection = $content->project($room);
            $briefing = RoomContent::stamp($projection['briefing']);
            $stamps = RoomUpdates::recordStamps($projection['records']);
            $snapshot = [
                ...$room->only(['id', 'invite_code', 'case_id', 'host_user_id', 'status', 'management_trust', 'final_stats', 'room_revision']),
                'host' => $room->host,
                'users' => $members,
                'membership_id' => $membership['id'],
                ...$projection['state'],
                'briefing_stamp' => $briefing,
                'content_stamps' => (object) $stamps,
            ];
            $token = $user->currentAccessToken();
            if ($token instanceof PersonalAccessToken && $token->exists) {
                $snapshot['realtime_channel'] = RoomBroadcastChannels::name($room->id, $membership['id'], $token->id);
            }
            if (! $request->boolean('state_only')) {
                $snapshot['game_case'] = $projection['briefing'];
            }

            return response()->json(['room' => $snapshot])->header('Cache-Control', 'private, no-store');
        }, 3);
    }

    public function sync(Request $request, GameRoom $room): JsonResponse
    {
        $membership = DB::table('room_users')->join('game_rooms', 'game_rooms.id', '=', 'room_users.room_id')
            ->where('room_users.room_id', $room->id)->where('room_users.user_id', $request->user()->id)
            ->first(['room_users.id as membership_id', 'game_rooms.room_revision']);
        abort_unless($membership, 403, 'You are not a participant in this room.');

        return response()->json([
            'membership_id' => (int) $membership->membership_id,
            'room_revision' => (int) $membership->room_revision,
        ]);
    }

    public function changes(Request $request, GameRoom $room, RoomUpdates $updates, RoomContent $content): JsonResponse
    {
        $after = validator($request->query(), [
            'after' => ['bail', 'required', 'integer', 'max:9007199254740991', 'regex:/^(0|[1-9][0-9]*)$/D'],
        ])->validate()['after'];

        return DB::transaction(function () use ($request, $room, $updates, $content, $after) {
            $room = GameRoom::query()->sharedLock()->findOrFail($room->id);
            $user = $request->user();
            abort_unless(RoomBroadcastChannels::hasActiveToken($user), 401, 'Authentication is required.');
            $membership = $room->users()->where('user_id', $user->id)->sharedLock()->first(['id', 'joined_revision']);
            abort_unless($membership, 403, 'You are not a participant in this room.');

            $page = $updates->replay($room, (int) $after, $membership->joined_revision, $content);

            return $page === null
                ? response()->json(['error' => 'snapshot_required', 'message' => 'A room snapshot is required.'], 409)
                : response()->json($page + ['membership_id' => $membership->id]);
        }, 3);
    }

    public function content(Request $request, GameRoom $room, RoomContent $content): JsonResponse
    {
        $validated = $request->validate([
            'refs' => ['required', 'array', 'list', 'min:1', 'max:50'],
            'refs.*' => ['required', 'string', 'regex:/^[a-z_]{1,24}:[1-9][0-9]{0,17}$/D'],
        ]);

        return DB::transaction(function () use ($request, $room, $content, $validated) {
            $room = GameRoom::query()->sharedLock()->findOrFail($room->id);
            abort_unless($room->isParticipant((int) $request->user()->id), 403, 'You are not a participant in this room.');

            $released = $content->project($room)['records'];
            $records = [];
            foreach (array_unique($validated['refs']) as $reference) {
                abort_unless(isset($released[$reference]), 404);
                $records[] = $released[$reference];
            }

            return response()->json(['records' => $records])->header('Cache-Control', 'private, no-store');
        }, 3);
    }
}
