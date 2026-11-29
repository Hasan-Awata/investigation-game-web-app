<?php

namespace Tests\Feature\Admin;

use App\Models\GameCase;
use App\Models\User;
use App\Services\Payments\PaymentReview;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Symfony\Component\Process\InputStream;
use Symfony\Component\Process\Process;
use Tests\TestCase;

final class PaymentMySqlRaceTest extends TestCase
{
    private array $users = [];

    private array $cases = [];

    private array $claims = [];

    public function test_checkout_settlement_and_refund_races_across_independent_mysql_connections(): void
    {
        $url = getenv('PAYMENT_RACE_DATABASE_URL');
        if (! $url) {
            $this->markTestSkipped('Set PAYMENT_RACE_DATABASE_URL to a migrated disposable MySQL database ending in _payment_races.');
        }
        config(['database.default' => 'mysql', 'database.connections.mysql.url' => $url]);
        config(['queue.default' => 'null', 'cache.default' => 'array', 'broadcasting.default' => 'null', 'payments.telegram' => []]);
        Http::preventStrayRequests();
        $this->assertSame('mysql', DB::connection()->getDriverName());
        $this->assertMatchesRegularExpression('/_payment_races\z/', DB::connection()->getDatabaseName());

        $operator = $this->user();
        $buyer = $this->user();
        $otherBuyer = $this->user();
        try {
            $checkoutCase = GameCase::create(['title' => 'Synthetic first checkout race', 'story' => 'Fixture',
                'XP_on_solve' => 1, 'price_usd_cents' => 350, 'is_published' => true]);
            $this->cases[] = $checkoutCase->id;
            $checkout = ['operation' => 'checkout', 'case' => $checkoutCase->id,
                'token' => $buyer->createToken('Synthetic checkout race')->plainTextToken];
            [$one, $two] = $this->race($checkout, $checkout);
            $this->assertSame(200, $one['status']);
            $this->assertSame($one, $two);
            $quotes = DB::table('purchase_orders')->where(['case_id' => $checkoutCase->id, 'buyer_id' => $buyer->id])->get();
            $this->assertCount(1, $quotes);
            $this->assertSame($one['result']['order_id'], $quotes->first()->id);
            $this->assertSame(350, (int) $quotes->first()->quoted_usd_cents);
            $this->assertSame(1, DB::table('purchase_history')->where(['order_id' => $quotes->first()->id, 'action' => 'quote_created'])->count());

            $exact = $this->entry($buyer, '0001');
            $approve = $this->decision($operator, $exact, '10.00');
            [$one, $two] = $this->race($approve, $approve);
            $this->assertSame(200, $one['status']);
            $this->assertSame($one, $two);
            $this->assertSame(1, $this->grantCount($exact));
            $this->assertSame(1, $this->decisionCount($exact));

            $competingApprovals = $this->entry($buyer, '0006');
            $this->assertRaceWinner($this->race(
                $this->decision($operator, $competingApprovals, '10.00'),
                $this->decision($operator, $competingApprovals, '10.00'),
            ));
            $this->assertSame(1, $this->grantCount($competingApprovals));
            $this->assertSame(1, $this->decisionCount($competingApprovals));

            $disagree = $this->entry($buyer, '0002');
            $approve = $this->decision($operator, $disagree, '10.00');
            $decline = $this->decision($operator, $disagree, '8.00');
            $this->assertRaceWinner($this->race($approve, $decline));
            $winner = DB::table('transfer_claims')->where('id', $disagree['claim'])->value('state');
            $this->assertContains($winner, ['approved', 'declined']);
            $this->assertSame($winner === 'approved' ? 1 : 0, $this->grantCount($disagree));
            $this->assertSame(1, $this->decisionCount($disagree));

            $firstBuyer = $this->entry($buyer, '0003');
            $rivalBuyer = $this->entry($otherBuyer, '0003', $firstBuyer['case'], $firstBuyer['wallet']);
            $candidates = [$this->decision($operator, $firstBuyer, '10.00'), $this->decision($operator, $rivalBuyer, '10.00')];
            $results = $this->race(...$candidates);
            $this->assertRaceWinner($results);
            $loserIndex = $results[0]['status'] === 409 ? 0 : 1;
            $loser = [$firstBuyer, $rivalBuyer][$loserIndex];
            $loserCommand = $candidates[$loserIndex];
            $service = app(PaymentReview::class);
            $preview = $service->preview($loser['order'], $loser['claim'], $loserCommand['evidence']);
            $this->assertSame('private_review', $preview['finding']);
            $service->decide($operator, $loser['order'], $loser['claim'], $loserCommand['evidence'], (string) Str::uuid(), $preview['confirmation']);
            $this->assertSame(1, $this->grantCount($firstBuyer));
            $this->assertSame(1, DB::table('verified_transfers')->where('receiver_id', $firstBuyer['wallet'])->count());

            $older = $this->entry($buyer, '0004');
            $newer = $this->entry($buyer, '0005', $older['case'], $older['wallet'], issuedMinutesAgo: 20);
            $candidates = [$this->decision($operator, $older, '10.00'), $this->decision($operator, $newer, '10.00')];
            $results = $this->race(...$candidates);
            $this->assertRaceWinner($results);
            $extraIndex = $results[0]['status'] === 409 ? 0 : 1;
            $extra = [$older, $newer][$extraIndex];
            $extraCommand = $candidates[$extraIndex];
            $preview = $service->preview($extra['order'], $extra['claim'], $extraCommand['evidence']);
            $this->assertSame('extra_transfer', $preview['finding']);
            $service->decide($operator, $extra['order'], $extra['claim'], $extraCommand['evidence'], (string) Str::uuid(), $preview['confirmation']);
            $this->assertSame(1, $this->grantCount($older));
            $this->assertSame(2, DB::table('verified_transfers')->where('receiver_id', $older['wallet'])->count());

            $refund = ['operation' => 'refund', 'operator' => $operator->id, 'order' => $extra['order'], 'claim' => $extra['claim'],
                'evidence' => ['amount' => '4.25', 'currency' => 'USD', 'outgoing_number' => '00001', 'idempotency_key' => (string) Str::uuid()]];
            [$one, $two] = $this->race($refund, $refund);
            $this->assertSame(200, $one['status']);
            $this->assertSame($one, $two);
            $this->assertSame('5.75', $one['result']['remaining']);
            $transfer = DB::table('verified_transfers')->where('claim_id', $extra['claim'])->value('id');
            $this->assertSame(1, DB::table('refund_entries')->where('verified_transfer_id', $transfer)->count());
            $this->assertSame(1, DB::table('purchase_history')->where('order_id', $extra['order'])->where('action', 'refund_recorded')->count());
        } finally {
            $orders = DB::table('purchase_orders')->whereIn('case_id', $this->cases)->whereIn('buyer_id', $this->users)->pluck('id');
            $transfers = DB::table('verified_transfers')->whereIn('claim_id', $this->claims)->pluck('id');
            DB::table('refund_entries')->whereIn('verified_transfer_id', $transfers)->delete();
            DB::table('verified_transfers')->whereIn('id', $transfers)->delete();
            DB::table('case_ownerships')->whereIn('order_id', $orders)->delete();
            DB::table('purchase_history')->whereIn('order_id', $orders)->delete();
            DB::table('transfer_claims')->whereIn('id', $this->claims)->delete();
            DB::table('purchase_orders')->whereIn('id', $orders)->delete();
            DB::table('cases')->whereIn('id', $this->cases)->delete();
            DB::table('personal_access_tokens')->where('tokenable_type', (new User)->getMorphClass())->whereIn('tokenable_id', $this->users)->delete();
            DB::table('users')->whereIn('id', $this->users)->delete();
        }
    }

