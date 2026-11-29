<?php

namespace App\Jobs;

use App\Services\Payments\TelegramDelivery;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;

final class RefreshPaymentTelegram implements ShouldQueue
{
    use Queueable;

    public int $timeout = 25;

    public int $tries = 1;

    public function __construct(public string $orderId) {}

    public function handle(TelegramDelivery $delivery): void
    {
        $delivery->deliver($this->orderId);
    }
}
