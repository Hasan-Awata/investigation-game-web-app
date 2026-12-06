<?php

use App\Models\GameRoom;
use App\Services\Payments\PaymentNotifications;
use App\Services\RoomSocketRenewal;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Schedule::command('model:prune', ['--model' => [GameRoom::class]])->daily();
Schedule::command('sanctum:prune-expired', ['--hours' => 24])->daily();
Schedule::call(PaymentNotifications::scan(...))->name('payments:telegram-recovery')->everyMinute()->withoutOverlapping(5);
Schedule::call(fn () => app(RoomSocketRenewal::class)())->name('rooms:socket-renewal')
    ->everyMinute()->onOneServer()->withoutOverlapping(5);
