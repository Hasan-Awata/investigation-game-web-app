<?php

namespace Tests\Feature\Admin;

use App\Models\GameCase;
use App\Services\Case\CaseExportService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Feature\Admin\Concerns\ImportsCaseBundles;
use Tests\Support\CaseBundleFactory;
use Tests\TestCase;
use ZipArchive;

class CaseBundleRoundTripTest extends TestCase
{
    use ImportsCaseBundles;
    use RefreshDatabase;

    private const FIXTURES = __DIR__.'/../../Fixtures/case-bundles';

    public function test_each_paper_template_can_be_created_edited_exported_and_reimported(): void
    {
        $this->actingAsAdmin();
        $case = GameCase::create(['title' => 'All document templates', 'story' => 'Story', 'XP_on_solve' => 10]);
        $examples = [
            'evidence_log' => [2, ['exhibits' => [['description' => 'Brass key']]]],
            'background_check' => [4, ['subject' => 'Witness']],
            'financial_records' => [2, ['transactions' => [['date' => '2026-11-18']]]],
            'phone_records' => [2, ['calls' => [['date_time' => '2026-11-18 20:10']]]],
            'statement' => [1, ['transcript' => [['speaker' => 'Witness', 'text' => 'Plain text']]]],
            'medical_report' => [1, ['patient' => 'Patient A']],
        ];

        foreach ($examples as $id => [$version, $values]) {
            $payload = [
                'case_id' => $case->id, 'evidence_type' => $id === 'medical_report' ? 'forensic' : 'document', 'title' => $id,
                'is_initial' => true, 'is_vital_for_conviction' => false,
                'metadata' => ['template' => compact('id', 'version', 'values')],
            ];
            $record = $this->postJson('/api/admin/evidences', $payload)->assertCreated()->json('evidence');
            $payload['metadata'] = $record['metadata'];
            $reference = match ($id) {
                'background_check' => 'reference',
                'medical_report' => 'file_reference',
                default => 'case_number',
            };
            $payload['metadata']['template']['values'][$reference] = 'Release 17';
            if ($id === 'background_check') {
                $this->assertSame('signature_03', $record['metadata']['template']['values']['signature_asset']);
                $this->assertSame('default', $record['metadata']['template']['values']['fingerprint_asset']);
            }
            if ($id === 'phone_records') {
                $this->assertArrayNotHasKey('signature_asset', $record['metadata']['template']['values']);
            }
            $this->putJson("/api/admin/evidences/{$record['id']}", $payload)->assertOk()
                ->assertJsonPath("evidence.metadata.template.values.{$reference}", 'Release 17');
        }

        $archive = app(CaseExportService::class)->export($case);
        try {
            $case->update(['title' => 'Source case']);
            $copy = GameCase::findOrFail($this->importBundle($archive)->assertCreated()->json('case_id'));
            $this->assertSame('forensic', $copy->evidences()->where('title', 'medical_report')->firstOrFail()->evidence_type->value);
            $this->assertSame(
                $case->evidences()->orderBy('id')->pluck('metadata')->all(),
                $copy->evidences()->orderBy('id')->pluck('metadata')->all(),
            );
        } finally {
            unlink($archive);
        }
    }

    public function test_expired_admin_grant_cannot_import_or_export_character_bundles(): void
    {
        $this->actingAsAdmin();
        $bundle = CaseBundleFactory::build(CaseBundleFactory::characterManifest());
        try {
            $caseId = $this->importBundle($bundle)->assertCreated()->json('case_id');
            $this->travel(16)->minutes();

            $this->getJson("/api/admin/cases/{$caseId}/export")->assertStatus(428)
                ->assertJsonPath('error', 'ADMIN_GRANT_REQUIRED');
            $this->importBundle($bundle)->assertStatus(428)->assertJsonPath('error', 'ADMIN_GRANT_REQUIRED');
            $this->assertDatabaseCount('cases', 1);
        } finally {
            unlink($bundle);
        }
    }

