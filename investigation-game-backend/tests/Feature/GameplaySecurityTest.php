<?php

namespace Tests\Feature;

use App\Enums\RoomStatus;
use App\Events\RoomUpdated;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\Level;
use App\Models\User;
use App\Services\AssessmentService;
use App\Services\GameRoomService;
use App\Services\LocationInspectionService;
use App\Services\RoomSubmissionAttempts;
use App\Support\Result;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Str;
use Tests\TestCase;

class GameplaySecurityTest extends TestCase
{
    use RefreshDatabase;

    public function test_removed_participants_cannot_replay_a_saved_submission_or_run_a_new_one(): void
    {
        [$room, $host] = $this->createRoom();
        $member = User::factory()->create();
        $rooms = app(GameRoomService::class);
        $rooms->joinRoom($room->invite_code, $member);
        $membershipId = $room->users()->where('user_id', $member->id)->firstOrFail()->id;

        $attempts = app(RoomSubmissionAttempts::class);
        $attemptId = (string) Str::uuid();
        $submit = fn () => Result::success(['status' => 'success']);
        $this->assertTrue($attempts->run($room, $member->id, 'request', $attemptId, [], $submit)->isSuccess);
        $this->assertNotNull($rooms->removeParticipant($room, $host, $membershipId));

        foreach ([$attemptId, null] as $id) {
            try {
                $attempts->run($room, $member->id, 'request', $id, [], fn () => $this->fail('The submission ran without membership.'));
                $this->fail('The removed participant could access the submission.');
            } catch (AuthorizationException $exception) {
                $this->assertSame('You are not a participant in this room.', $exception->getMessage());
            }
        }

        $this->assertDatabaseCount('room_submission_attempts', 1);
    }

    public function test_the_locked_room_state_controls_verdict_authority(): void
    {
        [$room, $host] = $this->createRoom();
        $newHost = User::factory()->create();
        app(GameRoomService::class)->joinRoom($room->invite_code, $newHost);
        GameRoom::whereKey($room->id)->update(['host_user_id' => $newHost->id]);

        $this->expectException(AuthorizationException::class);

        app(RoomSubmissionAttempts::class)->run(
            $room,
            $host->id,
            'verdict',
            null,
            [],
            fn () => $this->fail('The verdict ran without current host authority.'),
            requiresHost: true,
        );
    }

    public function test_a_verdict_using_unpossessed_items_leaves_an_incomplete_room_unchanged(): void
    {
        Event::fake([RoomUpdated::class]);
        [$room, $host, $case] = $this->createRoom();
        $vitalEvidence = $case->evidences()->create([
            'title' => 'Vital evidence',
            'evidence_type' => 'document',
            'is_vital_for_conviction' => true,
        ]);
        $location = $this->createLocation($case);
        $undiscoveredCharacter = $case->characters()->create([
            'zone_id' => $location->zone_id, 'name' => 'Undiscovered witness', 'statement' => 'I heard a car.',
        ]);
        $room->characters()->attach($undiscoveredCharacter->id, ['status' => 'available', 'is_unlocked' => true]);
        $discoveredLocation = $this->createLocation($case);
        $witness = $case->characters()->create([
            'zone_id' => $discoveredLocation->zone_id, 'name' => 'Witness', 'statement' => 'I found a note.',
        ]);
        $room->unlockedLevels()->attach($discoveredLocation->id);
        $room->characters()->attach($witness->id, ['status' => 'available', 'is_unlocked' => true]);
        $assessment = app(AssessmentService::class);

        $this->assertTrue($assessment->evaluateFinalVerdict($room, [$undiscoveredCharacter->id])->isFailure());
        $this->assertTrue($assessment->evaluateFinalVerdict($room, [], [$vitalEvidence->id])->isFailure());
        $this->assertSame(RoomStatus::Active, $room->fresh()->status);
        $this->assertSame(100, $room->fresh()->management_trust);
        $this->assertNull($room->fresh()->final_stats);
        $this->assertSame(0, $host->fresh()->XP);
        $this->assertDatabaseEmpty('case_user');
        Event::assertNotDispatched(RoomUpdated::class);

        $this->assertTrue($assessment->evaluateFinalVerdict($room, [])->isSuccess);
        $this->assertSame(RoomStatus::Failed, $room->fresh()->status);
    }

    public function test_host_can_file_an_empty_guilty_list_only_after_a_character_is_discovered(): void
    {
        [$room, $host, $case] = $this->createRoom();
        $location = $this->createLocation($case);
        $witness = $case->characters()->create([
            'zone_id' => $location->zone_id, 'name' => 'Witness', 'statement' => 'I found a note.',
        ]);
        $room->characters()->attach($witness->id, ['status' => 'available', 'is_unlocked' => true]);
        $guest = User::factory()->create();
        app(GameRoomService::class)->joinRoom($room->invite_code, $guest);
        $path = "/api/rooms/{$room->id}/suspects/submit";
        $payload = ['attempt_id' => (string) Str::uuid(), 'guilty_character_ids' => []];

        $this->actingAs($host)->postJson($path, $payload)->assertUnprocessable()
            ->assertJsonPath('message', 'Discover at least one character before closing the case.');
        $this->assertSame(RoomStatus::Active, $room->fresh()->status);
        $this->assertSame(100, $room->fresh()->management_trust);
        $this->assertNull($room->fresh()->final_stats);
        $this->assertSame(0, $host->fresh()->XP);
        $this->assertDatabaseEmpty('case_user');
        $this->assertDatabaseEmpty('room_submission_attempts');

        $room->unlockedLevels()->attach($location->id);
        $this->actingAs($guest)->postJson($path, $payload)->assertForbidden();
        $verdict = $this->actingAs($host)->postJson($path, $payload)->assertOk()
            ->assertJsonPath('status', 'success');
        $this->postJson($path, $payload)->assertOk()->assertExactJson($verdict->json());
        $this->assertSame(RoomStatus::Solved, $room->fresh()->status);
        $this->assertSame(100, $host->fresh()->XP);
        $this->assertDatabaseCount('room_submission_attempts', 1);
    }

