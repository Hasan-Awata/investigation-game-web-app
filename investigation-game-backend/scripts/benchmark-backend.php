<?php

declare(strict_types=1);

use App\Models\GameCase;
use App\Models\User;
use App\Services\GameRoomService;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Contracts\Http\Kernel as HttpKernel;
use Illuminate\Http\Request;

$started = hrtime(true);
foreach ([
    'APP_ENV' => 'testing',
    'APP_DEBUG' => 'false',
    'DB_CONNECTION' => 'sqlite',
    'DB_DATABASE' => ':memory:',
    'DB_URL' => '',
    'CACHE_STORE' => 'array',
    'SESSION_DRIVER' => 'array',
    'QUEUE_CONNECTION' => 'sync',
    'BROADCAST_CONNECTION' => 'null',
    'LOG_CHANNEL' => 'stderr',
    'MAIL_MAILER' => 'array',
    'BCRYPT_ROUNDS' => '4',
    'SANCTUM_EXPIRATION' => '60',
    'APP_KEY' => 'base64:'.base64_encode(random_bytes(32)),
] as $key => $value) {
    $_SERVER[$key] = $_ENV[$key] = $value;
    putenv("$key=$value");
}

require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
if ($app->configurationIsCached()) {
    throw new RuntimeException('Run the benchmark with uncached application configuration.');
}
$console = $app->make(ConsoleKernel::class);
$console->bootstrap();
$db = $app['db']->connection();
if (! $app->environment('testing') || $db->getDriverName() !== 'sqlite' || $db->getDatabaseName() !== ':memory:') {
    throw new RuntimeException('The benchmark requires an in-memory SQLite connection.');
}
if ($console->call('migrate', ['--force' => true]) !== 0) {
    throw new RuntimeException('Could not build the synthetic schema.');
}
$bootMs = (hrtime(true) - $started) / 1e6;

$admin = User::factory()->create(['name' => 'Fixture Admin', 'username' => 'benchmark', 'email' => 'bench@example.test']);
$admin->is_admin = true;
$admin->save();
$token = $admin->createToken('performance-fixture');
$grant = bin2hex(random_bytes(32));
$db->table('admin_grants')->insert([
    'token_id' => $token->accessToken->id,
    'digest' => hash('sha256', $grant),
    'expires_at' => now()->addMinutes(15),
]);

$makeCase = function (int $sequence): GameCase {
    $case = GameCase::create([
        'title' => "Synthetic $sequence",
        'story' => str_repeat('Fixture ', 125),
        'XP_on_solve' => 10,
        'is_published' => true,
    ]);
    $zone = $case->zones()->create(['title' => 'Zone', 'order_index' => 1]);
    foreach (range(1, 2) as $levelIndex) {
        $level = $zone->levels()->create([
            'title' => "Level $levelIndex", 'details' => str_repeat('Details ', 12),
            'order_index' => $levelIndex, 'is_initial' => true, 'presentation_type' => 'interrogation',
        ]);
        foreach (range(1, 3) as $questionIndex) {
            $question = $level->questions()->create(['text' => "Question $questionIndex", 'order_index' => $questionIndex]);
            foreach (range(1, 3) as $choiceIndex) {
                $question->choices()->create(['text' => "Choice $choiceIndex"]);
            }
        }
    }

    return $case;
};

$request = function (string $path, string $method = 'GET', array $input = [], int $expected = 200) use ($app, $db, $token, $grant): array {
    $app['auth']->forgetGuards();
    $request = Request::create($path, $method, $input, server: [
        'HTTP_ACCEPT' => 'application/json',
        'HTTP_AUTHORIZATION' => 'Bearer '.$token->plainTextToken,
        'HTTP_X_ADMIN_GRANT' => $grant,
    ]);
    $db->flushQueryLog();
    $db->enableQueryLog();
    memory_reset_peak_usage();
    $memory = memory_get_usage();
    $start = hrtime(true);
    try {
        $response = $app->make(HttpKernel::class)->handle($request);
        $ms = (hrtime(true) - $start) / 1e6;
        $peak = memory_get_peak_usage() - $memory;
        $queries = $db->getQueryLog();
    } finally {
        $db->disableQueryLog();
        $db->flushQueryLog();
    }
    if ($response->getStatusCode() !== $expected) {
        throw new RuntimeException("Synthetic request returned HTTP {$response->getStatusCode()}.");
    }

    return [
        'ms' => $ms,
        'queries' => count($queries),
        'voter_queries' => count(array_filter($queries, fn ($query) => str_contains($query['query'], 'encounter_question_voters'))),
        'bytes' => strlen($response->getContent()),
        'peak_delta_bytes' => $peak,
        'cursor' => json_decode($response->getContent(), true, flags: JSON_THROW_ON_ERROR)['next_cursor'] ?? null,
    ];
};

$measure = function (string $path, string $fixture, bool $traverse = false) use ($request): void {
    $runs = [];
    $first = null;
    for ($i = 0; $i <= 25; $i++) {
        $row = $request($path);
        $first ??= $row['ms'];
        if ($i > 0) {
            $runs[] = $row['ms'];
        }
    }
    sort($runs);
    $stats = [
        'path' => $path, 'fixture' => $fixture,
        'first_ms' => round($first, 2), 'warm_median_ms' => round($runs[12], 2),
        'warm_p95_ms' => round($runs[23], 2),
        'first_page_queries' => $row['queries'], 'voter_queries' => $row['voter_queries'],
        'first_page_bytes' => $row['bytes'], 'warm_peak_delta_bytes' => $row['peak_delta_bytes'],
    ];
    if ($traverse) {
        $pages = 1;
        $bytes = $row['bytes'];
        $queries = $row['queries'];
        while ($row['cursor'] !== null && $pages < 100) {
            $row = $request($path.'?'.http_build_query(['cursor' => $row['cursor']]));
            $pages++;
            $bytes += $row['bytes'];
            $queries += $row['queries'];
        }
        $stats += ['pages' => $pages, 'traversal_bytes' => $bytes, 'traversal_queries' => $queries];
    }
    echo json_encode($stats, JSON_THROW_ON_ERROR).PHP_EOL;
};

