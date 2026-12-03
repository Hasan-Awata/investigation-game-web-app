<?php

declare(strict_types=1);

require dirname(__DIR__, 2).'/vendor/autoload.php';
$app = require dirname(__DIR__, 2).'/bootstrap/app.php';
$app->useStoragePath(getenv('OPS_ROOT').'/storage');
$app->usePublicPath(getenv('OPS_ROOT').'/public');
$app->make(\Illuminate\Contracts\Console\Kernel::class)->bootstrap();

use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\User;
use App\Models\Zone;
use App\Services\GameRoomService;
use App\Services\LocationInspectionService;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

$mode = $argv[1];
if ($mode === 'init') {
    Artisan::call('migrate', ['--force' => true]);
    $player = User::factory()->create(['username' => 'ops_player', 'email' => 'ops@example.test']);
    $case = GameCase::create(['title' => 'Operations fixture', 'story' => 'Synthetic', 'is_published' => true, 'XP_on_solve' => 10]);
    $zone = Zone::create(['case_id' => $case->id, 'title' => 'Zone', 'order_index' => 1]);
    $level = $zone->levels()->create(['title' => 'Warehouse', 'details' => 'Synthetic', 'is_initial' => true, 'order_index' => 1, 'presentation_type' => 'location']);
    $first = $level->questions()->create(['text' => 'First', 'order_index' => 1]);
    $next = $level->questions()->create(['text' => 'Next', 'order_index' => 2]);
    $first->choices()->create(['text' => 'Continue', 'outcomes' => ['next_question_id' => $next->id]]);
    $next->choices()->create(['text' => 'Finish', 'outcomes' => []]);
    $room = app(GameRoomService::class)->createRoom($case, $player)->value;
    $bytes = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=');
    $proof = app(\App\Services\MediaService::class)->store(\Illuminate\Http\UploadedFile::fake()->createWithContent('proof.png', $bytes), $case->id);
    $evidence = \App\Models\Evidence::create(['case_id' => $case->id, 'title' => 'Proof', 'evidence_type' => 'image', 'img_url' => $proof, 'is_initial' => true]);
    $room->unlockedEvidences()->attach($evidence->id);
} elseif ($mode === 'inspect') {
    $choice = \App\Models\Choice::query()->oldest('id')->firstOrFail();
    $result = app(LocationInspectionService::class)->inspect(GameRoom::firstOrFail(), $choice->id, User::firstOrFail());
    if ($result->isFailure()) {
        throw new RuntimeException('Synthetic inspection failed');
    }
    echo $result->value['duplicate'] ? 'duplicate' : 'inspected';
} elseif ($mode === 'queue') {
    dispatch(static function (): void {
        Cache::store('database')->put('operations-job-completed', true, 60);
    })->onQueue('ops')->delay(now()->addSeconds(6));
} elseif ($mode === 'snapshot') {
    echo json_encode([
        'inspections' => DB::table('room_inspections')->count(),
        'jobs' => DB::table('jobs')->count(),
        'failed' => DB::table('failed_jobs')->count(),
        'job_completed' => (bool) Cache::store('database')->get('operations-job-completed'),
    ]);
} elseif ($mode === 'cache') {
    $limiter = new \Illuminate\Cache\RateLimiter(\Illuminate\Support\Facades\Cache::store('database'));
    $limiter->hit('operations-auth-budget', 60);
    echo $limiter->attempts('operations-auth-budget');
} elseif ($mode === 'login') {
    $request = \Illuminate\Http\Request::create('/api/login', 'POST', ['email' => 'ops@example.test', 'password' => 'incorrect'], [], [], ['HTTP_ACCEPT' => 'application/json', 'REMOTE_ADDR' => '192.0.2.80']);
    echo $app->make(\Illuminate\Contracts\Http\Kernel::class)->handle($request)->getStatusCode();
} elseif ($mode === 'resume') {
    $player = User::firstOrFail();
    $token = $player->createToken('restore')->plainTextToken;
    $request = \Illuminate\Http\Request::create('/api/rooms/'.GameRoom::firstOrFail()->id, 'GET', [], [], [], ['HTTP_ACCEPT' => 'application/json', 'HTTP_AUTHORIZATION' => 'Bearer '.$token]);
    $response = $app->make(\Illuminate\Contracts\Http\Kernel::class)->handle($request);
    $evidence = \App\Models\Evidence::firstOrFail();
    $mediaRequest = \Illuminate\Http\Request::create($evidence->getRawOriginal('img_url').'?room='.GameRoom::firstOrFail()->id, 'GET', [], [], [], ['HTTP_AUTHORIZATION' => 'Bearer '.$token]);
    $media = $app->make(\Illuminate\Contracts\Http\Kernel::class)->handle($mediaRequest);
    if ($response->getStatusCode() !== 200 || !str_contains($response->getContent(), 'Proof')
        || !$media instanceof \Symfony\Component\HttpFoundation\BinaryFileResponse
        || $media->getStatusCode() !== 200 || $media->headers->get('Content-Type') !== 'image/png') {
        throw new RuntimeException('Restore not playable');
    }
    echo 'resumed';
} elseif ($mode === 'failed') {
    DB::table('failed_jobs')->insert(['uuid' => 'synthetic-failure', 'connection' => 'database', 'queue' => 'ops', 'payload' => '{}', 'exception' => 'Synthetic failure', 'failed_at' => now()]);
} elseif ($mode === 'clear-failed') {
    DB::table('failed_jobs')->delete();
} else {
    throw new InvalidArgumentException('Unknown fixture operation');
}
