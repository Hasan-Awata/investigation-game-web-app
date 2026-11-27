<?php

namespace Tests\Feature\Admin;

use App\Models\Evidence;
use App\Models\GameCase;
use App\Services\Case\PaperEvidenceConversion;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

class AdminEvidenceValidationTest extends TestCase
{
    use ActsAsAdmin;
    use RefreshDatabase;

    private GameCase $case;

    private Evidence $evidence;

    protected function setUp(): void
    {
        parent::setUp();
        $this->actingAsAdmin();

        $this->case = GameCase::create([
            'title' => 'Evidence Case',
            'story' => 'A test case.',
            'XP_on_solve' => 100,
        ]);

        $this->evidence = Evidence::create([
            'case_id' => $this->case->id,
            'title' => 'Interview notes',
            'evidence_type' => 'testimony',
            'metadata' => ['transcript' => 'Original transcript'],
            'is_initial' => true,
            'is_vital_for_conviction' => false,
        ]);
    }

    public function test_update_preserves_metadata_when_omitted(): void
    {
        $this->putJson("/api/admin/evidences/{$this->evidence->id}", $this->updatePayload())
            ->assertOk();

        $this->assertSame('Original transcript', $this->evidence->fresh()->metadata['transcript']);
    }

    public function test_malformed_metadata_json_is_rejected(): void
    {
        $this->putJson("/api/admin/evidences/{$this->evidence->id}", [
            ...$this->updatePayload(),
            'metadata' => '{not valid json',
        ])->assertUnprocessable()->assertJsonValidationErrors('metadata');
    }

    public function test_non_object_metadata_json_is_rejected(): void
    {
        $this->putJson("/api/admin/evidences/{$this->evidence->id}", [
            ...$this->updatePayload(),
            'metadata' => '["not", "an object"]',
        ])->assertUnprocessable()->assertJsonValidationErrors('metadata');
    }

    public function test_audio_upload_is_rejected_for_non_audio_evidence(): void
    {
        $this->put("/api/admin/evidences/{$this->evidence->id}", [
            ...$this->updatePayload(),
            'audio' => UploadedFile::fake()->create('recording.mp3', 100, 'audio/mpeg'),
        ])->assertUnprocessable()->assertInvalid(['audio']);
    }

    public function test_direct_image_upload_is_rejected_for_document_evidence(): void
    {
        $response = $this->put("/api/admin/evidences/{$this->evidence->id}", [
            ...$this->updatePayload(),
            'evidence_type' => 'document',
            'metadata' => json_encode(['template' => [
                'id' => 'background_check', 'version' => 3, 'values' => ['subject' => 'Case subject'],
            ]]),
            'image' => UploadedFile::fake()->createWithContent('screen.png', base64_decode(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
            )),
        ]);

        $response->assertUnprocessable()->assertInvalid(['image']);
        $this->assertSame(
            'Direct image uploads are only supported for image and testimony evidence types.',
            $response->json('errors.image.0'),
        );
        $this->assertSame([$response->json('errors.image.0')], $response->json('errors.image'));
        $this->assertSame('testimony', $this->evidence->fresh()->evidence_type->value);
        $this->assertSame('Interview notes', $this->evidence->fresh()->title);
        $this->assertSame(['transcript' => 'Original transcript'], $this->evidence->fresh()->metadata);
    }

    public function test_update_without_evidence_type_validates_metadata_against_existing_type(): void
    {
        $document = Evidence::create([
            'case_id' => $this->case->id,
            'title' => 'Activity record',
            'evidence_type' => 'document',
            'metadata' => ['doc' => ['blocks' => [['type' => 'prose', 'props' => ['html' => 'Text']]]]],
            'is_initial' => true,
            'is_vital_for_conviction' => false,
        ]);

        $payload = $this->updatePayload();
        unset($payload['evidence_type']);

        $this->putJson("/api/admin/evidences/{$document->id}", [
            ...$payload,
            'metadata' => ['doc' => ['blocks' => []]],
        ])->assertUnprocessable()->assertJsonValidationErrors(['metadata.template', 'metadata.doc']);
    }

