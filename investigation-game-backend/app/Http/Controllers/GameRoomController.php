<?php

namespace App\Http\Controllers;

use App\Enums\LevelPresentationType;
use App\Enums\RoomLeaveReason;
use App\Enums\RoomStatus;
use App\Exceptions\PurchaseRequired;
use App\Models\Character;
use App\Models\Choice;
use App\Models\EncounterGroup;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\Level;
use App\Models\Question;
use App\Models\Zone;
use App\Services\EncounterGroupService;
use App\Services\GameRoomService;
use App\Services\InvestigationRequestService;
use App\Services\LocationInspectionService;
use App\Support\Concerns\BroadcastsAfterCommit;
use App\Support\RoomBroadcastChannels;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Laravel\Sanctum\PersonalAccessToken;

class GameRoomController extends Controller
{
    use BroadcastsAfterCommit;

    public function __construct(
        private readonly GameRoomService $roomService,
        private readonly EncounterGroupService $encounterGroups,
        private readonly LocationInspectionService $locationInspections,
        private readonly InvestigationRequestService $investigationRequests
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
        $result = $registerPage
            ? $this->roomService->registerRoomPage($validated['invite_code'], $player)
            : $this->roomService->joinRoom($validated['invite_code'], $player);

        if ($result->isFailure()) {
            return response()->json(['error' => 'Join Failed', 'message' => $result->errorMessage], 404);
        }

        $acknowledgement = $registerPage ? $result->value : ['room' => $result->value];

        $response = response()->json(['message' => 'Successfully joined the room', ...$acknowledgement], 200);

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

        if (!$this->roomService->removeParticipant($room, $request->user(), $membershipId)) {
            return response()->json(['message' => 'Unable to remove this player from the session.'], 403);
        }

        return response()->json(['message' => 'Player removed from the session.']);
    }

    public function startLevel(Request $request, GameRoom $room, Level $level): JsonResponse
    {
        $result = $this->encounterGroups->start($room, $level, $request->user());
        if ($result->isFailure()) {
            return response()->json(['error' => 'Start Failed', 'message' => $result->errorMessage], 422);
        }

        return response()->json(['message' => 'Encounter group started.', 'group' => $result->value], 201);
    }

