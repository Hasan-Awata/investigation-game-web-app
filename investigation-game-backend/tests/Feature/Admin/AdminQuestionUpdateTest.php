<?php

namespace Tests\Feature\Admin;

use App\Models\Choice;
use App\Models\GameCase;
use App\Models\Level;
use App\Models\Question;
use App\Models\User;
use App\Models\Zone;
use App\Services\GameRoomService;
use App\Services\LocationInspectionService;
use App\Services\MediaService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

class AdminQuestionUpdateTest extends TestCase
{
    use ActsAsAdmin;
    use RefreshDatabase;

    private Level $level;

    private Question $question;

    protected function setUp(): void
    {
        parent::setUp();

        $this->actingAsAdmin();

        $case = GameCase::create([
            'title' => 'Question Case',
            'story' => 'Story',
            'XP_on_solve' => 100,
        ]);

        $zone = Zone::create(['case_id' => $case->id, 'title' => 'Zone', 'order_index' => 1]);

        $this->level = Level::create([
            'zone_id' => $zone->id,
            'title' => 'Level',
            'details' => 'Details',
            'order_index' => 1,
            'is_initial' => true,
            'presentation_type' => 'location',
        ]);

        $this->question = Question::create([
            'level_id' => $this->level->id,
            'text' => 'Initial question?',
        ]);
    }

    public function test_editing_a_question_preserves_choice_ids_and_evidence_requirements(): void
    {
        $choiceA = Choice::create(['question_id' => $this->question->id, 'text' => 'Choice A']);
        $evidence = $this->level->zone->gameCase->evidences()->create(['title' => 'Proof', 'evidence_type' => 'document']);
        $choiceB = Choice::create([
            'question_id' => $this->question->id,
            'text' => 'Choice B',
            'requirements' => ['required_evidence' => [$evidence->id]],
        ]);
        $choiceRemoved = Choice::create(['question_id' => $this->question->id, 'text' => 'Remove me']);

        $this->putJson("/api/admin/questions/{$this->question->id}", [
            'level_id' => $this->level->id,
            'text' => 'Updated question?',
            'store_locally' => false,
            'choices' => [
                ['id' => $choiceA->id, 'text' => 'Choice A (edited)'],
                ['id' => $choiceB->id, 'text' => 'Choice B', 'requirements' => ['required_evidence' => [$evidence->id]]],
                ['text' => 'Brand new choice'],
            ],
        ])->assertOk();

        // Existing ids are preserved and updated in place.
        $this->assertDatabaseHas('choices', ['id' => $choiceA->id, 'text' => 'Choice A (edited)']);
        $this->assertDatabaseHas('choices', ['id' => $choiceB->id, 'text' => 'Choice B']);

        // Removed choices are deleted; new choices are created.
        $this->assertDatabaseMissing('choices', ['id' => $choiceRemoved->id]);
        $this->assertSame(3, Choice::where('question_id', $this->question->id)->count());

        // The edited choice still requires the same evidence.
        $this->assertSame(
            [$evidence->id],
            $choiceB->fresh()->requirements['required_evidence']
        );
    }

    public function test_creating_a_question_persists_its_choices(): void
    {
        $response = $this->postJson('/api/admin/questions', [
            'level_id' => $this->level->id,
            'text' => 'New node',
            'store_locally' => false,
            'choices' => [
                ['text' => 'Yes'],
                ['text' => 'No', 'outcomes' => ['feedback' => 'Denied']],
            ],
        ])->assertStatus(201);

        $questionId = $response->json('question.id');

        $this->assertSame(2, Choice::where('question_id', $questionId)->count());
        $this->assertDatabaseHas('choices', ['question_id' => $questionId, 'text' => 'Yes']);

        $no = Choice::where('question_id', $questionId)->where('text', 'No')->firstOrFail();
        $this->assertSame('Denied', $no->outcomes['feedback']);
    }

    public function test_level_writes_accept_only_location_and_the_database_defaults_to_location(): void
    {
        $attributes = [
            'zone_id' => $this->level->zone_id, 'title' => 'Warehouse', 'details' => 'Details',
            'order_index' => 2, 'is_initial' => true,
        ];
        $defaulted = Level::create($attributes)->refresh();
        $this->assertSame('location', $defaulted->presentation_type->value);

        $payload = $attributes + ['presentation_type' => 'interrogation', 'store_locally' => true];
        $this->postJson('/api/admin/levels', $payload)->assertUnprocessable()
            ->assertJsonValidationErrors('presentation_type');
        $this->putJson("/api/admin/levels/{$defaulted->id}", $payload)->assertUnprocessable()
            ->assertJsonValidationErrors('presentation_type');
        $this->assertDatabaseCount('levels', 2);
        $this->assertSame('location', $defaulted->refresh()->presentation_type->value);
    }