    private function user(): User
    {
        $user = User::factory()->create();
        $this->users[] = $user->id;

        return $user;
    }

    private function entry(User $buyer, string $number, ?int $case = null, ?string $wallet = null, int $issuedMinutesAgo = 45): array
    {
        if ($case === null) {
            $case = GameCase::create(['title' => 'Synthetic race', 'story' => 'Fixture', 'XP_on_solve' => 1, 'price_usd_cents' => 1000])->id;
            $this->cases[] = $case;
        }
        $order = (string) Str::ulid();
        $reference = Str::upper(Str::random(16));
        $wallet ??= 'synthetic-'.Str::lower(Str::random(16));
        $issued = now('UTC')->subMinutes($issuedMinutesAgo);
        DB::table('purchase_orders')->insert(['id' => $order, 'buyer_id' => $buyer->id, 'case_id' => $case,
            'reference' => $reference, 'provider' => 'sham_cash_manual', 'receiver_id' => $wallet,
            'receiver_version' => 'v1', 'quoted_usd_cents' => 1000, 'issued_at' => $issued, 'expires_at' => $issued->copy()->addMinutes(30)]);
        $claim = DB::table('transfer_claims')->insertGetId(['order_id' => $order, 'submitted_number' => $number, 'state' => 'under_review',
            'version' => 1, 'submitted_at' => now('UTC'), 'due_at' => now('UTC')->addHours(2)]);
        $this->claims[] = $claim;
        $time = $issued->addMinutes(10)->toIso8601String();

        return compact('order', 'claim', 'case', 'wallet', 'reference', 'number', 'time');
    }

