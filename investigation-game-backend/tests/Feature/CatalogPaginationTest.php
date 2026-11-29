<?php

namespace Tests\Feature;

use App\Models\GameCase;
use App\Models\User;
use App\Services\GameRoomService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Feature\Admin\Concerns\ActsAsAdmin;
use Tests\TestCase;

class CatalogPaginationTest extends TestCase
{
    use ActsAsAdmin, RefreshDatabase;

    public function test_case_cursor_keeps_ties_and_missing_timestamps_without_repeating_or_skipping_rows(): void
    {
        $this->freezeTime();
        $player = User::factory()->create();
        $this->withToken($player->createToken('fixture')->plainTextToken);
        $published = [];
        foreach (range(1, 25) as $i) {
            $published[] = $this->makeCase("Case $i")->id;
        }
        DB::table('cases')->where('id', $published[0])->update(['created_at' => null]);
        $hidden = $this->makeCase('Hidden', false);

        $first = $this->getJson('/api/cases')->assertOk()->assertJsonCount(20, 'cases');
        $this->assertSame(array_reverse(array_slice($published, 5)), array_column($first->json('cases'), 'id'));

        $cursor = rawurlencode($first->json('next_cursor'));
        DB::table('cases')->where('id', $published[5])->delete();
        $this->makeCase('Added after first request');
        $second = $this->getJson("/api/cases?cursor=$cursor")->assertOk()->assertJsonPath('next_cursor', null);
        $this->assertSame(array_reverse(array_slice($published, 0, 5)), array_column($second->json('cases'), 'id'));
        $this->getJson('/api/cases?cursor=bad')->assertUnprocessable()->assertJsonValidationErrors('cursor');
        $this->getJson("/api/cases/{$hidden->id}")->assertNotFound();
        $this->getJson('/api/cases/'.str_repeat('9', 30))->assertNotFound();
        $this->getJson('/api/cases/'.$published[0])->assertOk()->assertJsonPath('case.id', $published[0]);

        $this->actingAsAdmin();
        $this->getJson("/api/admin/cases?cursor=$cursor")->assertUnprocessable()->assertJsonValidationErrors('cursor');
    }

    public function test_admin_child_pages_keep_the_case_boundary_and_grant_requirement(): void
    {
        $case = $this->makeCase('First case');
        $other = $this->makeCase('Other case');
        foreach (range(1, 23) as $i) {
            $case->zones()->create(['title' => "Zone $i", 'order_index' => 1]);
        }
        $other->zones()->create(['title' => 'Foreign zone', 'order_index' => 1]);
        $path = "/api/admin/cases/{$case->id}/zones";
        $this->getJson($path)->assertUnauthorized();
        $this->actingAsAdmin();
        $first = $this->getJson($path)->assertOk()->assertJsonCount(20, 'zones');
        $cursor = rawurlencode($first->json('next_cursor'));
        $this->getJson("$path?cursor=$cursor")->assertOk()->assertJsonCount(3, 'zones')
            ->assertJsonPath('next_cursor', null)->assertJsonMissing(['title' => 'Foreign zone']);
        $this->getJson("/api/admin/cases/{$other->id}/zones?cursor=$cursor")->assertUnprocessable()
            ->assertJsonValidationErrors('cursor');
    }

    public function test_room_snapshot_voter_query_count_is_independent_of_history(): void
    {
        $host = User::factory()->create();
        $this->withToken($host->createToken('fixture')->plainTextToken);
        $case = $this->makeCase('History');
        $zone = $case->zones()->create(['title' => 'Zone', 'order_index' => 1]);
        $level = $zone->levels()->create(['title' => 'Interview', 'details' => '', 'order_index' => 1, 'is_initial' => true]);
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;
        $countQueries = function (int $expectedGroups) use ($room): int {
            $this->app['auth']->forgetGuards();
            DB::flushQueryLog();
            DB::enableQueryLog();
            try {
                $this->getJson("/api/rooms/{$room->id}")->assertOk()->assertJsonCount($expectedGroups, 'room.encounter_groups');

                return collect(DB::getQueryLog())->filter(fn ($query) => str_contains($query['query'], 'encounter_question_voters'))->count();
            } finally {
                DB::disableQueryLog();
                DB::flushQueryLog();
            }
        };
        foreach (range(1, 30) as $i) {
            $room->encounterGroups()->create(['level_id' => $level->id, 'creator_user_id' => $host->id, 'status' => 'abandoned']);
            if ($i === 1 || $i === 30) {
                $this->assertSame(1, $countQueries($i));
            }
        }
    }

    public function test_price_agrees_between_catalog_and_detail_with_bounded_queries(): void
    {
        $player = User::factory()->create();
        $this->withToken($player->createToken('catalog')->plainTextToken);
        $case = $this->makeCase('Priced');
        $case->update(['price_usd_cents' => 350]);
        $this->getJson("/api/cases/{$case->id}")->assertOk()->assertJsonPath('case.price_usd_cents', 350);
        $draft = $this->makeCase('Draft', false);
        $this->getJson("/api/cases/{$draft->id}")->assertNotFound();
        $count = function (): int {
            $this->app['auth']->forgetGuards();
            DB::flushQueryLog();
            DB::enableQueryLog();
            try {
                $this->getJson('/api/cases')->assertOk()->assertJsonFragment(['price_usd_cents' => 350])
                    ->assertJsonMissing(['title' => 'Draft']);

                return count(DB::getQueryLog());
            } finally {
                DB::disableQueryLog();
            }
        };
        $initial = $count();
        foreach (range(1, 8) as $i) {
            $this->makeCase("Extra {$i}");
        }
        $this->assertSame($initial, $count());
    }

    private function makeCase(string $title, bool $published = true): GameCase
    {
        return GameCase::create(['title' => $title, 'story' => 'Synthetic', 'XP_on_solve' => 10, 'is_published' => $published]);
    }
}
