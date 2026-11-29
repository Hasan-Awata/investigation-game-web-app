<?php

namespace App\Services\Payments;

use Brick\Math\BigDecimal;
use DateTimeImmutable;
use Illuminate\Support\Carbon;
use Illuminate\Validation\ValidationException;
use stdClass;

final readonly class SettlementCalculation
{
    public function __construct(private ShamCashTransferMatcher $matcher) {}

    public static function minor(string $amount, int $scale): string
    {
        $value = BigDecimal::of($amount);
        if ($value->isLessThanOrEqualTo(0) || $value->getScale() > $scale) {
            throw ValidationException::withMessages(['amount' => 'Enter a positive amount at the currency precision.']);
        }

        return (string) $value->withPointMovedRight($scale)->toScale(0);
    }

    public static function decimal(string|int $minor, int $scale): string
    {
        return (string) BigDecimal::of($minor)->withPointMovedLeft($scale);
    }

    public function calculate(stdClass $order, stdClass $claim, ?int $currentPrice, bool $owned, array $input, ?stdClass $prior): array
    {
        $quote = self::decimal($order->quoted_usd_cents, 2);
        $result = [
            'state' => 'needs_correction', 'owned' => $owned, 'refund' => null, 'currency' => null,
            'quoted_price' => $quote, 'current_price' => $currentPrice === null ? null : self::decimal($currentPrice, 2),
            'settlement_price' => null, 'requires_agreement' => false, 'finding' => 'correction',
        ];

        if ($input['action'] === 'needs_correction') {
            return [$result, null];
        }

        $observed = $input['observed'];
        $time = new DateTimeImmutable($observed['transferred_at']);
        $number = $this->matcher->normalize($observed['number']);
        if ($number === null || $time > now()) {
            throw ValidationException::withMessages(['observed' => 'Enter a valid wallet number and a transfer time at or before now.']);
        }
        $entry = new ObservedTransfer($observed['provider'], $observed['receiver_id'], $number,
            $observed['amount'], $observed['currency'], $time, $observed['reference'] ?? null);
        $currency = $entry->currency;
        $scale = match ($currency) {
            'USD' => 2,
            'SYP' => 0,
            default => BigDecimal::of($entry->amount)->getScale(),
        };
        $minor = self::minor($entry->amount, $scale);
        $match = $this->matcher->match($claim->submitted_number, $order->provider, $order->receiver_id,
            $order->reference, [$entry], $observed['disputed'] ?? false);

        if ($prior && $prior->buyer_id === $order->buyer_id && $match['status'] !== 'needs_correction') {
            $result['finding'] = 'already_recorded';
            $result['state'] = $prior->case_id === $order->case_id ? $prior->state : 'declined';

            return [$result, null];
        }
        if ($prior || $match['status'] !== 'matched') {
            $result['state'] = $match['status'] === 'needs_correction' ? 'needs_correction' : 'under_review';
            $result['finding'] = $result['state'] === 'under_review' ? 'private_review' : 'correction';

            return [$result, null];
        }
        if ($time < Carbon::parse($order->issued_at, 'UTC')) {
            throw ValidationException::withMessages(['observed.transferred_at' => 'A transfer attributed to this order must be at or after quote issuance.']);
        }

        $late = $time > Carbon::parse($order->expires_at, 'UTC');
        $basis = $late ? 'late_unchanged' : 'quoted';
        $price = (int) $order->quoted_usd_cents;
        $reason = null;
        if (! $owned && $late && $currentPrice !== $price) {
            if (! isset($input['agreed_usd_cents'], $input['agreement_reason'])) {
                $result['requires_agreement'] = true;
                $result['finding'] = 'late_repriced';

                return [$result, null];
            }
            $price = (int) $input['agreed_usd_cents'];
            $reason = $input['agreement_reason'];
            $basis = 'late_agreement';
        }

        $grants = ! $owned && $currency === 'USD' && BigDecimal::of($minor)->isGreaterThanOrEqualTo($price);
        $refund = $grants ? (string) BigDecimal::of($minor)->minus($price) : $minor;
        $result['state'] = $grants || $owned ? 'approved' : 'declined';
        $result['owned'] = $owned || $grants;
        $result['refund'] = self::decimal($refund, $scale);
        $result['currency'] = $currency;
        $result['settlement_price'] = $owned ? null : self::decimal($price, 2);
        $result['finding'] = $owned ? 'extra_transfer' : ($grants ? 'payment_accepted' : 'payment_declined');

        return [$result, [
            'provider' => $order->provider, 'receiver_id' => $order->receiver_id, 'verified_number' => $number,
            'amount_minor' => $minor, 'currency' => $currency, 'scale' => $scale,
            'transferred_at' => Carbon::instance($time)->utc(), 'settlement_basis' => $owned ? 'extra_transfer' : $basis,
            'settlement_usd_cents' => $owned ? null : $price, 'exception_reason' => $reason, 'refund_due_minor' => $refund,
        ]];
    }
}
