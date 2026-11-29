<?php

namespace Tests\Unit;

use App\Services\Payments\ObservedTransfer;
use App\Services\Payments\ShamCashTransferMatcher;
use DateTimeImmutable;
use PHPUnit\Framework\TestCase;

final class ShamCashTransferMatchingTest extends TestCase
{
    public function test_exact_wallet_number_and_attribution(): void
    {
        $matcher = new ShamCashTransferMatcher;
        $time = new DateTimeImmutable('2026-01-01T12:00:00Z');
        $first = new ObservedTransfer('manual', 'wallet', '012', '3.50', 'USD', $time, 'A');
        $second = new ObservedTransfer('manual', 'wallet', '013', '3.50', 'USD', $time, 'B');
        $match = fn ($number, $ref, $wallet = 'wallet', $disputed = false) => $matcher->match(
            $number, 'manual', $wallet, $ref, [$first, $second], $disputed
        );
        $this->assertSame(['status' => 'matched', 'entry' => $first], $match(' ٠١٢ ', 'A'));
        $this->assertSame(['status' => 'matched', 'entry' => $second], $match('۰۱۳', 'B'));
        $this->assertSame('needs_correction', $match('12', 'A')['status']);
        $this->assertSame('needs_correction', $match('012', 'A', 'other')['status']);
        $this->assertSame('manual_review', $match('012', 'B')['status']);
        $this->assertSame('manual_review', $match('012', 'A', 'wallet', true)['status']);
        $missing = new ObservedTransfer('manual', 'wallet', '001', '8.00', 'USD', $time, null);
        $this->assertSame('manual_review', $matcher->match('001', 'manual', 'wallet', 'A', [$missing])['status']);
    }
}
