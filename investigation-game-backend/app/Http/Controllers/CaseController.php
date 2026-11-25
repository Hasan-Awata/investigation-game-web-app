<?php

namespace App\Http\Controllers;

use App\Enums\RoomStatus;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Support\CatalogPage;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class CaseController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        [$cases, $next] = CatalogPage::read($request, $this->publishedCases($request), 'player-cases', ['created_at' => 'desc', 'id' => 'desc']);

        $cases->makeHidden('created_at');

        return response()->json([
            'cases' => $cases,
            'user' => $request->user()->only(['id', 'username', 'name', 'email', 'XP', 'is_admin']),
            'next_cursor' => $next,
        ])->header('Cache-Control', 'private, no-store');
    }

    public function show(Request $request, string $case): JsonResponse
    {
        $caseId = filter_var($case, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        abort_if($caseId === false, 404);

        return response()->json(['case' => $this->publishedCases($request)->findOrFail($caseId)->makeHidden('created_at')])
            ->header('Cache-Control', 'private, no-store');
    }

    private function publishedCases(Request $request): Builder
    {
        $userId = $request->user()->id;

        return GameCase::query()
            ->select([
                'id', 'title', 'story', 'min_player_XP', 'XP_on_solve', 'img_url',
                'rating_stars', 'age_rating', 'estimated_playtime', 'difficulty', 'tags', 'author_name', 'created_at',
            ])
            ->where('is_published', true)
            ->selectSub(DB::table('case_user')->select('status')->whereColumn('case_id', 'cases.id')
                ->where('user_id', $userId)->limit(1), 'user_status')
            ->selectSub(GameRoom::query()->select('invite_code')->whereColumn('case_id', 'cases.id')
                ->where('status', RoomStatus::Active->value)
                ->whereHas('users', fn ($members) => $members->where('user_id', $userId))
                ->latest('updated_at')->orderByDesc('id')->limit(1), 'active_room_invite_code');
    }
}
