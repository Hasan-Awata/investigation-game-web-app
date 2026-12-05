<?php

namespace Tests\Feature;

use App\Models\GameCase;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Tests\TestCase;

class EvidenceReleaseUpgradeTest extends TestCase
{
    use RefreshDatabase;

    public function test_migration_preserves_the_case_records_and_is_retry_safe(): void
    {
        $case = GameCase::create(['title' => 'Release case', 'story' => 'Story', 'XP_on_solve' => 10]);
        $statement = $this->legacy($case, 'testimony', [
            'subject' => 'Witness',
            'transcript' => [['type' => 'a', 'speaker' => 'Witness', 'text' => 'Plain text.']],
        ]);
        $log = $this->legacy($case, 'document', ['template' => [
            'id' => 'evidence_log', 'version' => 1, 'values' => [
                'classification' => 'مضبوطة موثّقة',
                'exhibit_6_description' => 'Later exhibit',
                'exhibit_1_description' => 'First exhibit',
                'exhibit_6_photo' => '/api/case-media/1/'.str_repeat('a', 64).'.png',
                'registration_signature' => 'signature_06',
            ],
        ]]);
        $migration = $this->migration();
        $migration->up();
        $this->assertDatabaseHas('evidences', [
            'id' => $statement, 'case_id' => $case->id, 'title' => 'Legacy fixture', 'description' => 'Original description',
            'evidence_type' => 'document', 'is_initial' => true, 'is_vital_for_conviction' => true,
        ]);
        $this->assertSame(sprintf('signature_%02d', ($statement % 19) + 1), $this->template($statement)['values']['signature_asset']);
        $this->assertSame(['First exhibit', 'Later exhibit'], array_column($this->template($log)['values']['exhibits'], 'description'));
        $this->assertSame('signature_06', $this->template($log)['values']['registration_signature']);
        $this->assertStringEndsWith('.png', $this->template($log)['values']['exhibits'][1]['photo']);
        $after = DB::table('evidences')->orderBy('id')->get()->all();
        $migration->up();
        $this->assertEquals($after, DB::table('evidences')->orderBy('id')->get()->all());
    }

    public function test_unknown_artwork_aborts_the_whole_transaction(): void
    {
        $case = GameCase::create(['title' => 'Release case', 'story' => 'Story', 'XP_on_solve' => 10]);
        $this->legacy($case, 'testimony', [
            'transcript' => [['speaker' => 'Witness', 'text' => 'Plain text.']],
        ]);
        $unknown = $this->legacy($case, 'forensic', ['template' => [
            'id' => 'background_check', 'version' => 3, 'values' => ['subject' => 'Witness', 'stamp_asset' => 'filed'],
        ]]);

        $before = DB::table('evidences')->orderBy('id')->get()->all();

        try {
            $this->migration()->up();
            $this->fail('The release accepted an unrecognized artwork override.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString("Evidence #{$unknown}", $exception->getMessage());
            $this->assertStringContainsString('stamp_asset', $exception->getMessage());
        }

        $this->assertEquals($before, DB::table('evidences')->orderBy('id')->get()->all());
    }

    private function migration(): Migration
    {
        return require database_path('migrations/2026_12_05_000000_upgrade_evidence_templates.php');
    }

    private function legacy(GameCase $case, string $type, array $metadata): int
    {
        return DB::table('evidences')->insertGetId([
            'case_id' => $case->id,
            'title' => 'Legacy fixture',
            'description' => 'Original description',
            'evidence_type' => $type,
            'metadata' => json_encode($metadata, JSON_THROW_ON_ERROR),
            'is_initial' => true,
            'is_vital_for_conviction' => true,
        ]);
    }

    private function template(int $id): array
    {
        return json_decode(DB::table('evidences')->where('id', $id)->value('metadata'), true, flags: JSON_THROW_ON_ERROR)['template'];
    }
}