    public function test_template_save_snapshots_values_and_rejects_legacy_overwrites(): void
    {
        $template = ['id' => 'background_check', 'version' => 3, 'values' => ['subject' => 'ناصر حداد', 'arrests' => [['description' => 'File 41-S']]]];
        $payload = [...$this->updatePayload(), 'evidence_type' => 'forensic', 'metadata' => ['template' => $template]];

        $id = $this->postJson('/api/admin/evidences', $payload)->assertCreated()->json('evidence.id');
        $this->assertSame($template, Evidence::findOrFail($id)->metadata['template']);
        $this->putJson("/api/admin/evidences/{$id}", [...$this->updatePayload(), 'evidence_type' => 'forensic'])->assertOk();
        $this->assertSame($template, Evidence::findOrFail($id)->metadata['template']);

        $legacy = ['doc' => ['blocks' => [['type' => 'prose', 'props' => ['html' => 'Old report']]]]];
        $this->putJson("/api/admin/evidences/{$id}", [...$payload, 'metadata' => $legacy])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template');
        $this->assertSame($template, Evidence::findOrFail($id)->metadata['template']);
    }

    public function test_template_validation_reports_nested_fields_and_unmanaged_images(): void
    {
        $payload = [...$this->updatePayload(), 'evidence_type' => 'document'];
        $template = ['id' => 'background_check', 'version' => 3, 'values' => ['birth_date' => '2025-02-29', 'arrests' => [['extra' => 'X']]]];
        $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => ['template' => $template]])
            ->assertUnprocessable()->assertJsonValidationErrors([
                'metadata.template.values.subject', 'metadata.template.values.birth_date',
                'metadata.template.values.arrests.0.description', 'metadata.template.values.arrests.0.extra',
            ]);

        $template['values'] = ['subject' => 'Case subject', 'portrait' => 'https://example.test/portrait.png'];
        $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => ['template' => $template]])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template.values.portrait');

        $template['values'] = ['subject' => 'Case subject', 'arrests' => 'not a list'];
        $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => ['template' => $template]])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template.values.arrests');
    }

    public function test_evidence_log_saves_exhibit_details_and_requires_managed_photos(): void
    {
        $payload = [...$this->updatePayload(), 'evidence_type' => 'document'];
        $template = ['id' => 'evidence_log', 'version' => 1, 'values' => [
            'case_number' => 'CASE-42',
            'exhibit_2_description' => 'Brass key',
            'exhibit_2_custody' => 'A. West',
            'registration_signature' => 'signature_07',
            'registration_date' => '2026-11-27',
        ]];

        $id = $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => ['template' => $template]])
            ->assertCreated()->json('evidence.id');
        $this->assertSame($template, Evidence::findOrFail($id)->metadata['template']);

        $withUnmanagedPhoto = $template;
        $withUnmanagedPhoto['values']['exhibit_2_photo'] = 'https://example.test/unmanaged.png';
        $this->putJson("/api/admin/evidences/{$id}", [...$payload, 'metadata' => ['template' => $withUnmanagedPhoto]])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template.values.exhibit_2_photo');
        $this->assertSame($template, Evidence::findOrFail($id)->metadata['template']);
    }

    public function test_phone_records_save_as_document_and_validate_the_call_log(): void
    {
        $payload = [...$this->updatePayload(), 'evidence_type' => 'document'];
        $template = ['id' => 'phone_records', 'version' => 1, 'values' => [
            'case_number' => 'CR-2026-0417',
            'calls' => [['date_time' => '2026-10-01 03:07', 'originating' => '+1 202-555-0102', 'destination' => '+1 202-555-0101', 'duration' => '00:00:12', 'type' => 'CALL']],
            'signature_asset' => 'signature_07',
        ]];
        $metadata = ['template' => $template];
        $id = $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => $metadata])
            ->assertCreated()->json('evidence.id');
        $this->assertSame($template, Evidence::findOrFail($id)->metadata['template']);

        $this->postJson('/api/admin/evidences', [...$payload, 'evidence_type' => 'forensic', 'metadata' => $metadata])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template.id');

        $metadata['template']['values']['calls'] = [['destination' => 'Ext. 214']];
        $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => $metadata])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template.values.calls.0.date_time');

        $metadata['template']['values']['calls'] = array_fill(0, 15, ['date_time' => '2026-10-01 03:07']);
        $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => $metadata])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template.values.calls');
    }

    public function test_financial_records_save_as_document_and_validate_transactions(): void
    {
        $payload = [...$this->updatePayload(), 'evidence_type' => 'document'];
        $template = ['id' => 'financial_records', 'version' => 1, 'values' => [
            'target' => 'Meridian Holdings',
            'depository_institution' => 'Harbor Bank',
            'account_opening_date' => '2022-03-14',
            'approved_by' => 'ليلى منصور',
            'prepared_signature' => 'signature_07',
            'approved_signature' => 'signature_12',
            'stamp_asset' => 'filed',
            'transactions' => [['date' => '2026-08-03', 'amount' => 'USD 1,920.00', 'status' => 'Unverified']],
        ]];
        $metadata = ['template' => $template];
        $id = $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => $metadata])
            ->assertCreated()->json('evidence.id');
        $this->assertSame($template, Evidence::findOrFail($id)->metadata['template']);

        $this->postJson('/api/admin/evidences', [...$payload, 'evidence_type' => 'forensic', 'metadata' => $metadata])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template.id');

        $invalidAsset = $metadata;
        $invalidAsset['template']['values']['approved_signature'] = 'filed';
        $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => $invalidAsset])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template.values.approved_signature');

        $metadata['template']['values']['transactions'] = [['date' => '2026-02-30', 'highlight' => 'yes']];
        $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => $metadata])
            ->assertUnprocessable()->assertJsonValidationErrors([
                'metadata.template.values.transactions.0.date',
                'metadata.template.values.transactions.0.highlight',
            ]);

        $metadata['template']['values']['transactions'] = array_fill(0, 15, ['date' => '2026-08-03']);
        $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => $metadata])
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template.values.transactions');
    }

    public function test_background_check_saves_expanded_fields_and_validates_portrait_media(): void
    {
        $template = [
            'id' => 'background_check',
            'version' => 3,
            'values' => [
                'subject' => 'ناصر حداد',
                'aliases' => 'أبو نائل',
                'record_id' => '051H42',
                'arrests' => [[
                    'description' => 'Charge 41-S',
                    'offense_code' => '41-S',
                    'institution' => 'Central Court',
                    'term' => '6 months',
                    'disposition' => 'Released',
                ]],
                'transfer_number' => 'T-791',
            ],
        ];
        $payload = [...$this->updatePayload(), 'evidence_type' => 'document'];
        $id = $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => ['template' => $template]])
            ->assertCreated()->json('evidence.id');
        $this->assertSame($template, Evidence::findOrFail($id)->metadata['template']);

        $template['values']['portrait'] = 'https://example.test/portrait.png';
        $this->putJson("/api/admin/evidences/{$id}", [...$payload, 'metadata' => ['template' => $template]])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('metadata.template.values.portrait');
    }

    public function test_background_check_saves_shared_assets_and_rejects_invalid_choices_and_uploads(): void
    {
        $template = ['id' => 'background_check', 'version' => 3, 'values' => [
            'subject' => 'Case subject',
            'signature_asset' => 'signature_07',
            'fingerprint_asset' => 'default',
            'stamp_asset' => 'filed',
        ]];
        $payload = [...$this->updatePayload(), 'evidence_type' => 'document'];
        $metadata = ['template' => $template];
        $id = $this->postJson('/api/admin/evidences', [...$payload, 'metadata' => $metadata])
            ->assertCreated()->json('evidence.id');
        $this->assertSame($template, Evidence::findOrFail($id)->metadata['template']);

        $template['values']['signature_asset'] = 'filed';
        $template['values']['fingerprint_asset'] = 'unknown';
        $template['values']['stamp_asset'] = 'https://example.test/stamp.svg';
        $this->putJson("/api/admin/evidences/{$id}", [...$payload, 'metadata' => ['template' => $template]])
            ->assertUnprocessable()->assertJsonValidationErrors([
                'metadata.template.values.signature_asset',
                'metadata.template.values.fingerprint_asset',
                'metadata.template.values.stamp_asset',
            ]);

        $this->post('/api/admin/evidences', [
            ...$payload, 'metadata' => $metadata,
            'template_images' => ['fingerprint_asset' => UploadedFile::fake()->createWithContent('print.png', base64_decode(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQ0AAAAASUVORK5CYII=',
            ))],
        ], ['Accept' => 'application/json'])->assertUnprocessable()->assertJsonValidationErrors('template_images.fingerprint_asset');
    }

    public function test_changing_legacy_paper_to_another_type_requires_explicit_metadata(): void
    {
        $metadata = ['doc' => ['blocks' => []]];
        $paper = Evidence::create([
            'case_id' => $this->case->id,
            'title' => 'Legacy report',
            'evidence_type' => 'document',
            'metadata' => $metadata,
            'is_initial' => true,
        ]);

        $this->putJson("/api/admin/evidences/{$paper->id}", $this->updatePayload())
            ->assertUnprocessable()->assertJsonValidationErrors('metadata.template');
        $this->assertSame('document', $paper->fresh()->evidence_type->value);
        $this->assertSame($metadata, $paper->fresh()->metadata);

        $this->putJson("/api/admin/evidences/{$paper->id}", [
            ...$this->updatePayload(), 'metadata' => ['transcript' => 'Reviewed text'],
        ])->assertOk();
        $this->assertSame('testimony', $paper->fresh()->evidence_type->value);
        $this->assertSame(['transcript' => 'Reviewed text'], $paper->fresh()->metadata);
    }

    public function test_reviewed_conversion_dry_runs_and_preserves_evidence_identity(): void
    {
        $document = Evidence::create([
            'case_id' => $this->case->id, 'title' => 'Legacy report', 'evidence_type' => 'document',
            'metadata' => ['doc' => ['blocks' => [['type' => 'prose', 'props' => ['html' => 'Service door 41-S']]]]],
            'is_initial' => true, 'is_vital_for_conviction' => true,
        ]);
        $template = ['id' => 'background_check', 'version' => 3, 'values' => ['subject' => 'Case subject', 'notes' => 'Service door 41-S']];
        $options = ['--case' => (string) $this->case->id, '--reviews' => tempnam(sys_get_temp_dir(), 'review-')];
        $review = ['expected_sha256' => 'stale', 'template' => $template];
        try {
            file_put_contents($options['--reviews'], json_encode([$document->id => $review]));
            $this->artisan('case:convert-paper', [...$options, '--apply' => true])->assertFailed();
            $this->assertArrayHasKey('doc', $document->fresh()->metadata);

            $review['expected_sha256'] = PaperEvidenceConversion::fingerprint($document->metadata);
            file_put_contents($options['--reviews'], json_encode([$document->id => $review]));
            $this->artisan('case:convert-paper', $options)->assertSuccessful();
            $this->assertArrayHasKey('doc', $document->fresh()->metadata);
            $this->artisan('case:convert-paper', [...$options, '--apply' => true])->assertSuccessful();
            $this->artisan('case:convert-paper', [...$options, '--apply' => true])->assertSuccessful();

            $document->refresh();
            $this->assertSame('Legacy report', $document->title);
            $this->assertSame('document', $document->evidence_type->value);
            $this->assertTrue($document->is_initial);
            $this->assertTrue($document->is_vital_for_conviction);
            $this->assertSame(['template' => $template], $document->metadata);
        } finally {
            unlink($options['--reviews']);
        }
    }

    /** @return array<string, mixed> */
    private function updatePayload(): array
    {
        return [
            'case_id' => $this->case->id,
            'title' => 'Interview notes updated',
            'evidence_type' => 'testimony',
            'is_initial' => true,
            'is_vital_for_conviction' => false,
            'store_locally' => false,
        ];
    }
}
