<?php

namespace App\Services;

use App\Models\Choice;
use App\Models\GameRoom;
use App\Models\Level;
use App\Models\Zone;
use App\Support\EvidenceTemplateCatalog;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

final class RoomContent
{
    public function __construct(private readonly LocationInspectionService $locationInspections) {}

    /** Project the current authored records through the room's existing release rules. */
    public function project(GameRoom $room): array
    {
        $room->load([
            'gameCase.zones.levels',
            'unlockedEvidences' => fn ($query) => $query->where('evidences.case_id', $room->case_id)->orderBy('evidences.id'),
            'unlockedCharacters' => fn ($query) => $query->orderBy('characters.id'),
            'unlockedLevels' => fn ($query) => $query->select('levels.id')
                ->whereHas('zone', fn ($zone) => $zone->where('case_id', $room->case_id)),
            'inspections',
        ]);
        $this->projectPlayerLevels($room);

        $case = $room->gameCase;
        $briefing = Arr::only($case->attributesToArray(), [
            'id', 'title', 'story', 'img_url', 'price_usd_cents', 'XP_on_solve', 'rating_stars',
            'age_rating', 'estimated_playtime', 'difficulty', 'tags', 'author_name',
        ]);
        $records = [];
        $add = function (string $kind, Model $model, array $fields, array $extra = []) use (&$records): void {
            $records["{$kind}:{$model->id}"] = [
                'kind' => $kind, 'id' => $model->id,
                'payload' => [...Arr::only($model->attributesToArray(), $fields), ...$extra],
            ];
        };
        $add('campaign', $case, ['id', 'map_url']);
        $levels = array_fill_keys($room->unlockedLevels->modelKeys(), true);
        $releasedLevels = [];
        $releasedQuestions = [];
        $releasedPoints = [];
        foreach ($case->zones as $zone) {
            $ordered = $zone->levels->sortBy([['order_index', 'asc'], ['id', 'asc']])->values();
            $add('zone', $zone, ['id', 'case_id', 'title', 'description', 'order_index', 'coord_x', 'coord_y'], [
                'lead_slots' => $ordered->pluck('order_index')->all(),
            ]);
            foreach ($ordered as $slot => $level) {
                if (! isset($levels[$level->id])) {
                    continue;
                }
                $releasedLevels[] = ['id' => $level->id, 'zone_id' => $zone->id];
                $fields = ['id', 'zone_id', 'title', 'order_index', 'is_initial'];
                $add('lead', $level, $fields, ['slot' => $slot]);
                $add('level', $level, [...$fields, 'details', 'img_url', 'presentation_type']);
                foreach ($level->questions as $question) {
                    $releasedQuestions[] = ['id' => $question->id, 'level_id' => $level->id];
                    $add('question', $question, ['id', 'level_id', 'text', 'img_url', 'order_index']);
                    foreach ($question->choices as $choice) {
                        $releasedPoints[] = ['id' => $choice->id, 'question_id' => $question->id];
                        $add('point', $choice, ['id', 'question_id', 'text']);
                    }
                }
            }
        }
        foreach ($room->unlockedCharacters as $character) {
            $add('character', $character, ['id', 'case_id', 'zone_id', 'name', 'img_url', 'default_status']);
            $add('dossier', $character, ['id', 'background', 'statement']);
        }
        foreach ($room->unlockedEvidences as $evidence) {
            $paper = in_array($evidence->evidence_type->value, ['document', 'forensic'], true);
            $add('evidence', $evidence, ['id', 'case_id', 'title', 'description', 'is_initial', 'evidence_type', 'img_url', 'audio_url'], [
                'metadata' => Arr::only($evidence->metadata ?? [], [$paper ? 'template' : 'url']) ?: null,
            ]);
        }

        return [
            'briefing' => $briefing,
            'records' => $records,
            'state' => [
                'unlocked_levels' => $releasedLevels,
                'released_zones' => $case->zones->map->only(['id'])->values(),
                'released_questions' => $releasedQuestions,
                'released_points' => $releasedPoints,
                'released_characters' => $room->unlockedCharacters->map(fn ($character) => [
                    'id' => $character->id, 'zone_id' => $character->zone_id, 'current_status' => $character->pivot->status,
                ])->values(),
                'released_evidence_ids' => $room->unlockedEvidences->modelKeys(),
                'available_location_point_ids' => $room->available_location_point_ids,
                'inspections' => $room->inspections->whereIn('choice_id', array_column($releasedPoints, 'id'))
                    ->map->only(['id', 'room_id', 'choice_id', 'is_dead_end'])->values(),
            ],
        ];
    }