    public function test_a_pending_culprit_keeps_a_usable_reveal_when_choices_are_updated(): void
    {
        $case = $this->level->zone->gameCase;
        $culprit = $case->characters()->create([
            'zone_id' => $this->level->zone_id, 'name' => 'Culprit', 'statement' => 'Statement', 'is_guilty' => true,
        ]);
        $reveal = ['character_updates' => [['id' => $culprit->id, 'is_unlocked' => true]]];
        $choice = $this->question->choices()->create(['text' => 'Reveal', 'outcomes' => $reveal]);
        $room = app(GameRoomService::class)->createRoom($case, User::factory()->create())->value;
        $url = "/api/admin/questions/{$this->question->id}";
        $payload = ['level_id' => $this->level->id, 'text' => 'Updated', 'store_locally' => false, 'choices' => [
            ['id' => $choice->id, 'text' => $choice->text],
        ]];

        $this->putJson($url, $payload)->assertUnprocessable()->assertJsonValidationErrors('choices');
        $this->assertSame($reveal, $choice->fresh()->outcomes);
        $this->assertDatabaseHas('room_characters', ['room_id' => $room->id, 'character_id' => $culprit->id, 'is_unlocked' => false]);

        $inspections = app(LocationInspectionService::class);
        $this->assertTrue($inspections->inspect($room, $choice->id, $room->host)->isSuccess);
        $this->assertSame([$culprit->id], $room->getUnlockedCharacterIds());

        $room = app(GameRoomService::class)->createRoom($case, User::factory()->create())->value;
        $this->putJson($url, [...$payload, 'choices' => [
            ...$payload['choices'], ['text' => 'Replacement', 'outcomes' => $reveal],
        ]])->assertOk();
        $replacement = $this->question->choices()->where('text', 'Replacement')->firstOrFail();
        $this->assertTrue($inspections->inspect($room, $replacement->id, $room->host)->isSuccess);
        $this->assertSame([$culprit->id], $room->getUnlockedCharacterIds());
    }

    public function test_the_only_discovered_level_cannot_be_moved_or_deleted(): void
    {
        Storage::fake('local');
        $case = $this->level->zone->gameCase;
        $image = UploadedFile::fake()->createWithContent('portrait.png', base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        ));
        $portrait = app(MediaService::class)->store($image, $case->title, 'Characters', true, $case->id);
        $culprit = $case->characters()->create([
            'zone_id' => $this->level->zone_id, 'name' => 'Culprit', 'statement' => 'Statement', 'is_guilty' => true, 'img_url' => $portrait,
        ]);
        $otherZone = $case->zones()->create(['title' => 'Other zone', 'order_index' => 2]);
        $host = User::factory()->create();
        $rooms = app(GameRoomService::class);
        $room = $rooms->createRoom($case, $host)->value;
        $secondRoom = $rooms->createRoom($case, $host)->value;
        $url = "/api/admin/levels/{$this->level->id}";
        $payload = [
            'zone_id' => $otherZone->id, 'title' => 'Moved', 'details' => 'Details', 'order_index' => 1,
            'is_initial' => true, 'presentation_type' => 'location', 'store_locally' => true,
        ];

