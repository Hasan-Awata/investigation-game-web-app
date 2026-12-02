<?php

namespace Tests\Feature\Admin;

use App\Models\Choice;
use App\Models\GameCase;
use App\Models\Level;
use App\Models\Question;
use App\Models\User;
use App\Models\Zone;
use App\Services\EncounterGroupService;
use App\Services\GameRoomService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Queue;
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
            'presentation_type' => 'interrogation',
        ]);

        $this->question = Question::create([
            'level_id' => $this->level->id,
            'text' => 'Initial question?',
        ]);
    }

    public function test_editing_a_question_preserves_choice_ids_and_their_requirement_references(): void
    {
        $choiceA = Choice::create(['question_id' => $this->question->id, 'text' => 'Choice A']);
        $choiceB = Choice::create([
            'question_id' => $this->question->id,
            'text' => 'Choice B',
            'requirements' => ['required_choices' => [$choiceA->id]],
        ]);
        $choiceRemoved = Choice::create(['question_id' => $this->question->id, 'text' => 'Remove me']);

        $this->putJson("/api/admin/questions/{$this->question->id}", [
            'level_id' => $this->level->id,
            'text' => 'Updated question?',
            'store_locally' => false,
            'choices' => [
                ['id' => $choiceA->id, 'text' => 'Choice A (edited)'],
                ['id' => $choiceB->id, 'text' => 'Choice B', 'requirements' => ['required_choices' => [$choiceA->id]]],
                ['text' => 'Brand new choice'],
            ],
        ])->assertOk();

        // Existing ids are preserved and updated in place.
        $this->assertDatabaseHas('choices', ['id' => $choiceA->id, 'text' => 'Choice A (edited)']);
        $this->assertDatabaseHas('choices', ['id' => $choiceB->id, 'text' => 'Choice B']);

        // Removed choices are deleted; new choices are created.
        $this->assertDatabaseMissing('choices', ['id' => $choiceRemoved->id]);
        $this->assertSame(3, Choice::where('question_id', $this->question->id)->count());

        // The requirement still points at the same, stable choice id.
        $this->assertSame(
            [$choiceA->id],
            $choiceB->fresh()->requirements['required_choices']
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
                ['text' => 'No', 'outcomes' => ['feedback' => 'Denied', 'trust_loss' => 100]],
            ],
        ])->assertStatus(201);

        $questionId = $response->json('question.id');

        $this->assertSame(2, Choice::where('question_id', $questionId)->count());
        $this->assertDatabaseHas('choices', ['question_id' => $questionId, 'text' => 'Yes']);

        $no = Choice::where('question_id', $questionId)->where('text', 'No')->firstOrFail();
        $this->assertSame('Denied', $no->outcomes['feedback']);
        $this->assertSame(100, $no->outcomes['trust_loss']);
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
            ['requirements' => ['required_choices' => [9999]], 'field' => 'requirements.required_choices.0'],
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
            ['id' => $choice->id, 'text' => 'Cycle', 'outcomes' => ['next_question_id' => $neighbor->id]],
        ]])->assertUnprocessable()->assertJsonValidationErrors('choices.0.outcomes.next_question_id');
        $this->putJson($updatePath, $base + ['choices' => [
            ['id' => $choice->id, 'text' => 'First'],
            ['id' => (string) $choice->id, 'text' => 'Duplicate'],
        ]])->assertUnprocessable()->assertJsonValidationErrors('choices.1.id');
        $this->assertSame('Initial question?', $this->question->fresh()->text);
        $this->assertSame('Original', $this->question->choices()->sole()->text);
        $this->assertSame(2, $this->level->questions()->count());
    }

    public function test_question_edits_preserve_saved_links_and_pending_encounters(): void
    {
        Queue::fake();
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
        $encounters = app(EncounterGroupService::class);
        $group = $encounters->start($room, $this->level, $player)->value;
        $this->assertTrue($encounters->vote($room, $this->question, $answer->id, $player)->isSuccess);
        $deadline = $group->fresh()->finalizes_at->toISOString();
        $this->putJson($path, ['level_id' => $this->level->id, 'text' => 'Remove', 'store_locally' => true, 'choices' => []])
            ->assertUnprocessable()->assertJsonValidationErrors('choices');
        $image = UploadedFile::fake()->createWithContent('fixture.png', base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        ));
        $this->post($path, ['_method' => 'PUT', 'level_id' => $this->level->id, 'text' => 'Remove', 'store_locally' => '1', 'image' => $image],
            ['Accept' => 'application/json'])->assertUnprocessable()->assertJsonValidationErrors('choices');
        $this->deleteJson($path)->assertUnprocessable()->assertJsonValidationErrors('choices');
        $this->assertSame($deadline, $group->fresh()->finalizes_at->toISOString());
        $this->assertDatabaseHas('room_votes', ['room_id' => $room->id, 'choice_id' => $answer->id]);
        $this->assertSame('Answer', $answer->fresh()->text);
        $this->assertSame([], $disk->allFiles('case-media'));
    }
}
