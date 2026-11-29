<?php

use App\Models\User;
use App\Services\Payments\PaymentReview;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

require dirname(__DIR__, 2).'/vendor/autoload.php';

$app = require dirname(__DIR__, 2).'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$url = getenv('PAYMENT_RACE_DATABASE_URL');
if (! $url) {
    exit(2);
}
config(['database.default' => 'mysql', 'database.connections.mysql.url' => $url]);
if (DB::connection()->getDriverName() !== 'mysql' || ! preg_match('/_payment_races\z/', (string) DB::connection()->getDatabaseName())) {
    exit(2);
}

$input = json_decode(fgets(STDIN), true, flags: JSON_THROW_ON_ERROR);
$actor = User::query()->findOrFail($input['operator']);
$service = app(PaymentReview::class);
$connection = DB::selectOne('SELECT CONNECTION_ID() AS connection_id');
echo $connection->connection_id.PHP_EOL;
flush();
if (trim((string) fgets(STDIN)) !== 'run') {
    exit(2);
}

try {
    $result = $input['operation'] === 'refund'
        ? $service->refund($actor, $input['order'], $input['claim'], $input['evidence'])
        : $service->decide($actor, $input['order'], $input['claim'], $input['evidence'], $input['key'], $input['confirmation']);
    $response = ['status' => 200, 'result' => $result];
} catch (HttpExceptionInterface $exception) {
    $response = ['status' => $exception->getStatusCode()];
}
echo json_encode($response, JSON_THROW_ON_ERROR).PHP_EOL;
