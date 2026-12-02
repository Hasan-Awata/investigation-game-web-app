<?php

namespace Tests\Feature\Admin;

use App\Models\GameCase;
use App\Models\User;
use App\Services\GameRoomService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

class CaseContentOwnershipTest extends TestCase
{
    use ActsAsAdmin;
    use RefreshDatabase;

    public function test_admin_updates_cannot_move_content_to_another_case(): void
    {
        $disk = Storage::fake('local');
        $this->actingAsAdmin();
        $source = $this->createCase('Source');
        $destination = $this->createCase('Destination');
        $zone = $source->zones()->create(['title' => 'Source zone', 'order_index' => 1]);
        $otherZone = $destination->zones()->create(['title' => 'Destination zone', 'order_index' => 1]);
        $characterData = ['name' => 'Witness', 'statement' => 'I saw the door open.', 'is_guilty' => false, 'default_status' => 'available', 'store_locally' => true];
        $characterId = $this->postJson('/api/admin/characters', $characterData + ['case_id' => $source->id, 'zone_id' => $zone->id, 'image' => $this->image()])
            ->assertCreated()->json('character.id');
        $character = $source->characters()->findOrFail($characterId);
        $image = $character->getRawOriginal('img_url');
        $key = substr($image, strlen('/api/'));

        $levelData = ['title' => 'Scene', 'details' => 'Scene details', 'order_index' => 1, 'is_initial' => true, 'presentation_type' => 'location'];
        $level = $zone->levels()->create($levelData + ['img_url' => $image]);
        $otherLevel = $otherZone->levels()->create($levelData);
        $question = $level->questions()->create(['text' => 'Original question', 'img_url' => $image]);
        $evidenceData = ['title' => 'Photo', 'evidence_type' => 'image', 'is_initial' => true, 'is_vital_for_conviction' => false, 'store_locally' => true];
        $evidence = $source->evidences()->create(['title' => 'Photo', 'evidence_type' => 'image', 'metadata' => ['url' => $image]]);

        $this->putJson("/api/admin/characters/{$character->id}", $characterData + ['case_id' => $destination->id, 'zone_id' => $otherZone->id, 'image' => $this->image()])
            ->assertUnprocessable()->assertJsonValidationErrors('case_id');
        $this->putJson("/api/admin/evidences/{$evidence->id}", $evidenceData + ['case_id' => $destination->id])
            ->assertUnprocessable()->assertJsonValidationErrors('case_id');
        $this->putJson("/api/admin/zones/{$zone->id}", ['case_id' => $destination->id, 'title' => 'Moved', 'order_index' => 1])
            ->assertUnprocessable()->assertJsonValidationErrors('case_id');
        $this->putJson("/api/admin/levels/{$level->id}", $levelData + ['zone_id' => $otherZone->id, 'store_locally' => true])
            ->assertUnprocessable()->assertJsonValidationErrors('zone_id');
        $this->putJson("/api/admin/questions/{$question->id}", ['level_id' => $otherLevel->id, 'text' => 'Moved', 'store_locally' => true])
            ->assertUnprocessable()->assertJsonValidationErrors('level_id');

        $this->assertDatabaseHas('characters', ['id' => $character->id, 'case_id' => $source->id, 'img_url' => $image]);
        $this->assertDatabaseHas('zones', ['id' => $zone->id, 'case_id' => $source->id]);
        $this->assertDatabaseHas('levels', ['id' => $level->id, 'zone_id' => $zone->id, 'img_url' => $image]);
        $this->assertDatabaseHas('questions', ['id' => $question->id, 'level_id' => $level->id, 'img_url' => $image, 'text' => 'Original question']);
        $this->assertSame($source->id, $evidence->fresh()->case_id);
        $this->assertSame($image, $evidence->fresh()->metadata['url']);
        $this->assertSame([$key], $disk->allFiles('case-media'));

        $sameCaseZone = $source->zones()->create(['title' => 'Another source zone', 'order_index' => 2]);
        $sameCaseLevel = $sameCaseZone->levels()->create($levelData);
        $this->putJson("/api/admin/levels/{$level->id}", $levelData + ['zone_id' => $sameCaseZone->id, 'store_locally' => true])
            ->assertOk();
        $this->putJson("/api/admin/questions/{$question->id}", ['level_id' => $sameCaseLevel->id, 'text' => 'Moved within case', 'store_locally' => true])
            ->assertOk();
        $this->putJson("/api/admin/characters/{$character->id}", $characterData + ['case_id' => $source->id, 'zone_id' => $sameCaseZone->id])
            ->assertOk();
        $this->assertSame($image, $character->refresh()->getRawOriginal('img_url'));
        $this->assertDatabaseHas('levels', ['id' => $level->id, 'zone_id' => $sameCaseZone->id, 'img_url' => $image]);
        $this->assertDatabaseHas('questions', ['id' => $question->id, 'level_id' => $sameCaseLevel->id, 'img_url' => $image]);

        $destinationCharacter = $this->postJson('/api/admin/characters', $characterData + ['case_id' => $destination->id, 'zone_id' => $otherZone->id, 'image' => $this->image()])
            ->assertCreated()->json('character.id');
        $destinationImage = $destination->characters()->findOrFail($destinationCharacter)->getRawOriginal('img_url');
        $this->assertStringStartsWith("/api/case-media/{$destination->id}/", $destinationImage);

        $player = User::factory()->create();
        $rooms = app(GameRoomService::class);
        $sourceRoom = $rooms->createRoom($source, $player)->value;
        $destinationRoom = $rooms->createRoom($destination, $player)->value;
        $this->app['auth']->forgetGuards();
        $this->withToken($player->createToken('player-test')->plainTextToken);
        $this->get("{$image}?room={$sourceRoom->id}")->assertOk();
        $this->get("{$destinationImage}?room={$destinationRoom->id}")->assertOk();
        $this->getJson("{$image}?room={$destinationRoom->id}")->assertNotFound();
        $this->getJson("{$destinationImage}?room={$sourceRoom->id}")->assertNotFound();
    }

