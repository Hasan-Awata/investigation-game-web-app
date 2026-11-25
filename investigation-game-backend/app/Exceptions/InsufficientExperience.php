<?php

namespace App\Exceptions;

use RuntimeException;

final class InsufficientExperience extends RuntimeException
{
    public function __construct(public readonly int $requiredXp)
    {
        parent::__construct("This investigation requires {$requiredXp} XP.");
    }
}
