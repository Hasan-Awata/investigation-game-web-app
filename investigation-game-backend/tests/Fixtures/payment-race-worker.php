<?php

use App\Models\User;
use App\Services\Payments\PaymentReview;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Contracts\Http\Kernel as HttpKernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

require dirname(__DIR__, 2).'/vendor/autoload.php';

$app = require dirname(__DIR__, 2).'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$url = getenv('PAYMENT_RACE_DATABASE_URL');
if (! $url) {
    exit(2);
}
config(['database.default' => 'mysql', 'database.connections.mysql.url' => $url]);
config(['queue.default' => 'null', 'cache.default' => 'array', 'broadcasting.default' => 'null',
    'app.debug' => false, 'payments.telegram' => [], 'logging.default' => 'null']);
Http::preventStrayRequests();
if (DB::connection()->getDriverName() !== 'mysql' || ! preg_match('/_payment_races\z/', (string) DB::connection()->getDatabaseName())) {
    exit(2);
}

$input = json_decode(fgets(STDIN), true, flags: JSON_THROW_ON_ERROR);
$connection = DB::selectOne('SELECT CONNECTION_ID() AS connection_id');
echo $connection->connection_id.PHP_EOL;
flush();
if (trim((string) fgets(STDIN)) !== 'run') {
    exit(2);
}

try {
    if ($input['operation'] === 'checkout') {
        config(['payments.enabled' => true, 'payments.active_receiver_version' => 'v1',
            'payments.receivers.v1' => ['id' => 'synthetic-checkout', 'qr_path' => __DIR__.'/test-wallet.png']]);
        $request = Request::create('/api/orders', 'POST', ['case_id' => $input['case']], server: [
            'HTTP_ACCEPT' => 'application/json', 'HTTP_AUTHORIZATION' => 'Bearer '.$input['token'],
        ]);
        $kernel = $app->make(HttpKernel::class);
        $result = $kernel->handle($request);
        $response = ['status' => $result->getStatusCode()];
        if ($result->isSuccessful()) {
            $response['result'] = json_decode((string) $result->getContent(), true, flags: JSON_THROW_ON_ERROR);
        }
        $kernel->terminate($request, $result);
    } else {
        $actor = User::query()->findOrFail($input['operator']);
        $service = app(PaymentReview::class);
        $result = $input['operation'] === 'refund'
            ? $service->refund($actor, $input['order'], $input['claim'], $input['evidence'])
            : $service->decide($actor, $input['order'], $input['claim'], $input['evidence'], $input['key'], $input['confirmation']);
        $response = ['status' => 200, 'result' => $result];
    }
} catch (HttpExceptionInterface $exception) {
    $response = ['status' => $exception->getStatusCode()];
}
echo json_encode($response, JSON_THROW_ON_ERROR).PHP_EOL;
