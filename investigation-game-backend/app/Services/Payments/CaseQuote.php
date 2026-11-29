<?php

namespace App\Services\Payments;

use DateTimeImmutable;

final readonly class CaseQuote
{
    public function __construct(
        public string $id,
        public string $reference,
        public int $caseId,
        public string $amount,
        public string $currency,
        public DateTimeImmutable $issuedAt,
        public DateTimeImmutable $expiresAt,
    ) {}
}