echo json_encode(['php' => PHP_VERSION, 'sqlite' => $db->selectOne('select sqlite_version() as version')->version, 'boot_and_migrate_ms' => round($bootMs, 2)], JSON_THROW_ON_ERROR).PHP_EOL;
$firstCase = $makeCase(1);
foreach (range(2, 100) as $i) {
    $makeCase($i);
    if ($i === 5 || $i === 100) {
        $measure('/api/cases', "$i cases", true);
        $measure('/api/admin/cases', "$i cases", true);
    }
}
$room = $app->make(GameRoomService::class)->createRoom($firstCase, $admin)->value;
$level = $firstCase->levels()->firstOrFail();
foreach (range(1, 30) as $i) {
    $room->encounterGroups()->create([
        'level_id' => $level->id, 'creator_user_id' => $admin->id,
        'status' => 'abandoned', 'abandoned_at' => now(),
    ]);
    if ($i === 1 || $i === 30) {
        $measure("/api/rooms/{$room->id}", "$i historical groups");
    }
}

$deep = GameCase::create(['title' => 'Deep synthetic case', 'story' => 'Synthetic', 'XP_on_solve' => 10, 'is_published' => true]);
$zone = $deep->zones()->create(['title' => 'Active zone', 'order_index' => 1]);
$interview = $zone->levels()->create([
    'title' => 'Interview', 'order_index' => 1, 'details' => 'Synthetic', 'is_initial' => true, 'presentation_type' => 'interrogation',
]);
$location = $zone->levels()->create([
    'title' => 'Location', 'order_index' => 2, 'details' => 'Synthetic', 'is_initial' => true, 'presentation_type' => 'location',
]);
$point = $location->questions()->create(['text' => 'Scene', 'order_index' => 1])
    ->choices()->create(['text' => '20,30 | Scene point']);
$history = [];
foreach (range(1, 31) as $i) {
    $question = $interview->questions()->create(['text' => "Interview question $i", 'order_index' => $i]);
    $choice = $question->choices()->create(['text' => "Answer $i"]);
    if ($history !== []) {
        $history[array_key_last($history)][1]->update(['outcomes' => ['next_question_id' => $question->id]]);
    }
    $history[] = [$question, $choice];
}
foreach (range(2, 5) as $z) {
    $zone = $deep->zones()->create(['title' => "Hidden zone $z", 'order_index' => $z]);
    foreach (range(1, 5) as $l) {
        $level = $zone->levels()->create([
            'title' => "Hidden level $l", 'details' => 'Synthetic', 'order_index' => $l,
            'presentation_type' => $l % 2 === 0 ? 'location' : 'interrogation',
        ]);
        foreach (range(1, 8) as $q) {
            $question = $level->questions()->create(['text' => "Hidden question $q", 'order_index' => $q]);
            foreach (range(1, 4) as $c) {
                $question->choices()->create(['text' => "Hidden choice $c"]);
            }
        }
    }
}
$create = $request('/api/rooms', 'POST', ['case_id' => $deep->id], 201);
$room = $app->make(GameRoomService::class)->createRoom($deep, $admin)->value;
$joinMs = [];
foreach (range(2, 8) as $i) {
    $player = User::factory()->create();
    $start = hrtime(true);
    if ($app->make(GameRoomService::class)->joinRoom($room->invite_code, $player)->isFailure()) {
        throw new RuntimeException('Could not add a synthetic participant.');
    }
    $joinMs[] = (hrtime(true) - $start) / 1e6;
}
$inspect = $request("/api/rooms/{$room->id}/inspect", 'POST', ['choice_id' => $point->id]);
foreach (array_slice($history, 0, 30) as [$question, $choice]) {
    $group = $room->encounterGroups()->create([
        'level_id' => $interview->id, 'creator_user_id' => $admin->id,
        'status' => 'abandoned', 'abandoned_at' => now(),
    ]);
    $room->questionResolutions()->create([
        'level_id' => $interview->id, 'question_id' => $question->id, 'choice_id' => $choice->id,
        'encounter_group_id' => $group->id, 'resolved_at' => now(),
    ]);
    $room->votes()->create([
        'question_id' => $question->id, 'choice_id' => $choice->id,
        'encounter_group_id' => $group->id, 'user_id' => $admin->id,
    ]);
}
$resume = $request("/api/rooms/{$room->id}/levels/{$interview->id}/start", 'POST', [], 201);
[$lastQuestion, $lastChoice] = $history[30];
$votePath = "/api/rooms/{$room->id}/questions/{$lastQuestion->id}/vote";
$vote = $request($votePath, 'POST', ['choice_id' => $lastChoice->id]);
$measure("/api/rooms/{$room->id}", 'deep case, 8 players, 30 resolved questions, one active vote');
$clear = $request($votePath, 'DELETE');
foreach (compact('create', 'inspect', 'resume', 'vote', 'clear') as $action => $stats) {
    unset($stats['cursor']);
    echo json_encode(['action' => $action, ...$stats], JSON_THROW_ON_ERROR).PHP_EOL;
}
sort($joinMs);
echo json_encode(['action' => 'join', 'fixture' => '7 distinct players', 'service_median_ms' => round($joinMs[3], 2)], JSON_THROW_ON_ERROR).PHP_EOL;