    public function test_navigation_preserves_absent_null_zero_forward_and_backward_indexes(): void
    {
        $this->actingAsAdmin();
        $manifest = CaseBundleFactory::characterManifest();
        $manifest['zones'][0]['levels'][0]['nodes'] = [
            ['text' => 'First', 'choices' => [
                ['text' => 'Absent', 'outcomes' => []],
                ['text' => 'Terminal', 'outcomes' => ['next_question_index' => null]],
                ['text' => 'Self', 'outcomes' => ['next_question_index' => 0]],
                ['text' => 'Forward', 'outcomes' => ['next_question_index' => 1, 'character_updates' => [['ref_id' => 'witness', 'status' => 'fled']]]],
            ]],
            ['text' => 'Second', 'choices' => [['text' => 'Back', 'outcomes' => ['next_question_index' => 0]]]],
        ];
        $bundle = CaseBundleFactory::build($manifest);
        try {
            for ($attempt = 0; $attempt < 2; $attempt++) {
                $response = $this->importBundle($bundle)->assertCreated();
                $case = GameCase::findOrFail($response->json('case_id'));
                $this->assertNull($case->price_usd_cents);
                $questions = $case->levels()->firstOrFail()->questions()->with('choices')->orderBy('order_index')->get();
                $choices = $questions[0]->choices->keyBy('text');
                $this->assertArrayNotHasKey('next_question_id', $choices['Absent']->outcomes ?? []);
                $this->assertArrayHasKey('next_question_id', $choices['Terminal']->outcomes);
                $this->assertNull($choices['Terminal']->outcomes['next_question_id']);
                $this->assertSame($questions[0]->id, $choices['Self']->outcomes['next_question_id']);
                $this->assertSame($questions[1]->id, $choices['Forward']->outcomes['next_question_id']);
                $this->assertSame($questions[0]->id, $questions[1]->choices[0]->outcomes['next_question_id']);
                $this->assertArrayNotHasKey('is_unlocked', $choices['Forward']->outcomes['character_updates'][0]);
                $this->assertSame('fled', $choices['Forward']->outcomes['character_updates'][0]['status']);
                if ($attempt === 0) {
                    $case->update(['price_usd_cents' => 350]);
                    $export = $this->get("/api/admin/cases/{$case->id}/export")->assertOk();
                    unlink($bundle);
                    $bundle = $export->baseResponse->getFile()->getPathname();
                    $this->deleteJson("/api/admin/cases/{$case->id}")->assertOk();
                }
            }
        } finally {
            unlink($bundle);
        }
    }

    public function test_full_bundle_import_export_reimport_round_trips(): void
    {
        $this->actingAsAdmin();

        $first = $this->importBundle(self::FIXTURES.'/full.zip');
        $first->assertStatus(201);

        $case = GameCase::findOrFail($first->json('case_id'));
        $original = $this->graphSnapshot($case);

        // Sanity-check the graph actually landed before we round-trip it.
        $this->assertSame(2, $case->evidences()->count());
        $this->assertSame(2, $case->characters()->count());
        $this->assertSame(2, $case->zones()->count());
        $this->assertSame(2, $case->levels()->count());
        $location = $case->levels()->where('levels.title', 'Records Office')->with('questions.choices')->firstOrFail();
        $areas = $location->questions->sortBy('order_index')->values();
        $open = $areas[0]->choices->sole();
        $hidden = $areas[1]->choices->sole();
        $this->assertSame($areas[1]->id, $open->outcomes['next_question_id']);
        $this->assertSame([$hidden->id], $open->outcomes['unlock_location_points']);
        $this->assertSame([$case->evidences()->where('title', 'Broken Vial')->sole()->id], $open->requirements['required_evidence']);

        $export = $this->get("/api/admin/cases/{$case->id}/export");
        $export->assertOk();
        $export->assertDownload();

        $exportPath = $export->baseResponse->getFile()->getPathname();
        try {
            $this->assertBundleOmitsMinimumXp($exportPath);
            $exportedCharacters = $this->exportedCharacters($exportPath);
            $this->assertSame(['Night Clerk', 'Vault Guard'], array_column($exportedCharacters, 'name'));
            $this->assertSame(['Precinct', 'Evidence Annex'], array_column($exportedCharacters, 'zone'));
            $this->assertSame("I signed in at ten.\n\nThe freight lift was already running.", $exportedCharacters[0]['statement']);

            // Free the title so the add-only import accepts the round-tripped bundle.
            $this->deleteJson("/api/admin/cases/{$case->id}")->assertOk();
            $second = $this->importBundle($exportPath)->assertCreated();
            $reimported = GameCase::findOrFail($second->json('case_id'));

            $this->assertNotSame($case->id, $reimported->id);
            $this->assertSame($original, $this->graphSnapshot($reimported));
            $this->assertSame([], array_intersect($case->zones->modelKeys(), $reimported->zones->modelKeys()));
            $this->assertSame([], array_intersect($case->characters->modelKeys(), $reimported->characters->modelKeys()));

            $secondExport = $this->get("/api/admin/cases/{$reimported->id}/export")->assertOk();
            $secondPath = $secondExport->baseResponse->getFile()->getPathname();
            try {
                $this->assertSame($exportedCharacters, $this->exportedCharacters($secondPath));
            } finally {
                unlink($secondPath);
            }
        } finally {
            unlink($exportPath);
        }
    }