    public function test_verdict_counts_and_awards_treat_suspects_as_a_set(): void
    {
        [$room, $host, $case] = $this->createRoom();
        $location = $this->createLocation($case);
        $room->unlockedLevels()->attach($location->id);
        $dossier = ['zone_id' => $location->zone_id, 'statement' => 'I was at the station.'];
        $guilty = $case->characters()->create([...$dossier, 'name' => 'Guilty suspect', 'is_guilty' => true]);
        $innocent = $case->characters()->create([...$dossier, 'name' => 'Accused witness']);
        $case->characters()->create([...$dossier, 'name' => 'Other witness']);
        $room->characters()->attach([
            $guilty->id => ['status' => 'available', 'is_unlocked' => true],
            $innocent->id => ['status' => 'available', 'is_unlocked' => true],
        ]);

        $result = app(AssessmentService::class)->evaluateFinalVerdict(
            $room,
            [$guilty->id, (string) $guilty->id, $innocent->id, $innocent->id],
        );

        $this->assertTrue($result->isSuccess);
        $this->assertSame(RoomStatus::Solved, $room->fresh()->status);
        $this->assertSame(1, $room->fresh()->final_stats['suspects_caught']);
        $this->assertSame(1, $room->fresh()->final_stats['innocents_accused']);
        $this->assertSame(50, $host->fresh()->XP);
    }

    public function test_branch_inspections_require_the_opening_inspection_and_never_unlock_foreign_points(): void
    {
        Event::fake([RoomUpdated::class]);
        [$room, $host, $case] = $this->createRoom();
        $level = $this->createLocation($case);
        $foreign = $this->createLocation(GameCase::create(['title' => 'Other case', 'story' => 'Story', 'XP_on_solve' => 100]));
        $foreignPoint = $foreign->questions()->create(['text' => 'Other scene'])->choices()->create(['text' => 'Other point']);
        $first = $level->questions()->create(['text' => 'Entrance']);
        $branch = $level->questions()->create(['text' => 'Back room']);
        $opener = $first->choices()->create(['text' => 'Open door', 'outcomes' => ['next_question_id' => $branch->id]]);
        $proof = $case->evidences()->create(['title' => 'Proof', 'evidence_type' => 'document']);
        $branchPoint = $branch->choices()->create([
            'text' => 'Look inside',
            'outcomes' => ['unlock_evidence' => [$proof->id], 'unlock_location_points' => [$foreignPoint->id]],
        ]);
        $room->unlockedLevels()->attach($level->id);
        $inspections = app(LocationInspectionService::class);

        $this->assertTrue($inspections->inspect($room, $branchPoint->id, $host)->isFailure());
        $this->assertTrue($inspections->inspect($room, $opener->id, User::factory()->create())->isFailure());
        $this->assertDatabaseEmpty('room_inspections');
        $this->assertSame([], $room->getPossessedEvidenceIds());
        Event::assertNotDispatched(RoomUpdated::class);

        $this->assertTrue($inspections->inspect($room, $opener->id, $host)->isSuccess);
        $this->assertTrue($inspections->inspect($room, $branchPoint->id, $host)->isSuccess);
        $this->assertTrue($inspections->inspect($room, $branchPoint->id, $host)->value['duplicate']);
        $this->assertSame([$proof->id], $room->getPossessedEvidenceIds());
        $this->assertDatabaseCount('room_inspections', 2);
        $this->assertDatabaseEmpty('room_unlocked_location_points');
        Event::assertDispatchedTimes(RoomUpdated::class, 2);
        Event::assertDispatched(RoomUpdated::class, fn (RoomUpdated $event) => ! in_array($foreignPoint->id, $event->broadcastWith()['patch']->available_location_point_ids ?? []));
    }

    /** @return array{GameRoom, User, GameCase} */
    private function createRoom(): array
    {
        $host = User::factory()->create();
        $case = GameCase::create(['title' => 'Test case', 'story' => 'Story', 'XP_on_solve' => 100, 'is_published' => true]);
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;

        return [$room, $host, $case];
    }

    private function createLocation(GameCase $case): Level
    {
        return $case->zones()->create(['title' => 'Zone', 'order_index' => 1])->levels()->create([
            'title' => 'Location',
            'details' => 'Details',
            'order_index' => 1,
            'presentation_type' => 'location',
        ]);
    }
}
