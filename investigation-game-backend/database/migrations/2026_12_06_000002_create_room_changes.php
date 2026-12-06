<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('room_users', fn (Blueprint $table) => $table->unsignedBigInteger('joined_revision')->default(0));
        Schema::create('room_changes', function (Blueprint $table): void {
            $table->foreignId('room_id')->constrained('game_rooms')->cascadeOnDelete();
            $table->unsignedBigInteger('room_revision');
            $table->json('payload');
            $table->primary(['room_id', 'room_revision']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('room_changes');
        Schema::table('room_users', fn (Blueprint $table) => $table->dropColumn('joined_revision'));
    }
};
