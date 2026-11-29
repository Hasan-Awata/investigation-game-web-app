<?php

namespace App\Exceptions;

use RuntimeException;

final class PurchaseRequired extends RuntimeException
{
    public function __construct(public readonly int $caseId)
    {
        parent::__construct('Purchase this case before starting a new room.');
    }
}