    private function exportedCharacters(string $path): array
    {
        $archive = new ZipArchive;
        $this->assertTrue($archive->open($path));
        try {
            $manifest = json_decode((string) $archive->getFromName('case.json'), true, flags: JSON_THROW_ON_ERROR);
            $this->assertSame(1, $manifest['format_version']);
            $this->assertArrayNotHasKey('investigation_requests', $manifest);
            foreach ($manifest['zones'] as $zone) {
                foreach ($zone['levels'] as $level) {
                    $this->assertArrayNotHasKey('required_request_ref', $level);
                }
            }
            $zones = array_column($manifest['zones'], 'title', 'ref_id');

            return array_map(function (array $character) use ($archive, $zones): array {
                $this->assertArrayNotHasKey('is_initial', $character);
                $portrait = $archive->getFromName($character['img']);
                $this->assertIsString($portrait);

                return [
                    'name' => $character['name'],
                    'zone_ref' => $character['zone_ref'],
                    'zone' => $zones[$character['zone_ref']],
                    'statement' => $character['statement'],
                    'portrait' => hash('sha256', $portrait),
                ];
            }, $manifest['characters']);
        } finally {
            $archive->close();
        }
    }

    private function assertBundleOmitsMinimumXp(string $path, int $version = 1): void
    {
        $archive = new ZipArchive;
        $this->assertTrue($archive->open($path));
        try {
            $manifest = json_decode((string) $archive->getFromName('case.json'), true, flags: JSON_THROW_ON_ERROR);
            $this->assertArrayNotHasKey('min_player_XP', $manifest['case']);
            $this->assertSame($version, $manifest['format_version']);
        } finally {
            $archive->close();
        }
    }

    public function test_minimal_bundle_imports_without_media(): void
    {
        $this->actingAsAdmin();

        $response = $this->importBundle(self::FIXTURES.'/minimal.zip');
        $response->assertStatus(201);

        $case = GameCase::findOrFail($response->json('case_id'));

        $this->assertSame('Minimal Case', $case->title);
        $this->assertSame(0, $case->evidences()->count());
        $this->assertSame(1, $case->zones()->count());
        $this->assertNull($case->getRawOriginal('img_url'));
    }

    public function test_case_map_imports_and_round_trips_as_bundle_media(): void
    {
        $this->actingAsAdmin();
        $manifest = CaseBundleFactory::minimalManifest();
        $manifest['case']['map'] = 'media/map.png';
        $image = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=');
        $bundle = CaseBundleFactory::build($manifest, ['media/map.png' => $image]);

        $response = $this->importBundle($bundle);
        $response->assertStatus(201);
        $case = GameCase::findOrFail($response->json('case_id'));
        $this->assertStringContainsString('/api/case-media/', $case->map_url);
        $this->assertStringStartsWith('/api/case-media/'.$case->id.'/', $case->getRawOriginal('map_url'));

        $export = $this->get("/api/admin/cases/{$case->id}/export");
        $export->assertOk();
        $zipPath = tempnam(sys_get_temp_dir(), 'map_round_trip_').'.zip';
        copy($export->baseResponse->getFile()->getPathname(), $zipPath);
        $zip = new ZipArchive;
        $this->assertTrue($zip->open($zipPath) === true);
        $manifest = json_decode((string) $zip->getFromName('case.json'), true);
        $this->assertSame('media/map.png', $manifest['case']['map']);
        $this->assertSame($image, $zip->getFromName($manifest['case']['map']));
        $zip->close();

        $case->delete();
        $reimport = $this->importBundle($zipPath);
        $reimport->assertStatus(201);
        $this->assertNotNull(GameCase::findOrFail($reimport->json('case_id'))->getRawOriginal('map_url'));
    }

    public function test_factory_built_bundle_imports(): void
    {
        $this->actingAsAdmin();

        $path = CaseBundleFactory::build(CaseBundleFactory::minimalManifest());

        $this->importBundle($path)->assertStatus(201);

        $this->assertDatabaseHas('cases', ['title' => 'Factory Case']);
    }

