<?php

namespace Tests\Feature;

use App\Models\Character;
use App\Models\Evidence;
use App\Models\GameCase;
use App\Models\User;
use App\Models\Zone;
use App\Services\AssessmentService;
use App\Services\GameRoomService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class VerdictReplayTest extends TestCase
{
    use RefreshDatabase;

    public function test_replay_rewards_and_best_result_are_preserved(): void
    {
        $host = User::factory()->create(['username' => 'host']);
        $case = GameCase::create(['title' => 'Replay', 'story' => 'Story', 'XP_on_solve' => 100]);
        $zone = $case->zones()->create(['title' => 'Zone', 'order_index' => 1]);
        $zone->levels()->create(['title' => 'Station', 'details' => '', 'order_index' => 1, 'is_initial' => true, 'presentation_type' => 'location']);
        $this->character($zone, 'Witness');
        DB::table('case_user')->insert(['case_id' => $case->id, 'user_id' => $host->id, 'status' => 'failed_trust', 'created_at' => now(), 'updated_at' => now()]);
        $assessment = app(AssessmentService::class);
        $rooms = app(GameRoomService::class);
        $firstWin = $rooms->createRoom($case, $host)->value;
        $response = $assessment->evaluateFinalVerdict($firstWin, []);
        $this->assertSame(50, $host->fresh()->XP);
        $this->assertSame(50, $response->value['stats']['xp_awards'][$host->id]);
        $this->assertSame(50, $firstWin->fresh()->final_stats['xp_awards'][$host->id]);
        $replay = $rooms->createRoom($case, $host)->value;
        $response = $assessment->evaluateFinalVerdict($replay, []);
        $this->assertSame(0, $response->value['stats']['xp_awards'][$host->id]);
        $this->assertSame(0, $replay->fresh()->final_stats['xp_awards'][$host->id]);
        $this->assertSame(50, $host->fresh()->XP);
        $failed = $rooms->createRoom($case, $host)->value;
        DB::transaction(fn () => $assessment->deductManagementTrust($failed, 100, 'request'));
        $this->assertDatabaseHas('case_user', ['user_id' => $host->id, 'case_id' => $case->id, 'status' => 'solved_perfect']);
        $this->assertSame(50, $host->fresh()->XP);
    }

    public function test_replaying_a_wrong_verdict_does_not_deduct_trust_twice(): void
    {
        $host = User::factory()->create(['username' => 'verdict-host']);
        $case = GameCase::create(['title' => 'Verdict replay', 'story' => 'Story', 'XP_on_solve' => 100]);
        $zone = $case->zones()->create(['title' => 'Zone', 'order_index' => 1]);
        $zone->levels()->create(['title' => 'Station', 'details' => '', 'order_index' => 1, 'is_initial' => true]);
        $innocent = $this->character($zone, 'Innocent');
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;
        $payload = [
            'attempt_id' => '86cbcdcc-11c2-4dfa-92ce-ce9e618b39d8',
            'guilty_character_ids' => [$innocent->id],
        ];

        $this->actingAs($host);
        $path = "/api/rooms/{$room->id}/suspects/submit";
        $first = $this->postJson($path, $payload)->assertOk()
            ->assertJsonPath('management_trust', 75)->assertJsonPath('update.room_revision', 1);
        $this->postJson($path, $payload)->assertOk()->assertExactJson($first->json());
        $this->assertSame(75, $room->fresh()->management_trust);
        $this->assertSame(1, $room->fresh()->room_revision);

        $payload['attempt_id'] = '64dd00a1-5198-49c3-acba-ec04fac45276';
        $this->postJson($path, $payload)->assertOk()
            ->assertJsonPath('management_trust', 50)->assertJsonPath('update.room_revision', 2);
    }

    public static function outcomes(): array
    {
        return array_map(fn ($outcome) => [$outcome], ['perfect', 'no_crime', 'partial', 'no_proof', 'incomplete', 'verdict_trust_depleted', 'no_crime_trust_depleted']);
    }

    #[DataProvider('outcomes')]
    public function test_terminal_outcomes_preserve_results_and_award_participants(string $outcome): void
    {
        $host = User::factory()->create(['username' => 'host']);
        $other = User::factory()->create(['username' => 'other']);
        $case = GameCase::create(['title' => 'Verdict', 'story' => 'Story', 'XP_on_solve' => 100, 'is_published' => true]);
        $zone = $case->zones()->create(['title' => 'Zone', 'order_index' => 1]);
        $closedZone = $case->zones()->create(['title' => 'Closed', 'order_index' => 2]);
        $guilty = $this->character($outcome === 'incomplete' ? $closedZone : $zone, 'Guilty', ! in_array($outcome, ['no_crime', 'no_crime_trust_depleted'], true));
        $innocent = $this->character($zone, 'Innocent');
        $this->character($closedZone, 'Second innocent');
        if ($outcome === 'no_proof') {
            Evidence::create(['case_id' => $case->id, 'title' => 'Missing proof', 'evidence_type' => 'document', 'is_vital_for_conviction' => true]);
        }
        $level = $zone->levels()->create(['title' => 'Station', 'details' => 'Details', 'order_index' => 1, 'is_initial' => true]);
        $point = $level->questions()->create(['text' => 'Station entrance'])->choices()->create(['text' => '30,40 | Steps']);
        $rooms = app(GameRoomService::class);
        $room = $rooms->createRoom($case, $host)->value;
        $rooms->joinRoom($room->invite_code, $other);
        $unrelatedPlayer = User::factory()->create(['username' => 'unrelated']);
        $unrelatedRoom = $rooms->createRoom($case, $unrelatedPlayer)->value;
        $unrelatedState = $unrelatedRoom->fresh()->getAttributes();
        if (in_array($outcome, ['verdict_trust_depleted', 'no_crime_trust_depleted'], true)) {
            $room->update(['management_trust' => 25]);
        }
        $submitted = match ($outcome) {
            'perfect' => [$guilty->id],
            'partial' => [$guilty->id, $innocent->id],
            'no_crime_trust_depleted' => [$innocent->id],
            default => [],
        };
        $this->actingAs($host)->postJson("/api/rooms/{$room->id}/suspects/submit", ['guilty_character_ids' => $submitted])->assertOk();
        $expectedXp = match ($outcome) {
            'perfect', 'no_crime' => 100, 'partial' => 50, default => 0
        };
        $this->assertSame($expectedXp, $room->fresh()->final_stats['xp_gained']);
        foreach ([$host, $other] as $player) {
            $this->assertSame($expectedXp, $player->fresh()->XP);
        }
        $snapshot = $room->fresh()->getAttributes();
        $history = DB::table('case_user')->orderBy('id')->get()->toJson();
        $this->assertTrue(app(AssessmentService::class)->evaluateFinalVerdict($room, [])->isFailure());
        $this->assertSame($snapshot, $room->fresh()->getAttributes());
        $this->assertSame($history, DB::table('case_user')->orderBy('id')->get()->toJson());
        $this->assertSame($unrelatedState, $unrelatedRoom->fresh()->getAttributes());
        $newRoom = $rooms->createRoom($case, $host)->value;
        $rooms->joinRoom($newRoom->invite_code, $other);
        $this->postJson("/api/rooms/{$newRoom->id}/inspect", ['choice_id' => $point->id])->assertOk();
        $this->assertSame(2, $newRoom->users()->count());
    }

    private function character(Zone $zone, string $name, bool $isGuilty = false): Character
    {
        return $zone->characters()->create([
            'case_id' => $zone->case_id,
            'name' => $name,
            'statement' => 'I waited by the station.',
            'is_guilty' => $isGuilty,
        ]);
    }
}
