<?php

namespace Tests\Feature\Admin;

use App\Models\GameCase;
use App\Support\Case\CaseManifestValidator;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Admin\Concerns\ImportsCaseBundles;
use Tests\Support\CaseBundleFactory;
use Tests\TestCase;
use ZipArchive;

class CaseImportValidationTest extends TestCase
{
    use ImportsCaseBundles;
    use RefreshDatabase;

    private const FIXTURES = __DIR__.'/../../Fixtures/case-bundles';

    #[DataProvider('locationLinks')]
    public function test_location_navigation_remains_revisitable(array $nodes): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        $manifest['zones'][0]['levels'][0]['nodes'] = $nodes;
        $path = CaseBundleFactory::build($manifest);

        try {
            $this->importBundle($path)->assertCreated();
        } finally {
            unlink($path);
        }
    }

    #[DataProvider('retiredManifestFields')]
    public function test_legacy_interrogation_manifest_is_rejected_before_persistence(string $field, mixed $value, string $errorField): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        data_set($manifest, $field, $value);
        GameCase::creating(fn () => $this->fail('Legacy manifests must not reach persistence.'));
        $path = CaseBundleFactory::build($manifest);

        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors($errorField);
            $this->assertDatabaseCount('cases', 0);
            $this->assertDatabaseCount('choices', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
        } finally {
            unlink($path);
        }
    }

    public static function retiredManifestFields(): iterable
    {
        $level = 'zones.0.levels.0';
        $choice = "{$level}.nodes.0.choices.0";

        yield 'interrogation level' => ["{$level}.presentation_type", 'interrogation', "{$level}.presentation_type"];
        yield 'vote prerequisite' => ["{$choice}.requirements.required_choice_refs", ['ch_one'], "{$choice}.requirements"];
        yield 'empty vote prerequisites' => ["{$choice}.requirements.required_choice_refs", [], "{$choice}.requirements"];
        yield 'choice penalty' => ["{$choice}.outcomes.trust_loss", 5, "{$choice}.outcomes"];
        yield 'zero choice penalty' => ["{$choice}.outcomes.trust_loss", 0, "{$choice}.outcomes"];
        yield 'null choice penalty' => ["{$choice}.outcomes.trust_loss", null, "{$choice}.outcomes"];
    }

    public static function locationLinks(): array
    {
        return [
            'self' => [[['text' => 'Desk', 'choices' => [['text' => 'Again', 'outcomes' => ['next_question_index' => 0]]]]]],
            'return branch' => [[
                ['text' => 'Ledger', 'choices' => [['text' => 'Call', 'outcomes' => ['next_question_index' => 1]]]],
                ['text' => 'Call', 'choices' => [['text' => 'Ledger', 'outcomes' => ['next_question_index' => 0]]]],
            ]],
        ];
    }

    protected function setUp(): void
    {
        parent::setUp();

        $this->actingAsAdmin();
        Storage::fake('local');
    }

    #[DataProvider('legacyCharacterVersions')]
    public function test_character_bearing_legacy_bundle_stops_before_persistence(int $version): void
    {
        $manifest = CaseBundleFactory::minimalManifest([
            'format_version' => $version,
            'characters' => [['name' => 'Witness', 'is_initial' => true]],
        ]);
        $path = CaseBundleFactory::build($manifest);

        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors('format_version');
            $this->assertDatabaseCount('cases', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
        } finally {
            unlink($path);
        }
    }

    public static function legacyCharacterVersions(): array
    {
        return [[2], [3]];
    }

    #[DataProvider('malformedFields')]
    public function test_malformed_fields_are_rejected_before_persistence(string $field, mixed $value, ?string $errorField = null): void
    {
        $manifest = CaseBundleFactory::characterManifest([
            'evidences' => [['title' => 'Photo', 'evidence_type' => 'image']],
            'investigation_requests' => [['request_type' => 'dna_test']],
        ]);
        data_set($manifest, $field, $value);
        GameCase::creating(fn () => $this->fail('Malformed manifests must not reach persistence.'));
        $path = CaseBundleFactory::build($manifest);

        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors($errorField ?? $field);
            $this->assertDatabaseCount('cases', 0);
            $this->assertDirectoryDoesNotExist(public_path('assets/cases'));
            $this->assertSame([], Storage::disk('local')->allFiles());
        } finally {
            unlink($path);
        }
    }

    public static function malformedFields(): iterable
    {
        $choice = 'zones.0.levels.0.nodes.0.choices.0';
        foreach (['evidences.0.ref_id', 'characters.0.ref_id', 'investigation_requests.0.ref_id',
            'zones.0.levels.0.ref_id', "{$choice}.ref_id"] as $field) {
            foreach ([['bad'], 42, true] as $value) {
                yield $field.' '.json_encode($value) => [$field, $value];
            }
        }
        foreach (['evidences', 'characters', 'investigation_requests', 'zones', 'zones.0.levels',
            'zones.0.levels.0.nodes', 'zones.0.levels.0.nodes.0.choices',
            'investigation_requests.0.required_evidence_refs', 'investigation_requests.0.required_character_refs',
            "{$choice}.outcomes.unlock_evidence_refs", "{$choice}.outcomes.unlock_levels_refs",
            "{$choice}.outcomes.unlock_location_point_refs", "{$choice}.outcomes.character_updates",
            "{$choice}.requirements.required_evidence_refs"] as $field) {
            yield $field => [$field, 'invalid collection'];
        }
        foreach (['case', 'evidences.0', 'characters.0', 'investigation_requests.0', 'zones.0',
            'zones.0.levels.0', 'zones.0.levels.0.nodes.0', $choice,
            "{$choice}.outcomes", "{$choice}.requirements", "{$choice}.outcomes.character_updates.0"] as $field) {
            yield $field => [$field, 'invalid object'];
        }
        foreach (['evidences.0.description', 'characters.0.background', 'zones.0.description',
            'characters.0.is_guilty', 'evidences.0.evidence_type',
            "{$choice}.text", "{$choice}.outcomes.feedback",
            "{$choice}.outcomes.character_updates.0.ref_id", "{$choice}.outcomes.character_updates.0.is_unlocked",
            "{$choice}.outcomes.character_updates.0.status", 'investigation_requests.0.required_evidence_refs.0',
            "{$choice}.requirements.required_evidence_refs.0"] as $field) {
            yield $field => [$field, ['invalid value']];
        }
        yield 'missing update reference' => ["{$choice}.outcomes.character_updates.0.ref_id", null];
        yield 'invalid update status' => ["{$choice}.outcomes.character_updates.0.status", 'bogus'];
        foreach ([false, 0, '0', null, ''] as $value) {
            yield 'invalid reveal '.json_encode($value) => ["{$choice}.outcomes.character_updates.0.is_unlocked", $value];
        }
        yield 'missing zone ref id' => ['zones.0.ref_id', null];
        yield 'missing character zone ref' => ['characters.0.zone_ref', null];
        yield 'unresolved character zone ref' => ['characters.0.zone_ref', 'zone_missing'];
        yield 'missing statement' => ['characters.0.statement', null];
        yield 'blank statement' => ['characters.0.statement', " \t\n"];
        yield 'Unicode whitespace statement' => ['characters.0.statement', "\u{00A0}\u{2003}"];
        yield 'nontext statement' => ['characters.0.statement', ['invalid value']];
        yield 'unknown case field' => ['case.unrecognized', true, 'case'];
        yield 'unknown outcome field' => ["{$choice}.outcomes.unrecognized", true, "{$choice}.outcomes"];
        yield 'node keys must be indexes' => ['zones.0.levels.0.nodes', ['node' => ['text' => 'Hello']]];
        foreach ([-1, 1, 1.5, true, false, 1.0, '0', 'missing', [0]] as $value) {
            yield 'next index '.json_encode($value, JSON_PRESERVE_ZERO_FRACTION) => ["{$choice}.outcomes.next_question_index", $value];
        }
    }

    #[DataProvider('invalidManifestRoots')]
    public function test_invalid_manifest_roots_return_422(string $json, string $field): void
    {
        $path = CaseBundleFactory::build([]);
        $zip = new ZipArchive;
        $zip->open($path);
        $zip->addFromString('case.json', $json);
        $zip->close();
        GameCase::creating(fn () => $this->fail('Invalid JSON must not reach persistence.'));
        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors($field);
            $this->assertDatabaseCount('cases', 0);
        } finally {
            unlink($path);
        }
    }

    public static function invalidManifestRoots(): array
    {
        return [
            ['{broken', 'file'], ['null', 'file'], ['42', 'file'], ['"text"', 'file'],
            ['[]', 'case'], ['{"format_version":2}', 'case'],
        ];
    }

    public function test_unsupported_bundle_version_is_rejected_before_persistence(): void
    {
        $path = CaseBundleFactory::build(CaseBundleFactory::minimalManifest(['format_version' => 1]));
        GameCase::creating(fn () => $this->fail('Unsupported bundles must not reach persistence.'));

        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors('format_version');
            $this->assertDatabaseCount('cases', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
        } finally {
            unlink($path);
        }
    }

    public function test_legacy_node_audio_is_explicitly_rejected(): void
    {
        GameCase::creating(fn () => $this->fail('Unsupported audio must not reach persistence.'));
        $response = $this->importBundle(self::FIXTURES.'/legacy-node-audio.zip')->assertUnprocessable()
            ->assertJsonValidationErrors('zones.0.levels.1.nodes.0.audio');
        $this->assertStringContainsString('Node audio is not supported', $response->getContent());
        $this->assertDatabaseCount('cases', 0);
    }

    public function test_navigation_cannot_target_a_node_in_another_level(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        $manifest['zones'][0]['levels'][1] = $manifest['zones'][0]['levels'][0];
        $manifest['zones'][0]['levels'][1]['ref_id'] = 'second';
        $manifest['zones'][0]['levels'][1]['nodes'] = [['text' => 'First'], ['text' => 'Second']];
        $manifest['zones'][0]['levels'][0]['nodes'][0]['choices'][0]['outcomes'] = ['next_question_index' => 1];
        $path = CaseBundleFactory::build($manifest);
        try {
            $this->importBundle($path)->assertUnprocessable()
                ->assertJsonValidationErrors('zones.0.levels.0.nodes.0.choices.0.outcomes.next_question_index');
            $this->assertDatabaseCount('cases', 0);
        } finally {
            unlink($path);
        }
    }

    #[DataProvider('invalidPaperMetadata')]
    public function test_invalid_paper_metadata_returns_422_before_persistence(int $format, array $metadata, string $field): void
    {
        $manifest = $format === 4 ? CaseBundleFactory::characterManifest() : CaseBundleFactory::minimalManifest();
        $manifest['format_version'] = $format;
        $manifest['evidences'] = [['title' => 'Document', 'evidence_type' => 'document', 'metadata' => $metadata]];
        GameCase::creating(fn () => $this->fail('Malformed metadata must not reach persistence.'));
        $path = CaseBundleFactory::build($manifest);
        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors('evidences.0.metadata.'.$field);
            $this->assertDatabaseCount('cases', 0);
        } finally {
            unlink($path);
        }
    }

    public static function invalidPaperMetadata(): array
    {
        $valid = ['id' => 'background_check', 'version' => 3, 'values' => ['subject' => 'Case subject']];

        return [
            'missing template' => [3, [], 'template'],
            'both payloads' => [3, ['template' => $valid, 'doc' => ['blocks' => []]], 'template'],
            'template in format 2' => [2, ['template' => $valid], 'template'],
            'unknown version' => [3, ['template' => [...$valid, 'version' => 999]], 'template.version'],
            'missing subject' => [3, ['template' => [...$valid, 'values' => []]], 'template.values.subject'],
            'v4 missing template' => [4, [], 'template'],
            'v4 both payloads' => [4, ['template' => $valid, 'doc' => ['blocks' => []]], 'template'],
            'v4 unknown version' => [4, ['template' => [...$valid, 'version' => 999]], 'template.version'],
        ];
    }

    public function test_missing_title_returns_422(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        unset($manifest['case']['title']);

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('case.title');
    }

    public function test_missing_story_returns_422(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        unset($manifest['case']['story']);

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('case.story');
    }

    public function test_missing_xp_on_solve_returns_422(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        unset($manifest['case']['XP_on_solve']);

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('case.XP_on_solve');
    }

    public function test_invalid_presentation_type_returns_422(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        $manifest['zones'][0]['levels'][0]['presentation_type'] = 'bogus';

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('zones.0.levels.0.presentation_type');
    }

    public function test_standard_presentation_type_returns_422(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        $manifest['zones'][0]['levels'][0]['presentation_type'] = 'standard';

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('zones.0.levels.0.presentation_type');
    }

    public function test_zone_map_url_is_rejected(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        $manifest['zones'][0]['map_url'] = '/assets/maps/zone.png';

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('zones.0.map_url');
    }

    public function test_missing_media_path_is_rejected(): void
    {
        $manifest = CaseBundleFactory::minimalManifest([
            'evidences' => [
                [
                    'ref_id' => 'ev_missing',
                    'title' => 'Ghost Evidence',
                    'evidence_type' => 'image',
                    'img' => 'media/evidences/does_not_exist.png',
                ],
            ],
        ]);

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('evidences.0.img');
    }

    public function test_non_media_asset_reference_is_rejected(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        $manifest['case']['cover'] = 'cover.png';

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('case.cover');
    }

    public function test_legacy_case_map_url_is_rejected(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        $manifest['case']['map_url'] = '/Maps/old-map.png';

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('case.map_url');
    }

    public function test_missing_case_map_media_is_rejected(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        $manifest['case']['map'] = 'media/map.png';

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('case.map');
    }

    public function test_duplicate_title_returns_422(): void
    {
        $this->importBundle(self::FIXTURES.'/minimal.zip')->assertStatus(201);

        $this->importBundle(self::FIXTURES.'/minimal.zip')
            ->assertStatus(422)
            ->assertJsonValidationErrors('case.title');
    }

    public function test_duplicate_evidence_ref_id_returns_422_with_both_paths(): void
    {
        $manifest = CaseBundleFactory::minimalManifest([
            'evidences' => [
                ['ref_id' => 'ev_knife', 'title' => 'Knife', 'evidence_type' => 'image'],
                ['ref_id' => 'ev_knife', 'title' => 'Second Knife', 'evidence_type' => 'image'],
            ],
        ]);

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('evidences.1.ref_id');
    }

    public function test_duplicate_level_ref_id_returns_422_with_exact_path(): void
    {
        $manifest = CaseBundleFactory::minimalManifest([
            'zones' => [
                [
                    'title' => 'Zone',
                    'order_index' => 1,
                    'levels' => [
                        ['ref_id' => 'lvl_same', 'title' => 'First', 'details' => '...', 'order_index' => 1, 'presentation_type' => 'location'],
                        ['ref_id' => 'lvl_same', 'title' => 'Second', 'details' => '...', 'order_index' => 2, 'presentation_type' => 'location'],
                    ],
                ],
            ],
        ]);

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('zones.0.levels.1.ref_id');
    }

    public function test_duplicate_character_ref_id_is_reported_at_the_second_declaration(): void
    {
        $manifest = CaseBundleFactory::characterManifest([
            'characters' => [
                ['ref_id' => 'ch_dana', 'name' => 'Dana'],
                ['ref_id' => 'ch_dana', 'zone_ref' => 'zone_one', 'name' => 'Dana Double', 'statement' => 'I saw Dana.'],
            ],
        ]);

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('characters.1.ref_id');

        $this->assertDatabaseMissing('cases', ['title' => 'Factory Case']);
    }

    public function test_duplicate_zone_ref_is_reported_at_the_second_declaration(): void
    {
        $manifest = CaseBundleFactory::characterManifest();
        $manifest['zones'][] = ['ref_id' => 'zone_one', 'title' => 'Second zone', 'order_index' => 2];
        $bundle = CaseBundleFactory::build($manifest);

        try {
            $this->importBundle($bundle)->assertUnprocessable()->assertJsonValidationErrors('zones.1.ref_id');
            $this->assertDatabaseCount('cases', 0);
        } finally {
            unlink($bundle);
        }
    }

    public function test_unresolved_choice_outcome_reference_returns_422(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();

        $manifest['zones'][0]['levels'][0]['nodes'][0]['choices'][0]['outcomes'] = [
            'unlock_evidence_refs' => ['ev_typo_id'],
        ];

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('zones.0.levels.0.nodes.0.choices.0.outcomes.unlock_evidence_refs.0');

        $this->assertDatabaseMissing('cases', ['title' => 'Factory Case']);
    }

    public function test_unresolved_request_unlock_reference_returns_422(): void
    {
        $manifest = CaseBundleFactory::minimalManifest([
            'investigation_requests' => [
                ['ref_id' => 'req_lab', 'request_type' => 'dna_test', 'unlocks_evidence_ref' => 'ev_ghost'],
            ],
        ]);

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('investigation_requests.0.unlocks_evidence_ref');
    }

    public function test_unresolved_level_gate_returns_422(): void
    {
        $manifest = CaseBundleFactory::minimalManifest();

        $manifest['zones'][0]['levels'][0]['required_request_ref'] = 'req_missing';

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors('zones.0.levels.0.required_request_ref');
    }

    public function test_choice_cannot_reference_existing_evidence_from_another_case(): void
    {
        $otherCase = GameCase::create(['title' => 'Other case', 'story' => 'Story', 'XP_on_solve' => 10]);
        $foreign = $otherCase->evidences()->create(['title' => 'Foreign evidence', 'evidence_type' => 'image']);
        $manifest = CaseBundleFactory::minimalManifest();
        $manifest['zones'][0]['levels'][0]['nodes'][0]['choices'][0]['requirements'] = [
            'required_evidence_refs' => ['ev_'.$foreign->id],
        ];
        GameCase::creating(fn () => $this->fail('Cross-case references must be rejected before persistence.'));
        $path = CaseBundleFactory::build($manifest);

        try {
            $this->importBundle($path)->assertUnprocessable()
                ->assertJsonValidationErrors('zones.0.levels.0.nodes.0.choices.0.requirements.required_evidence_refs.0');
            $this->assertDatabaseCount('cases', 1);
            $this->assertDatabaseCount('evidences', 1);
            $this->assertDatabaseCount('levels', 0);
            $this->assertDatabaseCount('choices', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
        } finally {
            unlink($path);
        }
    }

    public function test_all_errors_across_entities_report_together_in_a_single_422(): void
    {
        $manifest = CaseBundleFactory::characterManifest([
            'evidences' => [
                ['ref_id' => 'ev_bad', 'title' => 'Bogus', 'evidence_type' => 'document', 'metadata' => []],
            ],
            'characters' => [
                ['ref_id' => 'ch_twin', 'name' => 'Twin'],
                ['ref_id' => 'ch_twin', 'zone_ref' => 'zone_one', 'name' => 'Twin Two', 'statement' => 'I saw my twin.'],
            ],
            'investigation_requests' => [
                ['ref_id' => 'req_x', 'request_type' => 'dna_test', 'unlocks_evidence_ref' => 'ev_unknown'],
            ],
        ]);

        // Also inject an unresolved ref inside a choice outcome.
        $manifest['zones'][0]['levels'][0]['nodes'][0]['choices'][0]['outcomes'] = [
            'unlock_levels_refs' => ['lvl_mistyped'],
        ];

        $this->importBundle(CaseBundleFactory::build($manifest))
            ->assertStatus(422)
            ->assertJsonValidationErrors([
                'evidences.0.metadata.template',
                'characters.1.ref_id',
                'investigation_requests.0.unlocks_evidence_ref',
                'zones.0.levels.0.nodes.0.choices.0.outcomes.unlock_levels_refs.0',
            ]);

        // Atomicity: a rejected import must not leave partial rows behind.
        $this->assertDatabaseMissing('cases', ['title' => 'Factory Case']);
        $this->assertDatabaseCount('evidences', 0);
        $this->assertDatabaseCount('choices', 0);
    }

    public function test_resolved_refs_import_successfully(): void
    {
        $statement = "The crate read <sample>.\n\nI left it closed.";
        $manifest = CaseBundleFactory::characterManifest([
            'evidences' => [
                ['ref_id' => 'ev_note', 'title' => 'Note', 'evidence_type' => 'image'],
            ],
            'characters' => [
                ['ref_id' => 'ch_ana', 'name' => 'Ana', 'statement' => "\n {$statement} \n"],
            ],
            'investigation_requests' => [
                [
                    'ref_id' => 'req_lab',
                    'request_type' => 'dna_test',
                    'unlocks_evidence_ref' => 'ev_note',
                    'required_evidence_refs' => ['ev_note'],
                    'required_character_refs' => ['ch_ana'],
                ],
            ],
        ]);

        $manifest['zones'][0]['levels'][0]['required_request_ref'] = 'req_lab';
        $manifest['zones'][0]['levels'][0]['nodes'][0]['choices'][0]['outcomes'] = [
            'unlock_evidence_refs' => ['ev_note'],
        ];
        $manifest['zones'][0]['levels'][0]['nodes'][0]['choices'][0]['requirements'] = [
            'required_evidence_refs' => ['ev_note'],
        ];

        $case = GameCase::findOrFail($this->importBundle(CaseBundleFactory::build($manifest))->assertCreated()->json('case_id'));
        $character = $case->characters()->sole();
        $this->assertSame($case->zones()->sole()->id, $character->zone_id);
        $this->assertSame($statement, $character->statement);
        $this->assertSame([$character->id], $case->investigationRequests()->sole()->requiredCharacters()->get()->modelKeys());
    }

    public function test_missing_case_json_returns_422(): void
    {
        // A zip whose only entry is media, with no case.json at the root.
        $raw = tempnam(sys_get_temp_dir(), 'no_manifest_').'.zip';
        $zip = new ZipArchive;
        $zip->open($raw, ZipArchive::CREATE | ZipArchive::OVERWRITE);
        $zip->addFromString('media/cover.png', 'bytes');
        $zip->close();

        $this->importBundle($raw)
            ->assertStatus(422)
            ->assertJsonValidationErrors('file');
    }

    public function test_explicit_directories_and_exact_limits_import_and_round_trip(): void
    {
        $path = CaseBundleFactory::build(CaseBundleFactory::minimalManifest(), [
            'media/unused asset.txt' => str_repeat('a', 4096),
        ]);
        $zip = new ZipArchive;
        $this->assertTrue($zip->open($path));
        $this->assertTrue($zip->addEmptyDir('media'));
        $this->assertTrue($zip->setArchiveComment('An ordinary archive comment'));
        $zip->close();
        $this->assertTrue($zip->open($path));
        $manifestBytes = $zip->statName('case.json')['size'];
        $zip->close();

        config(['case_bundles' => [
            'max_entries' => 3,
            'max_file_bytes' => 4096,
            'max_total_bytes' => $manifestBytes + 4096,
            'max_manifest_bytes' => $manifestBytes,
        ]]);

        try {
            $response = $this->importBundle($path)->assertCreated();
            $case = GameCase::findOrFail($response->json('case_id'));
            $export = $this->get('/api/admin/cases/'.$case->id.'/export')->assertOk();
            $case->delete();
            config(['case_bundles.max_manifest_bytes' => 2 * 1024 * 1024]);
            $this->importBundle($export->baseResponse->getFile()->getPathname())->assertCreated();
            $this->assertSame([], Storage::disk('local')->allFiles());
            $this->assertSame([], Storage::disk('local')->directories('tmp'));
        } finally {
            unlink($path);
            if (isset($export)) {
                $export->baseResponse->deleteFileAfterSend(false);
                unlink($export->baseResponse->getFile()->getPathname());
            }
        }
    }

    #[DataProvider('extractionLimits')]
    public function test_extraction_limits_reject_before_manifest_validation(string $limit): void
    {
        $path = CaseBundleFactory::build(CaseBundleFactory::minimalManifest(), [
            'media/unused.txt' => str_repeat('a', 8192),
        ]);
        $zip = new ZipArchive;
        $this->assertTrue($zip->open($path));
        $this->assertTrue($zip->addEmptyDir('media'));
        $zip->close();
        $this->assertTrue($zip->open($path));
        $manifestBytes = $zip->statName('case.json')['size'];
        $zip->close();

        config(['case_bundles.'.$limit => match ($limit) {
            'max_entries' => 2,
            'max_file_bytes' => 4096,
            'max_total_bytes' => $manifestBytes + 8191,
            'max_manifest_bytes' => $manifestBytes - 1,
        }]);
        $this->mock(CaseManifestValidator::class)->shouldNotReceive('validate');

        try {
            $this->assertLessThan(8192, filesize($path));
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors('file');
            $this->assertDatabaseCount('cases', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
            $this->assertSame([], Storage::disk('local')->directories('tmp'));
        } finally {
            unlink($path);
        }
    }

    public static function extractionLimits(): array
    {
        return [
            ['max_entries'], ['max_file_bytes'], ['max_total_bytes'], ['max_manifest_bytes'],
        ];
    }

    #[DataProvider('unsafeEntryNames')]
    public function test_unsafe_and_duplicate_paths_are_rejected(array $entries): void
    {
        $path = CaseBundleFactory::build(CaseBundleFactory::minimalManifest(), array_fill_keys($entries, 'unused'));
        $this->mock(CaseManifestValidator::class)->shouldNotReceive('validate');

        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors('file');
            $this->assertDatabaseCount('cases', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
            $this->assertSame([], Storage::disk('local')->directories('tmp'));
        } finally {
            unlink($path);
        }
    }

    public static function unsafeEntryNames(): array
    {
        return array_map(fn (array $names) => [$names], [
            ['../outside.txt'], ['media/../outside.txt'], ['media\\..\\outside.txt'],
            ['/absolute.txt'], ['C:/absolute.txt'], ['C:relative.txt'], ['\\\\server\\share.txt'],
            ['media/./file.txt'], ['media//file.txt'], ['media/file.txt:stream'],
            ['media/file.txt.'], ['media/file.txt '], ['media/NUL.txt'], ['media/COM1'],
            ['media/LPT¹.txt'], ['media/CONIN$'], ['media/CON .txt'],
            ["media/control\x01.txt"], ['media/file?.txt'],
            ['media/file.txt', 'MEDIA/FILE.TXT'], ['media/file.txt', 'media\\file.txt'],
            ['media/path', 'media/path/'],
        ]);
    }

    #[DataProvider('unsupportedEntryTypes')]
    public function test_links_and_special_entries_are_rejected(int $mode, int $opsys = ZipArchive::OPSYS_UNIX): void
    {
        $path = CaseBundleFactory::build(CaseBundleFactory::minimalManifest(), ['media/link' => 'target']);
        $zip = new ZipArchive;
        $this->assertTrue($zip->open($path));
        $this->assertTrue($zip->setExternalAttributesName('media/link', $opsys, $mode << 16));
        $zip->close();
        $this->mock(CaseManifestValidator::class)->shouldNotReceive('validate');

        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors('file');
            $this->assertDatabaseCount('cases', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
            $this->assertSame([], Storage::disk('local')->directories('tmp'));
        } finally {
            unlink($path);
        }
    }

    public static function unsupportedEntryTypes(): array
    {
        return [
            [0120777], [0010644], [0020644], [0060644], [0140644],
            [0120777, ZipArchive::OPSYS_OS_X], [0120777, ZipArchive::OPSYS_DOS],
        ];
    }

    public function test_write_failure_removes_partial_extraction_before_validation(): void
    {
        $path = CaseBundleFactory::build(CaseBundleFactory::minimalManifest(), [
            'media/blocked' => 'already extracted',
            'media/blocked/child.txt' => 'cannot be written',
        ]);
        $this->mock(CaseManifestValidator::class)->shouldNotReceive('validate');

        try {
            $response = $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors('file');
            $this->assertSame('The ZIP archive could not be extracted.', $response->json('errors.file.0'));
            $this->assertDatabaseCount('cases', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
            $this->assertSame([], Storage::disk('local')->directories('tmp'));
        } finally {
            unlink($path);
        }
    }

    public function test_corrupt_entry_removes_partial_extraction_before_validation(): void
    {
        $path = CaseBundleFactory::build(CaseBundleFactory::minimalManifest(), [
            'media/corrupt.txt' => str_repeat('corrupt me', 1024),
        ]);
        $zip = new ZipArchive;
        $this->assertTrue($zip->open($path));
        $compressed = $zip->getFromName('media/corrupt.txt', 0, ZipArchive::FL_COMPRESSED);
        $zip->close();
        $bytes = file_get_contents($path);
        $offset = strpos($bytes, $compressed);
        $this->assertNotFalse($offset);
        file_put_contents($path, substr_replace($bytes, str_repeat("\xff", strlen($compressed)), $offset, strlen($compressed)));
        $this->mock(CaseManifestValidator::class)->shouldNotReceive('validate');

        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors('file');
            $this->assertDatabaseCount('cases', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
            $this->assertSame([], Storage::disk('local')->directories('tmp'));
        } finally {
            unlink($path);
        }
    }

    #[DataProvider('forgedEntrySizes')]
    public function test_forged_sizes_are_rejected_while_extracting(int $declaredBytes): void
    {
        $path = CaseBundleFactory::build(CaseBundleFactory::minimalManifest(), [
            'media/forged.txt' => str_repeat('a', 8192),
        ]);
        $bytes = file_get_contents($path);
        $centralOffset = strrpos($bytes, "PK\x01\x02");
        $this->assertNotFalse($centralOffset);
        $localOffset = unpack('Voffset', substr($bytes, $centralOffset + 42, 4))['offset'];
        $bytes = substr_replace($bytes, pack('V', $declaredBytes), $centralOffset + 24, 4);
        $bytes = substr_replace($bytes, pack('V', $declaredBytes), $localOffset + 22, 4);
        file_put_contents($path, $bytes);
        config(['case_bundles.max_file_bytes' => $declaredBytes < 8192 ? 4096 : 32768]);
        $this->mock(CaseManifestValidator::class)->shouldNotReceive('validate');

        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors('file');
            $this->assertDatabaseCount('cases', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
            $this->assertSame([], Storage::disk('local')->directories('tmp'));
        } finally {
            unlink($path);
        }
    }

    public static function forgedEntrySizes(): array
    {
        return [[16], [16384]];
    }

    #[DataProvider('rawEntryNames')]
    public function test_raw_null_bytes_and_identical_duplicates_are_rejected(string $replacement): void
    {
        $path = CaseBundleFactory::build(CaseBundleFactory::minimalManifest(), [
            'media/first.txt' => 'first',
            'media/other.txt' => 'second',
        ]);
        file_put_contents($path, str_replace('media/other.txt', $replacement, file_get_contents($path)));
        $this->mock(CaseManifestValidator::class)->shouldNotReceive('validate');

        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors('file');
            $this->assertDatabaseCount('cases', 0);
            $this->assertSame([], Storage::disk('local')->allFiles());
            $this->assertSame([], Storage::disk('local')->directories('tmp'));
        } finally {
            unlink($path);
        }
    }

    public static function rawEntryNames(): array
    {
        return [["media/ot\0er.txt"], ['media/first.txt']];
    }

    #[DataProvider('supportedMedia')]
    public function test_supported_media_imports_with_content_derived_extensions(string $filename, string $bytes, bool $audio, string $extension): void
    {
        $manifest = CaseBundleFactory::minimalManifest();
        if ($audio) {
            $manifest['evidences'] = [['title' => 'Recording', 'evidence_type' => 'audio', 'audio' => 'media/'.$filename]];
        } else {
            $manifest['case']['cover'] = 'media/'.$filename;
        }
        $path = CaseBundleFactory::build($manifest, ['media/'.$filename => $bytes]);

        try {
            $response = $this->importBundle($path)->assertCreated();
            $case = GameCase::findOrFail($response->json('case_id'));
            $url = $audio ? $case->evidences()->firstOrFail()->getRawOriginal('audio_url') : $case->getRawOriginal('img_url');
            $this->assertStringEndsWith('.'.$extension, $url);
            $this->assertSame($bytes, file_get_contents(app(\App\Services\MediaService::class)->localPath($url)));
        } finally {
            unlink($path);
        }
    }

    public static function supportedMedia(): array
    {
        $image = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=');
        $pcm = str_repeat("\0", 800);
        $audio = 'RIFF'.pack('V', 36 + strlen($pcm)).'WAVEfmt '.pack('VvvVVvv', 16, 1, 1, 8000, 8000, 1, 8).'data'.pack('V', strlen($pcm)).$pcm;

        return [['cover.jpg', $image, false, 'png'], ['recording.wav', $audio, true, 'wav']];
    }

    #[DataProvider('rejectedMedia')]
    public function test_unsafe_media_is_rejected_before_storage(string $field, string $filename, string $bytes): void
    {
        $manifest = CaseBundleFactory::characterManifest([
            'evidences' => [['title' => 'Recording', 'evidence_type' => 'audio']],
        ]);
        data_set($manifest, $field, 'media/'.$filename);
        $path = CaseBundleFactory::build($manifest, ['media/'.$filename => $bytes]);

        try {
            $this->importBundle($path)->assertUnprocessable()->assertJsonValidationErrors($field);
            $this->assertDatabaseCount('cases', 0);
            $this->assertDirectoryDoesNotExist(public_path('assets/cases'));
            $this->assertSame([], Storage::disk('local')->allFiles());
        } finally {
            unlink($path);
        }
    }

    public static function rejectedMedia(): array
    {
        [$image, $audio] = self::supportedMedia();
        $wideImage = substr_replace($image[1], pack('N', 4097), 16, 4);
        $wideImage = substr_replace($wideImage, pack('N', crc32(substr($wideImage, 12, 17))), 29, 4);

        return [
            ['case.cover', 'inert.php', '<?php /* inert */'],
            ['case.cover', 'fake.png', 'not an image'],
            ['case.cover', 'page.html', '<html>not an image</html>'],
            ['case.cover', 'vector.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
            ['case.cover', 'recording.wav', $audio[1]],
            ['case.cover', 'large.png', $image[1].str_repeat('x', 4096 * 1024)],
            ['case.cover', 'wide.png', $wideImage],
            ['case.map', 'fake.png', 'not an image'],
            ['characters.0.img', 'fake.png', 'not an image'],
            ['zones.0.levels.0.img', 'fake.png', 'not an image'],
            ['zones.0.levels.0.nodes.0.img', 'fake.png', 'not an image'],
            ['evidences.0.img', 'fake.png', 'not an image'],
            ['evidences.0.audio', 'fake.wav', 'not audio'],
            ['evidences.0.audio', 'image.png', $image[1]],
            ['evidences.0.audio', 'large.wav', $audio[1].str_repeat('x', 10240 * 1024)],
        ];
    }
}
