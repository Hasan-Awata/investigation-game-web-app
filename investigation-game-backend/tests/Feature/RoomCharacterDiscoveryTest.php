<?php

namespace Tests\Feature;

use App\Events\RoomUpdated;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\User;
use App\Services\GameRoomService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Admin\Concerns\ImportsCaseBundles;
use Tests\Support\CaseBundleFactory;
use Tests\TestCase;

final class RoomCharacterDiscoveryTest extends TestCase
{
    use ImportsCaseBundles, RefreshDatabase;

    #[DataProvider('discoveryOrder')]
    public function test_both_discovery_orders_release_the_dossier_and_protect_its_media(bool $choiceFirst): void
    {
        $case = $this->importDiscoveryCase();
        $host = User::factory()->create();
        $guest = User::factory()->create();
        $hostToken = $host->createToken('host')->plainTextToken;
        $guestToken = $guest->createToken('guest')->plainTextToken;
        $witness = $case->characters()->where('name', 'Witness')->sole();
        $culprit = $case->characters()->where('name', 'Vault suspect')->sole();
        $guard = $case->characters()->where('name', 'Vault guard')->sole();
        $portrait = $culprit->getRawOriginal('img_url');
        $zone = $case->zones()->findOrFail($culprit->zone_id);
        $vaultLevelIds = $zone->levels()->orderBy('id')->pluck('id')->all();
        $choices = $case->levels()->where('levels.is_initial', true)->sole()->questions()->sole()->choices()->pluck('id', 'text');
        Event::fake([RoomUpdated::class]);

        $this->asPlayer($hostToken);
        $created = $this->postJson('/api/rooms', ['case_id' => $case->id])->assertCreated()
            ->assertJsonMissingPath('room.accumulated_characters')->assertDontSee($culprit->name);
        $room = GameRoom::findOrFail($created->json('room.id'));
        $url = "/api/rooms/{$room->id}";
        $media = "{$portrait}?room={$room->id}";
        $this->getJson("/api/cases/{$case->id}")->assertOk()
            ->assertJsonMissingPath('case.characters')->assertDontSee($culprit->name);
        $this->getJson($portrait)->assertNotFound();

        $this->asPlayer($guestToken);
        $this->postJson('/api/rooms/join', ['invite_code' => $room->invite_code])->assertOk()
            ->assertJsonMissingPath('room.accumulated_characters')->assertDontSee($culprit->name);
        $this->assertRoster($url, [$witness->id], $culprit->name);
        $this->getJson($media)->assertNotFound();

        $this->asPlayer($hostToken);
        $this->postJson("{$url}/inspect", ['choice_id' => $choices['10,10|Check records']])->assertOk();
        $this->assertDatabaseHas('room_characters', [
            'room_id' => $room->id, 'character_id' => $culprit->id, 'is_unlocked' => false, 'status' => 'deceased',
        ]);
        $status = Event::dispatched(RoomUpdated::class)->last()[0]->broadcastWith();
        $this->assertSame([['id' => $witness->id, 'zone_id' => $witness->zone_id, 'current_status' => 'fled']], $status['patch']->released_characters);

        $locateVault = $choices['40,40|Locate the vault'];
        if ($choiceFirst) {
            $reveal = $choices['20,20|Read the ledger'];
            $this->postJson("{$url}/inspect", ['choice_id' => $reveal])->assertOk()->assertJsonPath('duplicate', false);
            $this->postJson("{$url}/inspect", ['choice_id' => $reveal])->assertOk()->assertJsonPath('duplicate', true);
            Event::assertDispatchedTimes(RoomUpdated::class, 3);
            $hidden = Event::dispatched(RoomUpdated::class)->last()[0]->broadcastWith();
            $this->assertObjectNotHasProperty('released_characters', $hidden['patch']);
            $this->assertObjectNotHasProperty("dossier:{$culprit->id}", $hidden['content']['changed']);
            $this->assertDatabaseHas('room_characters', [
                'room_id' => $room->id, 'character_id' => $culprit->id, 'is_unlocked' => true, 'status' => 'deceased',
            ]);
            $this->assertRoster($url, [$witness->id], $culprit->name);
        } else {
            $this->postJson("{$url}/inspect", ['choice_id' => $locateVault])->assertOk();
            $this->assertRoster($url, [$witness->id, $guard->id], $culprit->name);
            $questionId = $zone->levels()->orderBy('id')->firstOrFail()->questions()->firstOrFail()->id;
            $this->getJson("{$url}/content?refs[]=question:{$questionId}")->assertOk()
                ->assertJsonPath('records.0.payload.text', 'Locked lead');
        }

        $this->getJson($media)->assertNotFound();
        $verdict = $this->postJson("{$url}/suspects/submit", ['guilty_character_ids' => [$culprit->id]])->assertUnprocessable();
        $this->postJson("{$url}/suspects/submit", ['guilty_character_ids' => [999999]])
            ->assertUnprocessable()->assertExactJson($verdict->json());
        $this->assertSame(100, $room->fresh()->management_trust);

        if ($choiceFirst) {
            $this->postJson("{$url}/inspect", ['choice_id' => $locateVault])->assertOk();
        } else {
            $this->postJson("{$url}/inspect", ['choice_id' => $choices['30,30|Check the list']])->assertOk();
        }

        $release = Event::dispatched(RoomUpdated::class)->last()[0]->broadcastWith();
        $this->assertObjectHasProperty("dossier:{$culprit->id}", $release['content']['changed']);
        $this->assertSame([$witness->id, $culprit->id, $guard->id], array_column($release['patch']->released_characters, 'id'));
        Event::assertDispatched(RoomUpdated::class, fn (RoomUpdated $event) => array_diff($vaultLevelIds, array_column($event->broadcastWith()['patch']->unlocked_levels ?? [], 'id')) === []
        );

        $eventCount = Event::dispatched(RoomUpdated::class)->count();
        $otherReveal = $choices[$choiceFirst ? '30,30|Check the list' : '20,20|Read the ledger'];
        $this->postJson("{$url}/inspect", ['choice_id' => $otherReveal])->assertOk();
        Event::assertDispatchedTimes(RoomUpdated::class, $eventCount + 1);
        $redundant = Event::dispatched(RoomUpdated::class)->last()[0]->broadcastWith();
        $this->assertObjectNotHasProperty('released_characters', $redundant['patch']);

        $this->asPlayer($guestToken);
        $snapshot = $this->getJson($url)->assertOk()->assertJsonMissingPath('room.characters')
            ->assertJsonMissingPath('room.unlocked_characters')->assertJsonMissingPath('room.game_case.characters');
        $roster = $snapshot->json('room.released_characters');
        $this->assertSame([$witness->id, $culprit->id, $guard->id], array_column($roster, 'id'));
        $this->assertSame(['id' => $culprit->id, 'zone_id' => $zone->id, 'current_status' => 'deceased'], $roster[1]);
        $this->getJson("{$url}/content?refs[]=dossier:{$culprit->id}")->assertOk()
            ->assertJsonPath('records.0.payload.statement', CaseBundleFactory::VAULT_STATEMENT)
            ->assertJsonPath('records.0.payload.background', 'Worked at the vault.')
            ->assertJsonMissingPath('records.0.payload.is_guilty');
        $download = $this->get($media)->assertOk()->assertHeader('Content-Type', 'image/png')
            ->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->assertStringContainsString('private', $download->headers->get('Cache-Control'));
        $this->assertStringContainsString('no-store', $download->headers->get('Cache-Control'));
        $solution = ['attempt_id' => (string) Str::uuid(), 'guilty_character_ids' => [$culprit->id, $guard->id]];
        $this->postJson("{$url}/suspects/submit", $solution)->assertForbidden();

        $this->asPlayer($hostToken);
        $attempt = ['attempt_id' => (string) Str::uuid(), 'guilty_character_ids' => []];
        $rejection = $this->postJson("{$url}/suspects/submit", $attempt)->assertOk()
            ->assertJsonPath('status', 'failed')->assertJsonPath('management_trust', 75)->assertDontSee($culprit->name);
        $this->postJson("{$url}/suspects/submit", $attempt)->assertOk()->assertExactJson($rejection->json());
        $this->assertSame(75, $room->fresh()->management_trust);
        $this->assertSame(0, $host->fresh()->XP);
        $membership = $room->users()->where('user_id', $guest->id)->sole();
        $this->deleteJson("{$url}/members/{$membership->id}")->assertOk();

        $this->asPlayer($guestToken);
        $this->getJson($url)->assertForbidden();
        $this->getJson($media)->assertNotFound();

        $this->asPlayer($hostToken);
        $win = $this->postJson("{$url}/suspects/submit", $solution)->assertOk()
            ->assertJsonPath('status', 'success')->assertJsonMissingPath('room.game_case.characters');
        $this->postJson("{$url}/suspects/submit", $solution)->assertOk()->assertExactJson($win->json());
        $this->assertSame((int) $case->XP_on_solve, (int) $host->fresh()->XP);
    }

