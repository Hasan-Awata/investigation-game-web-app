<?php

namespace App\Services\Payments;

use DateTimeImmutable;

final readonly class ObservedTransfer
{
    public function __construct(
        public string $provider,
        public string $receiverId,
        public string $number,
        public string $amount,
        public string $currency,
        public DateTimeImmutable $transferredAt,
        public ?string $reference,
    ) {}
}