    public function joinEncounterGroup(Request $request, GameRoom $room, EncounterGroup $group): JsonResponse
    {
        $result = $this->encounterGroups->join($room, $group, $request->user());
        if ($result->isFailure()) {
            return response()->json(['error' => 'Join Failed', 'message' => $result->errorMessage], 422);
        }

        return response()->json(['message' => 'Joined encounter group.', 'group' => $result->value], 200);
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

    public function show(Request $request, GameRoom $room): JsonResponse
    {
        $room->load([
            'host:id,username,name,XP',
            'gameCase.zones.levels',
            'users:id,room_id,user_id,role',
            'users.user:id,username,name,XP',
            'unlockedEvidences' => fn ($query) => $query->where('evidences.case_id', $room->case_id),
            'unlockedCharacters' => fn ($query) => $query->select([
                'characters.id', 'characters.case_id', 'characters.zone_id', 'characters.name',
                'characters.img_url', 'characters.background', 'characters.statement', 'characters.default_status',
            ])->orderBy('characters.id'),
            'unlockedLevels' => fn ($query) => $query->select('levels.id')
                ->whereHas('zone', fn ($zone) => $zone->where('case_id', $room->case_id)),
            'completedLevels' => fn ($query) => $query->select('levels.id')
                ->whereHas('zone', fn ($zone) => $zone->where('case_id', $room->case_id)),
            'completedRequests' => fn ($query) => $query->select('investigation_requests.id')
                ->where('investigation_requests.case_id', $room->case_id),
            'encounterGroups' => fn ($query) => $query->whereHas('level.zone', fn ($zone) => $zone->where('case_id', $room->case_id)),
            'encounterGroups.members' => fn ($query) => $query->whereNull('left_at')->with('user:id,username,name,XP'),
            'encounterGroups.level',
            'questionResolutions',
            'votes',
            'inspections',
            'filedRequests',
        ]);

        $user = $request->user();
        $membership = $room->users->firstWhere('user_id', $user->id);
        if (!$membership) {
            return response()->json(['message' => 'You are not a participant in this room.'], 403);
        }

        $votersByGroup = DB::table('encounter_question_voters as voters')
            ->join('encounter_groups as groups', 'groups.id', '=', 'voters.encounter_group_id')
            ->where('groups.room_id', $room->id)
            ->whereColumn('voters.question_id', 'groups.current_question_id')
            ->whereNull('voters.left_at')
            ->orderBy('voters.id')
            ->get(['voters.encounter_group_id', 'voters.user_id'])
            ->groupBy('encounter_group_id');
        $votesByGroup = $room->votes->groupBy('encounter_group_id');

        $room->encounterGroups->each(function (EncounterGroup $group) use ($votersByGroup, $votesByGroup): void {
            $voterIds = $votersByGroup->get($group->id, collect())->pluck('user_id');
            $group->setRelation('votes', $votesByGroup->get($group->id, new Collection()));
            $currentVotes = $group->votes->where('question_id', $group->current_question_id)->whereIn('user_id', $voterIds);
            $tally = [];
            foreach ($currentVotes as $vote) {
                $weight = (int) $vote->user_id === (int) $group->creator_user_id ? 2 : 1;
                $tally[$vote->choice_id] = ($tally[$vote->choice_id] ?? 0) + $weight;
            }
            $group->setAttribute('required_voter_ids', $voterIds->values());
            $group->setAttribute('tally', $tally);
        });

        $token = $user->currentAccessToken();
        if ($token instanceof PersonalAccessToken && $token->exists) {
            $room->setAttribute('realtime_channel', RoomBroadcastChannels::name($room->id, $membership->id, $token->id));
        }

        $this->projectPlayerLevels($room, (int) $user->id);

        $room->setAttribute('procedural_requests', $this->investigationRequests->availableRequests($room));

        // Pre-compile evidences strictly from the room's seeded runtime pivot state.
        $room->setAttribute('accumulated_evidences', $room->unlockedEvidences->values()->map(
            fn ($evidence) => $evidence->makeHidden(['is_vital_for_conviction'])
        ));

        $room->setAttribute(
            'accumulated_characters',
            $room->unlockedCharacters->map(fn (Character $character) => [
                'id' => $character->id,
                'case_id' => $character->case_id,
                'zone_id' => $character->zone_id,
                'name' => $character->name,
                'img_url' => $character->img_url,
                'background' => $character->background,
                'statement' => $character->statement,
                'default_status' => $character->default_status->value,
                'status' => $character->pivot->status,
                'current_status' => $character->pivot->status,
                'is_unlocked' => true,
            ])->values()
        );

        // The raw pivot relations carry the same (unsanitized) rows; drop them
        // so the payload cannot leak the answer key through a second path.
        $room->unsetRelation('unlockedEvidences');
        $room->unsetRelation('unlockedCharacters');

        return response()->json(['room' => $room], 200);
    }

    private function projectPlayerLevels(GameRoom $room, int $viewerId): void
    {
        $case = $room->gameCase;
        if (!$case) {
            $room->setAttribute('available_location_point_ids', []);

            return;
        }

        $discoveredLevels = array_fill_keys($room->unlockedLevels->modelKeys(), true);
        $completedRequests = array_fill_keys($room->completedRequests->modelKeys(), true);
        $reachedQuestions = array_fill_keys($room->questionResolutions->pluck('question_id')
            ->merge($room->encounterGroups->where('status', 'active')->pluck('current_question_id'))
            ->filter()->all(), true);
        $eligibleLevels = new Collection($case->zones->flatMap->levels->filter(fn (Level $level) => isset($discoveredLevels[$level->id])
            && (! $level->required_request_id || isset($completedRequests[$level->required_request_id]))
        )->all());
        $locationIds = $eligibleLevels->filter(fn (Level $level) => $level->presentation_type === LevelPresentationType::Location)->modelKeys();
        $eligibleLevels->load(['questions' => function ($questions) use ($locationIds, $reachedQuestions): void {
            $questions->where(fn ($released) => $released
                ->whereIntegerInRaw('level_id', $locationIds)
                ->orWhereIntegerInRaw('questions.id', array_keys($reachedQuestions)))
                ->with('choices');
        }]);

        $targetedPoints = $locationIds === [] ? collect() : Choice::query()
            ->whereHas('question.level.zone', fn ($zone) => $zone->where('case_id', $room->case_id))
            ->whereNotNull('outcomes->unlock_location_points')
            ->get(['outcomes'])
            ->flatMap(fn (Choice $choice) => $choice->outcomes['unlock_location_points'] ?? [])->flip();
        $unlockedPoints = $locationIds === [] ? collect() : DB::table('room_unlocked_location_points')
            ->where('room_id', $room->id)->pluck('choice_id')->flip();
        $inspectedPoints = $room->inspections->pluck('choice_id')->flip();
        $possessedEvidence = $room->unlockedEvidences->modelKeys();
        $priorChoices = $room->votes->where('user_id', $viewerId)->pluck('choice_id')->all();
        $availablePoints = [];

        $case->setRelation('zones', $case->zones->filter(fn (Zone $zone) => $zone->levels
            ->contains(fn (Level $level) => isset($discoveredLevels[$level->id])))->values());

        foreach ($case->zones->flatMap->levels as $level) {
            if (!isset($discoveredLevels[$level->id])) {
                $level->setAttribute('is_initial', false);
                $level->setAttribute('title', '');
                $level->setAttribute('details', '');
                $level->makeHidden(['img_url', 'presentation_type', 'required_request_id']);
                $level->setRelation('questions', new Collection());

                continue;
            }
            if ($level->required_request_id && !isset($completedRequests[$level->required_request_id])) {
                $level->setRelation('questions', new Collection());

                continue;
            }

            if ($level->presentation_type === LevelPresentationType::Location) {
                $questions = $this->locationInspections->openQuestions($level, $room->inspections);
                foreach ($questions as $question) {
                    $choices = $question->choices->filter(function (Choice $choice) use ($targetedPoints, $unlockedPoints, $inspectedPoints, $possessedEvidence, $priorChoices) {
                        if (isset($targetedPoints[$choice->id]) && !isset($unlockedPoints[$choice->id])) {
                            return false;
                        }

                        return isset($inspectedPoints[$choice->id])
                            || (!array_diff($choice->requirements['required_evidence'] ?? [], $possessedEvidence)
                                && !array_diff($choice->requirements['required_choices'] ?? [], $priorChoices));
                    })->values();
                    array_push($availablePoints, ...$choices->modelKeys());
                    $question->setRelation('choices', $choices);
                }
            } else {
                $questions = $level->questions->filter(fn (Question $question) => isset($reachedQuestions[$question->id]));
            }

            $this->sanitizePlayerChoices($questions);
            $level->setRelation('questions', $questions->values());
        }

        $room->setAttribute('available_location_point_ids', $availablePoints);
    }

    private function sanitizePlayerChoices(Collection $questions): void
    {
        $releasedIds = array_fill_keys($questions->modelKeys(), true);
        $questions->flatMap->choices->each(function (Choice $choice) use ($releasedIds): void {
            $nextQuestionId = $choice->outcomes['next_question_id'] ?? null;
            $releasedNextId = (is_int($nextQuestionId) || is_string($nextQuestionId)) && isset($releasedIds[$nextQuestionId])
                ? (int) $nextQuestionId
                : null;
            $choice->setAttribute('next_question_id', $releasedNextId);
            $choice->makeHidden(['outcomes']);
        });
    }
}
