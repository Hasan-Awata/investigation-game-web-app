<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use RuntimeException;
use Tests\TestCase;

final class CharacterAuthoringMigrationTest extends TestCase
{
    public function test_existing_characters_and_room_discovery_survive_the_backfill(): void
    {
        $original = DB::getDefaultConnection();
        $previousMapping = getenv('CHARACTER_AUTHORING_BACKFILL');
        $mapping = tempnam(sys_get_temp_dir(), 'character-backfill-');
        $migration = '2026_12_01_000001_add_character_zone_and_statement';
        config(['database.connections.character_upgrade' => [
            'driver' => 'sqlite', 'database' => ':memory:', 'foreign_key_constraints' => true,
        ]]);
        DB::setDefaultConnection('character_upgrade');
        try {
            $this->assertSame(0, Artisan::call('migrate'));
            (require database_path("migrations/$migration.php"))->down();
            DB::table('migrations')->where('migration', $migration)->delete();
            $case = DB::table('cases')->insertGetId(['title' => 'Case', 'story' => 'Story', 'XP_on_solve' => 0]);
            $other = DB::table('cases')->insertGetId(['title' => 'Other', 'story' => 'Story', 'XP_on_solve' => 0]);
            $zone = DB::table('zones')->insertGetId(['case_id' => $case, 'title' => 'Office', 'order_index' => 1]);
            $wrongZone = DB::table('zones')->insertGetId(['case_id' => $other, 'title' => 'Other', 'order_index' => 1]);
            $character = DB::table('characters')->insertGetId(['case_id' => $case, 'name' => 'Witness', 'is_initial' => true]);
            $host = User::factory()->create();
            $room = DB::table('game_rooms')->insertGetId(['case_id' => $case, 'host_user_id' => $host->id, 'invite_code' => 'CASE01']);
            DB::table('room_characters')->insert(['room_id' => $room, 'character_id' => $character, 'is_unlocked' => true, 'status' => 'available']);

            putenv("CHARACTER_AUTHORING_BACKFILL=$mapping");
            $row = ['character_id' => $character, 'case_id' => $case, 'zone_id' => $wrongZone, 'statement' => 'I heard the bell.'];
            file_put_contents($mapping, json_encode([$row], JSON_THROW_ON_ERROR));
            try {
                Artisan::call('migrate');
                $this->fail('A cross-case backfill was accepted.');
            } catch (RuntimeException $exception) {
                $this->assertStringContainsString('mismatched case or zone', $exception->getMessage());
            }
            $this->assertFalse(Schema::hasColumn('characters', 'zone_id'));

            file_put_contents($mapping, json_encode([[...$row, 'zone_id' => $zone]], JSON_THROW_ON_ERROR));
            $this->assertSame(0, Artisan::call('migrate'));
            $this->assertDatabaseHas('characters', ['id' => $character, 'case_id' => $case, 'zone_id' => $zone, 'statement' => 'I heard the bell.']);
            $this->assertDatabaseHas('room_characters', ['room_id' => $room, 'character_id' => $character, 'is_unlocked' => true]);
            $this->assertFalse(Schema::hasColumn('characters', 'is_initial'));
        } finally {
            DB::setDefaultConnection($original);
            DB::purge('character_upgrade');
            putenv($previousMapping === false ? 'CHARACTER_AUTHORING_BACKFILL' : "CHARACTER_AUTHORING_BACKFILL=$previousMapping");
            unlink($mapping);
        }
    }
}
