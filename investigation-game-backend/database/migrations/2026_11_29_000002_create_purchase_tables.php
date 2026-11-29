<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('purchase_orders', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->string('reference', 32)->unique();
            $table->foreignId('buyer_id')->constrained('users')->restrictOnDelete();
            $table->foreignId('case_id')->constrained('cases')->restrictOnDelete();
            $table->string('provider', 32);
            $table->string('receiver_id', 64);
            $table->string('receiver_version', 64);
            $table->unsignedInteger('quoted_usd_cents');
            // The application writes UTC dates explicitly. DATETIME avoids legacy MariaDB's implicit TIMESTAMP defaults.
            $table->dateTime('issued_at');
            $table->dateTime('expires_at');
            $table->string('telegram_state')->default('idle');
            $table->string('telegram_chat_id')->nullable();
            $table->string('telegram_message_id')->nullable();
            $table->unique(['id', 'buyer_id', 'case_id']);
            $table->index(['buyer_id', 'issued_at', 'id']);
            $table->index(['buyer_id', 'case_id', 'issued_at']);
        });

        Schema::create('transfer_claims', function (Blueprint $table): void {
            $table->id();
            $table->foreignUlid('order_id')->constrained('purchase_orders')->restrictOnDelete();
            $table->string('submitted_number');
            $table->string('state');
            $table->unsignedInteger('version');
            $table->dateTime('submitted_at');
            $table->dateTime('due_at');
            $table->foreignId('reviewer_id')->nullable()->constrained('users')->restrictOnDelete();
            $table->timestamp('decided_at')->nullable();
            $table->text('reason')->nullable();
            $table->index(['state', 'due_at', 'id']);
        });

        Schema::create('verified_transfers', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('claim_id')->unique()->constrained('transfer_claims')->restrictOnDelete();
            $table->string('provider', 32);
            $table->string('receiver_id', 64);
            $table->string('verified_number');
            $table->unsignedBigInteger('amount_minor');
            $table->char('currency', 3);
            $table->unsignedTinyInteger('scale');
            $table->dateTime('transferred_at');
            $table->string('settlement_basis');
            $table->unsignedInteger('settlement_usd_cents')->nullable();
            $table->text('exception_reason')->nullable();
            $table->unsignedBigInteger('refund_due_minor');
            $table->unique(['provider', 'receiver_id', 'verified_number'], 'verified_wallet_number');
        });

        Schema::create('case_ownerships', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('buyer_id');
            $table->foreignId('case_id');
            $table->ulid('order_id');
            $table->dateTime('granted_at');
            $table->unique(['buyer_id', 'case_id']);
            $table->foreign(['order_id', 'buyer_id', 'case_id'])->references(['id', 'buyer_id', 'case_id'])->on('purchase_orders')->restrictOnDelete();
        });

        Schema::create('refund_entries', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('verified_transfer_id')->constrained('verified_transfers')->restrictOnDelete();
            $table->unsignedBigInteger('amount_minor');
            $table->char('currency', 3);
            $table->unsignedTinyInteger('scale');
            $table->string('provider', 32);
            $table->string('sending_wallet', 64);
            $table->string('outgoing_number');
            $table->string('idempotency_key');
            $table->foreignId('operator_id')->constrained('users')->restrictOnDelete();
            $table->dateTime('recorded_at');
            $table->unique(['provider', 'sending_wallet', 'outgoing_number'], 'refund_wallet_number');
            $table->unique(['verified_transfer_id', 'idempotency_key'], 'refund_transfer_key');
        });

        Schema::create('purchase_history', function (Blueprint $table): void {
            $table->id();
            $table->foreignUlid('order_id')->constrained('purchase_orders')->restrictOnDelete();
            $table->foreignId('actor_id')->constrained('users')->restrictOnDelete();
            $table->foreignId('claim_id')->nullable()->constrained('transfer_claims')->restrictOnDelete();
            $table->unsignedInteger('claim_version')->nullable();
            $table->string('action');
            $table->dateTime('recorded_at');
            $table->text('player_message')->nullable();
            $table->json('internal_details')->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('purchase_history');
        Schema::dropIfExists('refund_entries');
        Schema::dropIfExists('case_ownerships');
        Schema::dropIfExists('verified_transfers');
        Schema::dropIfExists('transfer_claims');
        Schema::dropIfExists('purchase_orders');
    }
};
