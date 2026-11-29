<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('purchase_orders', function (Blueprint $table): void {
            $table->unsignedBigInteger('telegram_pending_revision')->default(0);
            $table->unsignedBigInteger('telegram_delivered_revision')->default(0);
            $table->unsignedBigInteger('telegram_recovery_version')->default(1);
            $table->timestamp('telegram_attempted_at')->nullable();
            $table->timestamp('telegram_next_attempt_at')->nullable();
            $table->unsignedTinyInteger('telegram_attempts')->default(0);
            $table->string('telegram_failure', 32)->nullable();
            $table->index(['telegram_state', 'telegram_next_attempt_at', 'id'], 'purchase_telegram_due');
            $table->unique(['telegram_chat_id', 'telegram_message_id'], 'purchase_telegram_message');
        });

        DB::table('purchase_orders')->whereExists(fn ($query) => $query->from('transfer_claims')
            ->whereColumn('transfer_claims.order_id', 'purchase_orders.id'))
            ->update(['telegram_pending_revision' => 1, 'telegram_state' => 'pending', 'telegram_next_attempt_at' => now('UTC')]);
    }

    public function down(): void
    {
        Schema::table('purchase_orders', function (Blueprint $table): void {
            $table->dropIndex('purchase_telegram_due');
            $table->dropUnique('purchase_telegram_message');
            $table->dropColumn(['telegram_pending_revision', 'telegram_delivered_revision', 'telegram_attempted_at',
                'telegram_next_attempt_at', 'telegram_attempts', 'telegram_failure', 'telegram_recovery_version']);
        });
    }
};
