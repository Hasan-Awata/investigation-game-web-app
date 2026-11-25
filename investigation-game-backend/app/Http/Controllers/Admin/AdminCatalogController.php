<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\Choice;
use App\Models\GameCase;
use App\Models\InvestigationRequest;
use App\Models\Level;
use App\Models\Question;
use App\Models\Zone;
use App\Support\CatalogPage;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class AdminCatalogController extends Controller
{
    public function zones(Request $request, GameCase $case): JsonResponse
    {
        return $this->page($request, Zone::query()->where('case_id', $case->id), 'zones', "case:{$case->id}", true);
    }

    public function caseLevels(Request $request, GameCase $case): JsonResponse
    {
        $query = Level::query()->whereHas('zone', fn ($zone) => $zone->where('case_id', $case->id));

        return $this->page($request, $query, 'levels', "case:{$case->id}", true);
    }

    public function zoneLevels(Request $request, Zone $zone): JsonResponse
    {
        return $this->page($request, $zone->levels()->getQuery(), 'levels', "zone:{$zone->id}", true);
    }

    public function evidences(Request $request, GameCase $case): JsonResponse
    {
        return $this->page($request, $case->evidences()->getQuery(), 'evidences', "case:{$case->id}");
    }

    public function characters(Request $request, GameCase $case): JsonResponse
    {
        return $this->page($request, $case->characters()->getQuery(), 'characters', "case:{$case->id}");
    }

    public function investigationRequests(Request $request, GameCase $case): JsonResponse
    {
        $query = $case->investigationRequests()->getQuery()->with(['requiredEvidences:evidences.id', 'requiredCharacters:characters.id']);

        return $this->page($request, $query, 'investigation_requests', "case:{$case->id}", project: fn (InvestigationRequest $row) => [
            'id' => $row->id,
            'case_id' => $row->case_id,
            'request_type' => $row->request_type,
            'unlocks_evidence_id' => $row->unlocks_evidence_id,
            'unlocks_level_id' => $row->unlocks_level_id,
            'required_evidence_ids' => $row->requiredEvidences->modelKeys(),
            'required_character_ids' => $row->requiredCharacters->modelKeys(),
        ]);
    }

    public function locationChoices(Request $request, GameCase $case): JsonResponse
    {
        $query = Choice::query()->select(['id', 'text'])->whereHas('question.level', fn ($level) => $level
            ->where('presentation_type', 'location')->whereHas('zone', fn ($zone) => $zone->where('case_id', $case->id)));

        return $this->page($request, $query, 'choices', "case:{$case->id}");
    }

    public function questions(Request $request, Level $level): JsonResponse
    {
        return $this->page($request, Question::query()->where('level_id', $level->id), 'questions', "level:{$level->id}", true);
    }

    public function choices(Request $request, Level $level): JsonResponse
    {
        $query = Choice::query()->whereHas('question', fn ($question) => $question->where('level_id', $level->id));

        return $this->page($request, $query, 'choices', "level:{$level->id}");
    }

    private function page(Request $request, Builder $query, string $key, string $parent, bool $authoredOrder = false, ?callable $project = null): JsonResponse
    {
        $order = $authoredOrder ? ['order_index' => 'asc', 'id' => 'asc'] : ['id' => 'asc'];
        [$rows, $next] = CatalogPage::read($request, $query, "admin:{$key}:{$parent}", $order);

        return response()->json([
            $key => $project === null ? $rows->makeHidden(['created_at', 'updated_at']) : $rows->map($project),
            'next_cursor' => $next,
        ])->header('Cache-Control', 'private, no-store');
    }
}