        $this->assertSame([$culprit->id], $room->getUnlockedCharacterIds());
        $files = Storage::disk('local')->allFiles();
        $replacement = UploadedFile::fake()->createWithContent('replacement.png', base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
        ));
        $this->post($url, [...$payload, '_method' => 'PUT', 'image' => $replacement], ['Accept' => 'application/json'])
            ->assertUnprocessable()->assertJsonValidationErrors('zone_id');
        $this->deleteJson($url)->assertUnprocessable()->assertJsonValidationErrors('level_id');
        $this->assertSame($this->level->zone_id, $this->level->fresh()->zone_id);
        $this->assertSame([$culprit->id], $room->getUnlockedCharacterIds());
        $this->assertSame($files, Storage::disk('local')->allFiles());

        $alternative = $this->level->zone->levels()->create([
            'title' => 'Alternative', 'details' => 'Details', 'order_index' => 2, 'presentation_type' => 'location', 'is_initial' => false,
        ]);
        $this->putJson($url, $payload)->assertUnprocessable()->assertJsonValidationErrors('zone_id');
        $room->unlockedLevels()->attach($alternative->id);
        $this->putJson($url, $payload)->assertUnprocessable()->assertJsonValidationErrors('zone_id');
        $secondRoom->unlockedLevels()->attach($alternative->id);
        $this->putJson($url, $payload)->assertOk();
        $this->deleteJson($url)->assertOk();
        $this->assertSame([$culprit->id], $room->getUnlockedCharacterIds());

        $this->app['auth']->forgetGuards();
        $this->withToken($host->createToken('player')->plainTextToken);
        $roomUrl = "/api/rooms/{$room->id}";
        $this->getJson($roomUrl)->assertOk()->assertJsonPath('room.accumulated_characters.0.id', $culprit->id);
        $this->get("{$portrait}?room={$room->id}")->assertOk();
        $this->postJson("$roomUrl/suspects/submit", ['guilty_character_ids' => [$culprit->id]])
            ->assertOk()->assertJsonPath('status', 'success');
    }

    public function test_deleting_a_zone_cannot_remove_all_alternatives_together(): void
    {
        $case = $this->level->zone->gameCase;
        $culprit = $case->characters()->create([
            'zone_id' => $this->level->zone_id, 'name' => 'Culprit', 'statement' => 'Statement', 'is_guilty' => true,
        ]);
        $reveal = ['character_updates' => [['id' => $culprit->id, 'is_unlocked' => 1]]];
        $zone = $case->zones()->create(['title' => 'Source zone', 'order_index' => 2]);
        $sources = [];
        foreach ([1, 2] as $index) {
            $level = $zone->levels()->create([
                'title' => "Location $index", 'details' => 'Details', 'order_index' => $index, 'presentation_type' => 'location', 'is_initial' => false,
            ]);
            $question = $level->questions()->create(['text' => 'Investigate']);
            $sources[] = $question->choices()->create(['text' => '10,10|Check the records', 'outcomes' => $reveal]);
        }
        $room = app(GameRoomService::class)->createRoom($case, User::factory()->create())->value;
        $levelUrl = "/api/admin/levels/{$sources[0]->question->level_id}";
        $zoneUrl = "/api/admin/zones/{$zone->id}";
        $this->deleteJson($zoneUrl)->assertUnprocessable()->assertJsonValidationErrors('zone_id');
        $this->deleteJson($levelUrl)->assertOk();
        $this->deleteJson("/api/admin/levels/{$sources[1]->question->level_id}")->assertUnprocessable()->assertJsonValidationErrors('level_id');
        $this->assertDatabaseHas('choices', ['id' => $sources[1]->id]);

        $room->unlockedLevels()->attach($sources[1]->question->level_id);
        $inspection = app(LocationInspectionService::class)->inspect($room, $sources[1]->id, $room->host);
        $this->assertTrue($inspection->isSuccess);
        $this->assertSame([$culprit->id], $room->getUnlockedCharacterIds());
        $this->deleteJson($zoneUrl)->assertOk();
    }

    public function test_an_inspected_location_is_not_a_usable_alternative_for_that_room(): void
    {
        $case = $this->level->zone->gameCase;
        $culprit = $case->characters()->create([
            'zone_id' => $this->level->zone_id, 'name' => 'Culprit', 'statement' => 'Statement', 'is_guilty' => true,
        ]);
        $reveal = ['character_updates' => [['id' => $culprit->id, 'is_unlocked' => '1']]];
        $this->question->choices()->create(['text' => 'Reveal', 'outcomes' => $reveal]);
        $location = $this->level->zone->levels()->create([
            'title' => 'Location', 'details' => 'Details', 'order_index' => 2, 'is_initial' => true, 'presentation_type' => 'location',
        ]);
        $question = $location->questions()->create(['text' => 'Search']);
        $point = $question->choices()->create(['text' => '20,20|Look at the records']);
        $service = app(GameRoomService::class);
        $room = $service->createRoom($case, User::factory()->create())->value;
        $otherRoom = $service->createRoom($case, User::factory()->create())->value;
        $inspections = app(LocationInspectionService::class);
        $this->assertTrue($inspections->inspect($room, $point->id, $room->host)->isSuccess);
        $this->putJson("/api/admin/questions/{$question->id}", [
            'level_id' => $location->id, 'text' => $question->text, 'store_locally' => false,
            'choices' => [['id' => $point->id, 'text' => $point->text, 'outcomes' => $reveal]],
        ])->assertOk();
        $this->assertTrue($inspections->inspect($otherRoom, $point->id, $otherRoom->host)->isSuccess);
        $this->assertSame([$culprit->id], $otherRoom->getUnlockedCharacterIds());

        $url = "/api/admin/questions/{$this->question->id}";
        $this->deleteJson($url)->assertUnprocessable()->assertJsonValidationErrors('choices');
        $room->update(['status' => 'failed']);
        $this->deleteJson($url)->assertOk();
    }

    public function test_character_reveal_and_deceased_outcomes_are_independent(): void
    {
        $character = $this->level->zone->gameCase->characters()->create([
            'zone_id' => $this->level->zone_id,
            'name' => 'Witness',
            'statement' => 'I heard the bell.',
        ]);
        $id = $character->id;
        $payload = [
            'level_id' => $this->level->id,
            'text' => 'Ask about the witness',
            'store_locally' => false,
        ];
        $choice = fn (string $text, array $update) => [
            'text' => $text,
            'outcomes' => ['character_updates' => [['id' => $id, ...$update]]],
        ];

        foreach ([false, 0, '0'] as $hidden) {
            $this->postJson('/api/admin/questions', [
                ...$payload, 'choices' => [$choice('Hide', ['is_unlocked' => $hidden])],
            ])->assertUnprocessable()
                ->assertJsonValidationErrors('choices.0.outcomes.character_updates.0.is_unlocked');
        }

        $this->postJson('/api/admin/questions', [
            ...$payload,
            'choices' => [
                $choice('Report', ['status' => 'deceased']),
                $choice('Reveal', ['is_unlocked' => '1']),
                $choice('Reveal and report', ['is_unlocked' => 1, 'status' => 'deceased']),
            ],
        ])->assertCreated()
            ->assertJsonPath('question.choices.0.outcomes.character_updates.0', ['id' => $id, 'status' => 'deceased'])
            ->assertJsonPath('question.choices.1.outcomes.character_updates.0.is_unlocked', true)
            ->assertJsonPath('question.choices.2.outcomes.character_updates.0', ['id' => $id, 'is_unlocked' => true, 'status' => 'deceased']);
    }

    public function test_location_point_unlocks_survive_question_creation_and_unrelated_edits(): void
    {
        $location = Level::create([
            'zone_id' => $this->level->zone_id,
            'title' => 'Crime scene',
            'details' => 'Details',
            'order_index' => 2,
            'presentation_type' => 'location',
        ]);
        $point = $location->questions()->create(['text' => 'Scene'])
            ->choices()->create(['text' => '10,20 | Desk']);
        $payload = [
            'level_id' => $this->level->id,
            'text' => 'Follow this lead',
            'store_locally' => '0',
            'choices' => [['text' => 'Search the desk', 'outcomes' => ['unlock_location_points' => [$point->id]]]],
        ];

        $response = $this->postJson('/api/admin/questions', $payload)->assertCreated();
        $question = Question::findOrFail($response->json('question.id'));
        $choice = $question->choices()->sole();
        $this->assertSame([$point->id], $choice->outcomes['unlock_location_points']);

        $payload['text'] = 'Edited dialogue';
        $payload['choices'][0]['id'] = $choice->id;
        $this->putJson("/api/admin/questions/{$question->id}", $payload)->assertOk();

        $this->assertSame('Edited dialogue', $question->fresh()->text);
        $this->assertSame([$point->id], $choice->fresh()->outcomes['unlock_location_points']);
        $this->assertSame([$choice->id], $question->choices()->pluck('id')->all());
    }

    public function test_question_writes_reject_invalid_references_without_changing_saved_choices(): void
    {
        $choice = $this->question->choices()->create(['text' => 'Original']);
        $neighbor = $this->level->questions()->create(['text' => 'Neighbor']);
        $foreign = $neighbor->choices()->create(['text' => 'Neighbor choice', 'outcomes' => ['next_question_id' => $this->question->id]]);
        $otherLevel = $this->level->zone->levels()->create(['title' => 'Other level', 'details' => 'Fixture', 'order_index' => 2]);
        $other = $otherLevel->questions()->create(['text' => 'Other question']);
        $otherCase = GameCase::create(['title' => 'Other case', 'story' => 'Fixture', 'XP_on_solve' => 10]);
        $evidence = $otherCase->evidences()->create(['title' => 'Foreign evidence', 'evidence_type' => 'image']);
        $base = ['level_id' => $this->level->id, 'text' => 'Changed', 'store_locally' => true];
        $updatePath = "/api/admin/questions/{$this->question->id}";
        $invalid = [
            ['outcomes' => ['next_question_id' => $other->id], 'field' => 'outcomes.next_question_id'],
            ['outcomes' => ['unlock_evidence' => [$evidence->id]], 'field' => 'outcomes.unlock_evidence.0'],
            ['outcomes' => ['unlock_levels' => [9999]], 'field' => 'outcomes.unlock_levels.0'],
            ['outcomes' => ['character_updates' => [['id' => 9999, 'status' => 'available']]], 'field' => 'outcomes.character_updates.0.id'],
            ['requirements' => ['required_choices' => []], 'field' => 'requirements'],
            ['outcomes' => ['trust_loss' => 0], 'field' => 'outcomes'],
            ['id' => $foreign->id, 'field' => 'id'],
        ];
        foreach ($invalid as $row) {
            $field = $row['field'];
            unset($row['field']);
            $payload = $base + ['choices' => [$row + ['text' => 'Changed choice']]];
            $this->postJson('/api/admin/questions', $payload)->assertUnprocessable()->assertJsonValidationErrors("choices.0.$field");
            $this->putJson($updatePath, $payload)->assertUnprocessable()->assertJsonValidationErrors("choices.0.$field");
        }
        $this->putJson($updatePath, $base + ['choices' => [
            ['id' => $choice->id, 'text' => 'First'],
            ['id' => (string) $choice->id, 'text' => 'Duplicate'],
        ]])->assertUnprocessable()->assertJsonValidationErrors('choices.1.id');
        $this->assertSame('Initial question?', $this->question->fresh()->text);
        $this->assertSame('Original', $this->question->choices()->sole()->text);
        $this->assertSame(2, $this->level->questions()->count());
    }

    public function test_question_edits_preserve_saved_links_and_active_inspections(): void
    {
        $disk = Storage::fake('local');
        $answer = $this->question->choices()->create(['text' => 'Answer']);
        $other = $this->level->questions()->create(['text' => 'Neighbor', 'order_index' => 2]);
        $link = $other->choices()->create(['text' => 'Return', 'outcomes' => ['next_question_id' => $this->question->id]]);
        $to = $this->level->zone->levels()->create(['title' => 'Other level', 'details' => 'Fixture', 'order_index' => 2]);
        $path = "/api/admin/questions/{$this->question->id}";
        $this->putJson($path, ['level_id' => $to->id, 'text' => 'Move', 'store_locally' => true])
            ->assertUnprocessable()->assertJsonValidationErrors('level_id');
        $this->deleteJson($path)->assertUnprocessable()->assertJsonValidationErrors('choices');
        $link->delete();

        $player = User::factory()->create();
        $room = app(GameRoomService::class)->createRoom($this->level->zone->gameCase, $player)->value;
        $this->assertTrue(app(LocationInspectionService::class)->inspect($room, $answer->id, $player)->isSuccess);
        $this->putJson($path, ['level_id' => $this->level->id, 'text' => 'Remove', 'store_locally' => true, 'choices' => []])
            ->assertUnprocessable()->assertJsonValidationErrors('choices');
        $image = UploadedFile::fake()->createWithContent('fixture.png', base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        ));
        $this->post($path, ['_method' => 'PUT', 'level_id' => $this->level->id, 'text' => 'Remove', 'store_locally' => '1', 'image' => $image],
            ['Accept' => 'application/json'])->assertUnprocessable()->assertJsonValidationErrors('choices');
        $this->deleteJson($path)->assertUnprocessable()->assertJsonValidationErrors('choices');
        $this->assertDatabaseHas('room_inspections', ['room_id' => $room->id, 'choice_id' => $answer->id]);
        $this->assertSame('Answer', $answer->fresh()->text);
        $this->assertSame([], $disk->allFiles('case-media'));
    }
}
