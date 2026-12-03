<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class ProceduralRequestRetirementMigrationTest extends TestCase
{
    private const CONNECTION = 'procedure_retirement';

    private const MIGRATION = '2026_12_03_000003_drop_procedural_requests.php';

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

    public function test_upgrade_removes_procedures_and_retains_inspection_and_verdict_state(): void
    {
        $paths = [];
        foreach (glob(database_path('migrations/*.php')) as $file) {
            $name = basename($file);
            if ($name !== self::MIGRATION) {
                $paths[] = 'database/migrations/'.$name;
            }
        }
        sort($paths);
        $this->assertSame(0, Artisan::call('migrate', ['--path' => $paths]), Artisan::output());

        $host = User::factory()->create();
        $case = DB::table('cases')->insertGetId(['title' => 'Case', 'story' => 'Story', 'XP_on_solve' => 0]);
        $zone = DB::table('zones')->insertGetId(['case_id' => $case, 'title' => 'Zone', 'order_index' => 1]);
        $evidence = DB::table('evidences')->insertGetId(['case_id' => $case, 'title' => 'Note', 'evidence_type' => 'document']);
        $character = DB::table('characters')->insertGetId([
            'case_id' => $case, 'zone_id' => $zone, 'name' => 'Witness', 'statement' => 'I heard the bell.',
        ]);
        $request = DB::table('investigation_requests')->insertGetId([
            'case_id' => $case, 'request_type' => 'search_warrant', 'unlocks_evidence_id' => $evidence,
        ]);
        $level = DB::table('levels')->insertGetId([
            'zone_id' => $zone, 'title' => 'Office', 'details' => 'Inspect the office.',
            'order_index' => 1, 'required_request_id' => $request,
        ]);
        DB::table('investigation_requests')->where('id', $request)->update(['unlocks_level_id' => $level]);
        $question = DB::table('questions')->insertGetId(['level_id' => $level, 'text' => 'Office']);
        $choice = DB::table('choices')->insertGetId(['question_id' => $question, 'text' => 'Inspect']);
        $room = DB::table('game_rooms')->insertGetId([
            'case_id' => $case, 'host_user_id' => $host->id, 'invite_code' => 'OFFICE', 'management_trust' => 75,
        ]);

        DB::table('investigation_request_items')->insert(['request_id' => $request, 'evidence_id' => $evidence]);
        DB::table('investigation_request_characters')->insert(['request_id' => $request, 'character_id' => $character]);
        DB::table('room_investigation_requests')->insert(['room_id' => $room, 'request_id' => $request]);
        DB::table('room_filed_requests')->insert([
            'room_id' => $room, 'signature' => str_repeat('b', 64), 'request_type' => 'search_warrant',
            'evidence_ids' => json_encode([$evidence], JSON_THROW_ON_ERROR),
            'character_ids' => json_encode([$character], JSON_THROW_ON_ERROR),
        ]);

        $attempt = [
            'room_id' => $room, 'user_id' => $host->id, 'attempt_id' => '2eee4806-60de-4887-8d06-b49c1c4b9f7e',
            'payload_hash' => str_repeat('a', 64), 'result' => '{"management_trust":75}',
        ];
        $sharedRows = [
            'room_submission_attempts' => $attempt + ['action' => 'verdict'],
            'room_inspections' => ['room_id' => $room, 'choice_id' => $choice, 'is_dead_end' => false],
            'room_unlocked_levels' => ['room_id' => $room, 'level_id' => $level],
            'room_unlocked_location_points' => ['room_id' => $room, 'choice_id' => $choice],
            'room_evidences' => ['room_id' => $room, 'evidence_id' => $evidence],
            'room_characters' => ['room_id' => $room, 'character_id' => $character, 'status' => 'available', 'is_unlocked' => true],
        ];
        $indexes = $foreignKeys = [];
        foreach ($sharedRows as $table => $row) {
            DB::table($table)->insert($row);
            $indexes[$table] = Schema::getIndexes($table);
            $foreignKeys[$table] = Schema::getForeignKeys($table);
        }
        DB::table('room_submission_attempts')->insert($attempt + ['action' => 'request']);

        $this->assertSame(0, Artisan::call('migrate'), Artisan::output());

        $this->assertRetiredSchema();
        $this->assertDatabaseHas('levels', ['id' => $level, 'zone_id' => $zone, 'title' => 'Office']);
        $this->assertDatabaseHas('game_rooms', ['id' => $room, 'case_id' => $case, 'management_trust' => 75]);
        foreach ($sharedRows as $table => $row) {
            $this->assertDatabaseCount($table, 1);
            $this->assertDatabaseHas($table, $row);
            $this->assertSame($indexes[$table], Schema::getIndexes($table));
            $this->assertSame($foreignKeys[$table], Schema::getForeignKeys($table));
        }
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