    public function test_character_portrait_requires_a_discovered_zone_and_current_membership(): void
    {
        Storage::fake('local');
        $this->actingAsAdmin();
        $case = $this->createCase('Portrait');
        $zone = $case->zones()->create(['title' => 'Archive', 'order_index' => 1]);
        $level = $zone->levels()->create(['title' => 'Office', 'details' => '', 'order_index' => 1, 'is_initial' => false]);
        $id = $this->postJson('/api/admin/characters', [
            'case_id' => $case->id, 'zone_id' => $zone->id, 'name' => 'Clerk', 'statement' => 'I signed the ledger.',
            'is_guilty' => false, 'default_status' => 'available', 'store_locally' => true, 'image' => $this->image(),
        ])->assertCreated()->json('character.id');
        $image = $case->characters()->findOrFail($id)->getRawOriginal('img_url');
        $host = User::factory()->create();
        $member = User::factory()->create();
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;
        $membership = $room->users()->create(['user_id' => $member->id, 'role' => 'participant', 'joined_at' => now()]);
        $this->app['auth']->forgetGuards();
        $this->withToken($member->createToken('portrait-test')->plainTextToken);

        $path = "{$image}?room={$room->id}";
        $this->get($path)->assertNotFound();
        $room->unlockedLevels()->attach($level->id);
        $this->get($path)->assertOk()
            ->assertHeader('Content-Type', 'image/png')
            ->assertHeader('X-Content-Type-Options', 'nosniff')
            ->assertHeader('Cache-Control', 'no-store, private');
        $membership->delete();
        $this->get($path)->assertNotFound();
    }

    private function createCase(string $title): GameCase
    {
        return GameCase::create(['title' => $title, 'story' => 'Fixture', 'XP_on_solve' => 10]);
    }

    private function image(): UploadedFile
    {
        return UploadedFile::fake()->createWithContent('fixture.png', base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        ));
    }
}
