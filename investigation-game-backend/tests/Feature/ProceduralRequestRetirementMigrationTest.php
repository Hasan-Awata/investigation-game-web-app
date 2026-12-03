<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class ProceduralRequestRetirementMigrationTest extends TestCase
{
    private const CONNECTION = 'procedure_retirement';

    private const SHARED_TABLES = [
        'room_submission_attempts',
        'room_inspections',
        'room_unlocked_levels',
        'room_unlocked_location_points',
        'room_evidences',
        'room_characters',
    ];

    private string $originalConnection;

    protected function setUp(): void
    {
        parent::setUp();

        $this->originalConnection = DB::getDefaultConnection();
        config(['database.connections.'.self::CONNECTION => [
            'driver' => 'sqlite', 'database' => ':memory:', 'foreign_key_constraints' => true,
        ]]);
        DB::setDefaultConnection(self::CONNECTION);
    }

    protected function tearDown(): void
    {
        DB::setDefaultConnection($this->originalConnection);
        DB::purge(self::CONNECTION);

        parent::tearDown();
    }

    public function test_fresh_schema_has_no_procedural_request_tables_or_gate_column(): void
    {
        $this->assertSame(0, Artisan::call('migrate'), Artisan::output());

        $this->assertRetiredSchema();
    }

    private function assertRetiredSchema(): void
    {
        foreach (['investigation_requests', 'room_investigation_requests', 'investigation_request_items', 'investigation_request_characters', 'room_filed_requests'] as $table) {
            $this->assertFalse(Schema::hasTable($table), $table);
        }
        $this->assertFalse(Schema::hasColumn('levels', 'required_request_id'));
        $this->assertFalse(Schema::hasColumn('levels', 'required_request_type'));
        foreach (self::SHARED_TABLES as $table) {
            $this->assertTrue(Schema::hasTable($table), $table);
        }
        $this->assertSame(1, DB::scalar('PRAGMA foreign_keys'));
        $this->assertSame([], DB::select('PRAGMA foreign_key_check'));
    }
}
