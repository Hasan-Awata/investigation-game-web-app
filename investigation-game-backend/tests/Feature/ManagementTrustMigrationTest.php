<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class ManagementTrustMigrationTest extends TestCase
{
    private const CONNECTION = 'trust_migration';

    private string $originalConnection;

    protected function setUp(): void
    {
        parent::setUp();

        $this->originalConnection = DB::getDefaultConnection();
        config(['database.connections.'.self::CONNECTION => ['driver' => 'sqlite', 'database' => ':memory:', 'foreign_key_constraints' => true]]);
        DB::setDefaultConnection(self::CONNECTION);
        $this->assertSame(0, Artisan::call('migrate'));
    }

    protected function tearDown(): void
    {
        DB::setDefaultConnection($this->originalConnection);
        DB::purge(self::CONNECTION);

        parent::tearDown();
    }

    public function test_fresh_schema_defaults_to_full_trust(): void
    {
        $host = User::factory()->create();
        $case = DB::table('cases')->insertGetId(['title' => 'Case', 'story' => 'Story', 'XP_on_solve' => 0]);
        $room = DB::table('game_rooms')->insertGetId(['case_id' => $case, 'host_user_id' => $host->id, 'invite_code' => 'ACTIVE']);

        $this->assertDatabaseHas('game_rooms', ['id' => $room, 'management_trust' => 100]);
        $this->assertTrue(Schema::hasTable('room_submission_attempts'));
    }
}
