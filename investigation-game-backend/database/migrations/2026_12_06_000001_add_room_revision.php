<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('game_rooms', fn (Blueprint $table) => $table->unsignedBigInteger('room_revision')->default(0));
    }

    public function down(): void
    {
        Schema::table('game_rooms', fn (Blueprint $table) => $table->dropColumn('room_revision'));
    }
};
