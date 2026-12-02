<?php

namespace Tests\Feature\Admin;

use App\Models\GameCase;
use App\Models\Level;
use App\Models\Zone;
use App\Services\GameRoomService;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

class AdminCharacterRouteTest extends TestCase
{
    use ActsAsAdmin;
    use RefreshDatabase;

    private function makeCase(): GameCase
    {
        return GameCase::create([
            'title' => 'Character Case',
            'story' => 'Story',
            'XP_on_solve' => 100,
        ]);
    }

    private function makeZone(GameCase $case, string $title = 'Station'): Zone
    {
        return $case->zones()->create(['title' => $title, 'order_index' => 1]);
    }

    private function fields(Zone $zone): array
    {
        return [
            'case_id' => $zone->case_id,
            'zone_id' => $zone->id,
            'name' => 'Night Clerk',
            'statement' => "I arrived at nine.\n\nكان الباب مفتوحًا. <b>Literal text</b>",
            'background' => 'Works the graveyard shift.',
            'is_guilty' => false,
            'default_status' => 'available',
            'store_locally' => false,
        ];
    }

    public function test_character_create_edit_and_catalog_preserve_paragraphs_and_portrait(): void
    {
        $this->actingAsAdmin();
        Storage::fake('local');
        $case = $this->makeCase();
        $zone = $this->makeZone($case);
        $destination = $this->makeZone($case, 'Office');
        $fields = $this->fields($zone);
        $image = UploadedFile::fake()->createWithContent('portrait.png', base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
        ));

        $create = $this->post('/api/admin/characters', [
            ...$fields,
            'statement' => " \n".$fields['statement']."\n ",
            'image' => $image,
        ], ['Accept' => 'application/json'])->assertCreated()
            ->assertJsonPath('character.zone_id', $zone->id)
            ->assertJsonPath('character.statement', $fields['statement'])
            ->assertJsonMissingPath('character.is_initial');

        $characterId = $create->json('character.id');
        $portrait = $create->json('character.img_url');
        $this->assertNotEmpty($portrait);

        $this->putJson("/api/admin/characters/{$characterId}", [
            ...$fields,
            'zone_id' => $destination->id,
            'name' => 'Night Clerk (Updated)',
            'is_guilty' => true,
            'charge' => 'fraud',
            'default_status' => 'incarcerated',
        ])->assertOk()
            ->assertJsonPath('character.name', 'Night Clerk (Updated)')
            ->assertJsonPath('character.is_guilty', true)
            ->assertJsonPath('character.img_url', $portrait);

        $this->getJson("/api/admin/cases/{$case->id}/characters")->assertOk()
            ->assertJsonPath('characters.0.zone_id', $destination->id)
            ->assertJsonPath('characters.0.background', $fields['background'])
            ->assertJsonPath('characters.0.statement', $fields['statement'])
            ->assertJsonPath('characters.0.img_url', $portrait);

        $this->deleteJson("/api/admin/characters/{$characterId}")->assertOk();
        $this->assertDatabaseMissing('characters', ['id' => $characterId]);
    }

    public function test_missing_character_returns_404_via_route_model_binding(): void
    {
        $this->actingAsAdmin();
        $case = $this->makeCase();

        $this->putJson('/api/admin/characters/999999', [
            'case_id' => $case->id,
            'name' => 'Ghost',
            'is_guilty' => false,
            'default_status' => 'available',
            'store_locally' => false,
        ])->assertNotFound();
    }

    public function test_invalid_character_payload_returns_422(): void
    {
        $this->actingAsAdmin();
        $case = $this->makeCase();

        $this->postJson('/api/admin/characters', [
            'case_id' => $case->id,
            'name' => '',
            'statement' => " \n\u{00A0}\t",
            'is_guilty' => false,
            'default_status' => 'not-a-status',
            'store_locally' => false,
        ])->assertStatus(422)
            ->assertJsonValidationErrors(['zone_id', 'statement', 'name', 'default_status']);
    }

    public function test_owner_changes_and_zone_deletion_are_validated(): void
    {
        $this->actingAsAdmin();
        $case = $this->makeCase();
        $zone = $this->makeZone($case);
        $foreign = $this->makeZone($this->makeCase());
        $fields = $this->fields($zone);
        $this->postJson('/api/admin/characters', [...$fields, 'zone_id' => $foreign->id])
            ->assertUnprocessable()->assertJsonValidationErrors('zone_id');
        $id = $this->postJson('/api/admin/characters', $fields)->assertCreated()->json('character.id');
        $this->putJson("/api/admin/characters/{$id}", [...$fields, 'zone_id' => $foreign->id])
            ->assertUnprocessable()->assertJsonValidationErrors('zone_id');
        $this->putJson("/api/admin/characters/{$id}", $this->fields($foreign))
            ->assertUnprocessable()->assertJsonValidationErrors('case_id');
        $this->putJson("/api/admin/zones/{$zone->id}", [
            'case_id' => $foreign->case_id,
            'title' => $zone->title,
            'order_index' => 1,
        ])->assertUnprocessable()->assertJsonValidationErrors('case_id');
        $this->deleteJson("/api/admin/zones/{$zone->id}")
            ->assertUnprocessable()->assertJsonValidationErrors('zone_id');
        $this->deleteJson("/api/admin/cases/{$case->id}")->assertOk();
        $this->assertDatabaseMissing('characters', ['id' => $id]);
    }

    public function test_schema_rejects_cross_case_zone_ownership_outside_the_api(): void
    {
        $zone = $this->makeZone($this->makeCase());
        $foreignCase = $this->makeCase();
        $this->expectException(QueryException::class);
        $foreignCase->characters()->create(['zone_id' => $zone->id, 'name' => 'Clerk', 'statement' => 'I saw the door open.']);
    }

    public function test_active_room_blocks_a_move_behind_a_closed_zone(): void
    {
        $admin = $this->actingAsAdmin();
        $case = $this->makeCase();
        $open = $this->makeZone($case);
        $closed = $this->makeZone($case, 'Closed');
        $level = Level::create([
            'zone_id' => $open->id,
            'title' => 'Front desk',
            'details' => '',
            'order_index' => 1,
            'is_initial' => true,
            'presentation_type' => 'location',
        ]);
        $fields = $this->fields($open);
        $id = $this->postJson('/api/admin/characters', $fields)->assertCreated()->json('character.id');
        $room = app(GameRoomService::class)->createRoom($case, $admin)->value;
        $this->assertSame([$id], $room->getUnlockedCharacterIds());

        $this->putJson("/api/admin/characters/{$id}", [...$fields, 'zone_id' => $closed->id])
            ->assertUnprocessable()->assertJsonValidationErrors('zone_id');
        $this->assertDatabaseHas('characters', ['id' => $id, 'zone_id' => $open->id]);
        $room->unlockedLevels()->detach($level->id);
        $this->assertSame([], $room->getUnlockedCharacterIds());
    }

    public function test_expired_admin_grant_cannot_create_a_character(): void
    {
        $this->actingAsAdmin();
        $zone = $this->makeZone($this->makeCase());
        DB::table('admin_grants')->update(['expires_at' => now()->subMinute()]);

        $this->postJson('/api/admin/characters', $this->fields($zone))->assertStatus(428);
        $this->assertDatabaseCount('characters', 0);
    }
}
