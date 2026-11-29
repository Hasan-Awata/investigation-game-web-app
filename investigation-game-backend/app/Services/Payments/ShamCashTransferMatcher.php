<?php

namespace App\Services\Payments;

final class ShamCashTransferMatcher
{
    public function normalize(string $number): ?string
    {
        $digits = mb_str_split('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹');
        $ascii = strtr(trim($number), array_combine($digits, str_split('01234567890123456789')));

        return preg_match('/\A[0-9]+\z/', $ascii) ? $ascii : null;
    }

    /**
     * @param  iterable<ObservedTransfer>  $entries
     * @return array{status: string, entry: ?ObservedTransfer}
     */
    public function match(string $submitted, string $provider, string $receiver, string $reference, iterable $entries, bool $disputed = false): array
    {
        $number = $this->normalize($submitted);
        $matched = null;
        foreach ($entries as $entry) {
            if ($number === null || $entry->provider !== $provider || $entry->receiverId !== $receiver
                || $this->normalize($entry->number) !== $number) {
                continue;
            }
            if ($matched !== null) {
                return ['status' => 'manual_review', 'entry' => null];
            }
            $matched = $entry;
        }
        if ($matched === null) {
            return ['status' => 'needs_correction', 'entry' => null];
        }

        return [
            'status' => $disputed || $matched->reference !== $reference ? 'manual_review' : 'matched',
            'entry' => $matched,
        ];
    }
}