    public static function discoveryOrder(): array
    {
        return [
            'ledger reveal before vault discovery' => [true],
            'vault discovery before list reveal' => [false],
        ];
    }

    public function test_earned_reveal_in_a_closed_zone_still_counts_as_an_undiscovered_culprit(): void
    {
        $case = $this->importDiscoveryCase();
        $host = User::factory()->create();
        $room = app(GameRoomService::class)->createRoom($case, $host)->value;
        $choice = $case->levels()->where('levels.is_initial', true)->sole()->questions()->sole()->choices()
            ->where('text', '20,20|Read the ledger')->sole();
        $this->asPlayer($host->createToken('host')->plainTextToken);
        $this->postJson("/api/rooms/{$room->id}/inspect", ['choice_id' => $choice->id])->assertOk();
        $this->postJson("/api/rooms/{$room->id}/suspects/submit", ['guilty_character_ids' => []])
            ->assertOk()->assertJsonPath('status', 'failed_final');
        $this->assertDatabaseHas('case_user', ['case_id' => $case->id, 'user_id' => $host->id, 'status' => 'failed_incomplete']);
        $this->assertSame(0, $host->fresh()->XP);
    }

    public function test_room_seeding_and_projection_do_not_query_per_character(): void
    {
        $case = $this->importDiscoveryCase();
        $scanRoom = function (int $rosterSize) use ($case): array {
            $host = User::factory()->create();
            $this->asPlayer($host->createToken('host')->plainTextToken);
            DB::enableQueryLog();
            try {
                DB::flushQueryLog();
                $room = app(GameRoomService::class)->createRoom($case, $host)->value;
                $seedQueries = DB::getQueryLog();
                DB::flushQueryLog();
                $this->getJson("/api/rooms/{$room->id}")->assertOk()->assertJsonCount($rosterSize, 'room.released_characters');
                $readQueries = DB::getQueryLog();
            } finally {
                DB::disableQueryLog();
                DB::flushQueryLog();
            }

            return [count($seedQueries), count($readQueries)];
        };
        $baseline = $scanRoom(1);
        $openZone = $case->zones()->where('order_index', 1)->sole();
        $closedZone = $case->zones()->whereKeyNot($openZone->id)->sole();
        foreach (range(1, 24) as $index) {
            foreach ([$openZone, $closedZone] as $zone) {
                $case->characters()->create(['zone_id' => $zone->id, 'name' => "Witness {$index}", 'statement' => 'I saw the delivery.']);
            }
        }
        $this->assertSame($baseline, $scanRoom(25));
    }

    private function asPlayer(string $token): void
    {
        $this->app['auth']->forgetGuards();
        $this->withToken($token);
    }

    private function assertRoster(string $url, array $releasedIds, string $hiddenName): void
    {
        $response = $this->getJson($url)->assertOk()->assertDontSee($hiddenName)->assertDontSee('I opened the vault');
        $this->assertSame($releasedIds, array_column($response->json('room.released_characters'), 'id'));
    }

    private function importDiscoveryCase(): GameCase
    {
        $bundle = CaseBundleFactory::roomCharacterDiscoveryBundle();
        try {
            $this->actingAsAdmin();

            return GameCase::findOrFail($this->importBundle($bundle)->assertCreated()->json('case_id'));
        } finally {
            unlink($bundle);
        }
    }
}
