<?php

namespace App\Services\Payments;

use Brick\Math\BigDecimal;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

final readonly class TransferBalance
{
    private function __construct(
        public string $due,
        public string $returned,
        public string $remaining,
        public string $remainingMinor,
        public string $currency,
    ) {}

    public static function returnedMinor(): Builder
    {
        return DB::table('refund_entries')->selectRaw('COALESCE(SUM(amount_minor), 0)')
            ->whereColumn('verified_transfer_id', 't.id');
    }

    public static function read(int $transferId): self
    {
        $row = DB::table('verified_transfers as t')->select('t.*')->addSelect(['returned_minor' => self::returnedMinor()])
            ->where('t.id', $transferId)->firstOrFail();

        return self::fromRow($row);
    }

    public static function fromRow(object $row): self
    {
        $remaining = (string) BigDecimal::of((string) $row->refund_due_minor)->minus((string) $row->returned_minor);
        $scale = (int) $row->scale;

        return new self(
            SettlementCalculation::decimal($row->refund_due_minor, $scale),
            SettlementCalculation::decimal($row->returned_minor, $scale),
            SettlementCalculation::decimal($remaining, $scale),
            $remaining,
            $row->currency,
        );
    }
}
