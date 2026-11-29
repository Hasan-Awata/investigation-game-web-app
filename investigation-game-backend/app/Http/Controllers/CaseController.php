<?php

namespace App\Http\Controllers;

use App\Enums\RoomStatus;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Services\Payments\CaseQuoteService;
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

        $available = CaseQuoteService::availableReceiver(config('payments.active_receiver_version')) !== null;
        $cases->each(fn ($case) => $this->project($case, $available));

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

        return response()->json(['case' => $this->project($this->publishedCases($request)->findOrFail($caseId), CaseQuoteService::availableReceiver(config('payments.active_receiver_version')) !== null)])
            ->header('Cache-Control', 'private, no-store');
    }

    private function project(GameCase $case, bool $available): GameCase
    {
        $case->owned = (bool) $case->owned;
        $case->purchase_action = match (true) {
            $case->owned => 'play',
            $case->order_id !== null => 'view_payment',
            $case->price_usd_cents <= 0 => 'play',
            $available => 'buy',
            default => 'unavailable',
        };

        return $case->makeHidden('created_at');
    }

    private function publishedCases(Request $request): Builder
    {
        $userId = $request->user()->id;

        return GameCase::query()
            ->select([
                'id', 'title', 'story', 'min_player_XP', 'XP_on_solve', 'img_url',
                'rating_stars', 'age_rating', 'estimated_playtime', 'difficulty', 'tags', 'author_name', 'price_usd_cents', 'created_at',
            ])
            ->selectSub(DB::table('case_ownerships')->selectRaw('1')->whereColumn('case_id', 'cases.id')->where('buyer_id', $userId)->limit(1), 'owned')
            ->selectSub(DB::table('purchase_orders')->select('id')->whereColumn('case_id', 'cases.id')->where('buyer_id', $userId)
                ->orderByRaw("exists (select 1 from transfer_claims where order_id = purchase_orders.id and state in ('under_review','needs_correction')) desc")
                ->orderByDesc('issued_at')->orderByDesc('id')->limit(1), 'order_id')
            ->where('is_published', true)
            ->selectSub(DB::table('case_user')->select('status')->whereColumn('case_id', 'cases.id')
                ->where('user_id', $userId)->limit(1), 'user_status')
            ->selectSub(GameRoom::query()->select('invite_code')->whereColumn('case_id', 'cases.id')
                ->where('status', RoomStatus::Active->value)
                ->whereHas('users', fn ($members) => $members->where('user_id', $userId))
                ->latest('updated_at')->orderByDesc('id')->limit(1), 'active_room_invite_code');
    }
}
