<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (DB::table('characters')->exists()) {
            throw new RuntimeException('The character authoring migration requires an empty characters table.');
        }

        Schema::table('zones', function (Blueprint $table) {
            $table->unique(['id', 'case_id']);
        });

        Schema::table('characters', function (Blueprint $table) {
            $table->foreignId('zone_id');
            $table->longText('statement');
            $table->index(['zone_id', 'case_id']);
            $table->foreign(['zone_id', 'case_id'])->references(['id', 'case_id'])->on('zones');
            $table->dropColumn('is_initial');
        });
    }

    public function down(): void
    {
        Schema::table('characters', function (Blueprint $table) {
            $table->dropForeign(['zone_id', 'case_id']);
            $table->dropIndex(['zone_id', 'case_id']);
            $table->dropColumn(['zone_id', 'statement']);
            $table->boolean('is_initial')->default(false);
        });

        Schema::table('zones', function (Blueprint $table) {
            $table->dropUnique(['id', 'case_id']);
        });
    }
};