    /** Fingerprint only the allowlisted player payload so unrelated unlocks keep cached records. */
    public static function stamp(array $payload): string
    {
        return substr(hash('sha256', json_encode($payload, JSON_THROW_ON_ERROR)), 0, 16);
    }

    public function allowsMedia(GameRoom $room, string $reference, ?int $evidenceId, MediaService $media): bool
    {
        $projection = $this->project($room);
        if ($evidenceId !== null) {
            $record = $projection['records']["evidence:{$evidenceId}"]['payload'] ?? [];
            foreach (EvidenceTemplateCatalog::imagePaths($record['metadata']['template'] ?? null) as $image) {
                if (MediaService::privateReference($image, $room->case_id) === $reference) {
                    return true;
                }
            }

            return false;
        }

        foreach ([$projection['briefing'], ...array_column($projection['records'], 'payload')] as $payload) {
            $urls = [...Arr::only($payload, ['img_url', 'audio_url', 'map_url']), ...$media->extractMetadataImageUrls($payload['metadata'] ?? null)];
            foreach ($urls as $url) {
                if (MediaService::privateReference($url, $room->case_id) === $reference) {
                    return true;
                }
            }
        }

        return false;
    }

    private function projectPlayerLevels(GameRoom $room): void
    {
        $case = $room->gameCase;
        if (! $case) {
            $room->setAttribute('available_location_point_ids', []);

            return;
        }

        $discoveredLevels = array_fill_keys($room->unlockedLevels->modelKeys(), true);
        $eligibleLevels = new Collection($case->zones->flatMap->levels
            ->filter(fn (Level $level) => isset($discoveredLevels[$level->id]))->all());
        $eligibleLevels->load('questions.choices');
        $targetedPoints = $eligibleLevels->isEmpty() ? collect() : Choice::query()
            ->whereHas('question.level.zone', fn ($zone) => $zone->where('case_id', $room->case_id))
            ->whereNotNull('outcomes->unlock_location_points')
            ->get(['outcomes'])
            ->flatMap(fn (Choice $choice) => $choice->outcomes['unlock_location_points'] ?? [])->flip();
        $unlockedPoints = $eligibleLevels->isEmpty() ? collect() : DB::table('room_unlocked_location_points')
            ->where('room_id', $room->id)->pluck('choice_id')->flip();
        $inspectedPoints = $room->inspections->pluck('choice_id')->flip();
        $possessedEvidence = $room->unlockedEvidences->modelKeys();
        $availablePoints = [];

        $case->setRelation('zones', $case->zones->filter(fn (Zone $zone) => $zone->levels
            ->contains(fn (Level $level) => isset($discoveredLevels[$level->id])))->values());

        foreach ($case->zones->flatMap->levels as $level) {
            if (! isset($discoveredLevels[$level->id])) {
                continue;
            }

            $questions = $this->locationInspections->openQuestions($level, $room->inspections);
            foreach ($questions as $question) {
                $choices = $question->choices->filter(function (Choice $choice) use ($targetedPoints, $unlockedPoints, $inspectedPoints, $possessedEvidence) {
                    if (isset($targetedPoints[$choice->id]) && ! isset($unlockedPoints[$choice->id])) {
                        return false;
                    }

                    return isset($inspectedPoints[$choice->id])
                        || ! array_diff($choice->requirements['required_evidence'] ?? [], $possessedEvidence);
                })->values();
                array_push($availablePoints, ...$choices->modelKeys());
                $question->setRelation('choices', $choices);
            }

            $level->setRelation('questions', $questions->values());
        }

        $room->setAttribute('available_location_point_ids', $availablePoints);
    }
}
