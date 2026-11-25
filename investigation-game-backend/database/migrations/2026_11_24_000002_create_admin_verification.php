<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('admin_authenticators', function (Blueprint $table): void {
            $table->foreignId('user_id')->primary()->constrained()->cascadeOnDelete();
            $table->text('secret');
            $table->unsignedBigInteger('last_step');
            $table->text('recovery_hashes');
        });
        Schema::create('admin_grants', function (Blueprint $table): void {
            $table->foreignId('token_id')->primary()->constrained('personal_access_tokens')->cascadeOnDelete();
            $table->string('digest', 64);
            $table->timestamp('expires_at')->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('admin_grants');
        Schema::dropIfExists('admin_authenticators');
    }
};