    private function decision(User $operator, array $entry, string $amount): array
    {
        $evidence = ['action' => $amount === '10.00' ? 'approve' : 'decline', 'expected_version' => 1,
            'observed' => ['provider' => 'sham_cash_manual', 'receiver_id' => $entry['wallet'], 'number' => $entry['number'],
                'currency' => 'USD', 'amount' => $amount, 'transferred_at' => $entry['time'], 'reference' => $entry['reference']]];
        $preview = app(PaymentReview::class)->preview($entry['order'], $entry['claim'], $evidence);

        return ['operation' => 'decision', 'operator' => $operator->id, 'order' => $entry['order'], 'claim' => $entry['claim'],
            'evidence' => $evidence, 'key' => (string) Str::uuid(), 'confirmation' => $preview['confirmation']];
    }

    private function race(array ...$commands): array
    {
        $workers = [];
        try {
            foreach ($commands as $command) {
                $input = new InputStream;
                $input->write(json_encode($command, JSON_THROW_ON_ERROR).PHP_EOL);
                $worker = new Process([PHP_BINARY, base_path('tests/Fixtures/payment-race-worker.php')], base_path(), timeout: 20);
                $worker->setInput($input);
                $worker->start();
                $workers[] = [$worker, $input];
            }
            $connections = [];
            foreach ($workers as [$worker]) {
                $this->assertTrue($worker->waitUntil(fn ($type, $output) => $type === Process::OUT && ctype_digit(trim($output))));
                $connections[] = (int) trim($worker->getOutput());
            }
            $this->assertCount(count($commands), array_unique($connections));
            foreach ($workers as [, $input]) {
                $input->write('run'.PHP_EOL);
                $input->close();
            }

            return array_map(function (array $pair) {
                [$worker] = $pair;
                $this->assertSame(0, $worker->wait(), 'An isolated payment race worker exited unsuccessfully.');
                [, $json] = preg_split('/\R/', trim($worker->getOutput()), 2);

                return json_decode($json, true, flags: JSON_THROW_ON_ERROR);
            }, $workers);
        } finally {
            foreach ($workers as [$worker, $input]) {
                $input->close();
                $worker->stop();
            }
        }
    }

    private function assertRaceWinner(array $results): void
    {
        $statuses = array_column($results, 'status');
        sort($statuses);
        $this->assertSame([200, 409], $statuses);
    }

    private function grantCount(array $entry): int
    {
        return DB::table('case_ownerships')->where('case_id', $entry['case'])->count();
    }

    private function decisionCount(array $entry): int
    {
        return DB::table('purchase_history')->where('order_id', $entry['order'])->count();
    }
}