    /**
     * Flatten the graph into an id-free, label-based structure so two imports of
     * the same bundle compare equal even though database ids differ.
     */
    private function graphSnapshot(GameCase $case): array
    {
        $case->load([
            'zones.levels.questions.choices',
            'evidences',
            'characters',
        ]);

        $evidenceRef = fn ($id) => $id ? $case->evidences->firstWhere('id', $id)?->title : null;
        $characterRef = fn ($id) => $id ? $case->characters->firstWhere('id', $id)?->name : null;
        $levels = $case->zones->flatMap->levels;
        $levelRef = fn ($id) => $id ? $levels->firstWhere('id', $id)?->title : null;
        $choices = $levels->flatMap->questions->flatMap->choices;
        $choiceRef = fn ($id) => $id ? $choices->firstWhere('id', $id)?->text : null;
        $normalizeMediaPath = fn (?string $path) => $path === null
            ? null
            : preg_replace('#/api/case-media/[^/]+/#', '/api/case-media/{case}/', $path);
        $normalizeMetadata = function (?array $metadata) use ($normalizeMediaPath): ?array {
            if (isset($metadata['template']['values']['portrait'])) {
                $metadata['template']['values']['portrait'] = $normalizeMediaPath($metadata['template']['values']['portrait']);
            }

            return $metadata;
        };

        return [
            'case' => [
                'title' => $case->title,
                'story' => $case->story,
                'map_url' => $case->map_url,
                'cover' => $normalizeMediaPath($case->getRawOriginal('img_url')),
                'XP_on_solve' => (int) $case->XP_on_solve,
                'rating_stars' => (float) $case->rating_stars,
                'age_rating' => $case->age_rating,
                'estimated_playtime' => $case->estimated_playtime,
                'difficulty' => $case->difficulty,
                'tags' => $case->tags,
                'author_name' => $case->author_name,
                'is_published' => (bool) $case->is_published,
            ],
            'evidences' => $case->evidences->sortBy('title')->map(fn ($e) => [
                'title' => $e->title,
                'type' => $e->evidence_type->value,
                'img' => $normalizeMediaPath($e->getRawOriginal('img_url')),
                'audio' => $normalizeMediaPath($e->getRawOriginal('audio_url')),
                'is_initial' => (bool) $e->is_initial,
                'vital' => (bool) $e->is_vital_for_conviction,
                'metadata' => $normalizeMetadata($e->metadata),
            ])->values()->all(),
            'characters' => $case->characters->sortBy('name')->map(fn ($c) => [
                'name' => $c->name,
                'img' => $normalizeMediaPath($c->getRawOriginal('img_url')),
                'zone' => $case->zones->firstWhere('id', $c->zone_id)?->title,
                'background' => $c->background,
                'statement' => $c->statement,
                'is_guilty' => (bool) $c->is_guilty,
                'charge' => $c->charge?->value,
                'status' => $c->default_status?->value,
            ])->values()->all(),
            'zones' => $case->zones->sortBy('order_index')->map(function ($zone) use ($evidenceRef, $characterRef, $levelRef, $normalizeMediaPath) {
                return [
                    'title' => $zone->title,
                    'order' => (int) $zone->order_index,
                    'coord_x' => $zone->coord_x !== null ? (float) $zone->coord_x : null,
                    'coord_y' => $zone->coord_y !== null ? (float) $zone->coord_y : null,
                    'levels' => $zone->levels->sortBy('order_index')->map(function ($level) use ($evidenceRef, $characterRef, $levelRef, $normalizeMediaPath) {
                        $questions = $level->questions->values();
                        $indexByQuestionId = array_flip($questions->pluck('id')->all());

                        return [
                            'title' => $level->title,
                            'details' => $level->details,
                            'order' => (int) $level->order_index,
                            'is_initial' => (bool) $level->is_initial,
                            'presentation_type' => $level->presentation_type->value,
                            'img' => $normalizeMediaPath($level->getRawOriginal('img_url')),
                            'nodes' => $questions->map(function ($question) use ($indexByQuestionId, $evidenceRef, $characterRef, $levelRef, $normalizeMediaPath) {
                                return [
                                    'order_index' => (int) $question->order_index,
                                    'text' => $question->text,
                                    'img' => $normalizeMediaPath($question->getRawOriginal('img_url')),
                                    'audio' => $normalizeMediaPath($question->getRawOriginal('audio_url')),
                                    'choices' => $question->choices->map(function ($choice) use ($indexByQuestionId, $evidenceRef, $characterRef, $levelRef) {
                                        $outcomes = $choice->outcomes ?? [];
                                        $requirements = $choice->requirements ?? [];

                                        return [
                                            'text' => $choice->text,
                                            'outcomes' => [
                                                'feedback' => $outcomes['feedback'] ?? null,
                                                'next_question_index' => isset($outcomes['next_question_id'])
                                                    ? ($indexByQuestionId[$outcomes['next_question_id']] ?? null)
                                                    : null,
                                                'unlock_evidence' => array_map($evidenceRef, $outcomes['unlock_evidence'] ?? []),
                                                'unlock_levels' => array_map($levelRef, $outcomes['unlock_levels'] ?? []),
                                                'character_updates' => array_map(fn ($u) => [
                                                    'name' => $characterRef($u['id']),
                                                    'is_unlocked' => $u['is_unlocked'] ?? null,
                                                    'status' => $u['status'] ?? null,
                                                ], $outcomes['character_updates'] ?? []),
                                            ],
                                            'requirements' => [
                                                'required_evidence' => array_map($evidenceRef, $requirements['required_evidence'] ?? []),
                                            ],
                                        ];
                                    })->values()->all(),
                                ];
                            })->values()->all(),
                        ];
                    })->values()->all(),
                ];
            })->values()->all(),
        ];
    }
}
