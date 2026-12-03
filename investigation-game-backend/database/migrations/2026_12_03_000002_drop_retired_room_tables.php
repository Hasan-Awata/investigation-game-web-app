<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::dropIfExists('room_question_resolutions');
        Schema::dropIfExists('room_votes');
        Schema::dropIfExists('encounter_question_voters');
        Schema::dropIfExists('encounter_group_members');
        Schema::dropIfExists('encounter_groups');
        Schema::dropIfExists('room_completed_levels');
    }

    public function down(): void
    {
        throw new LogicException('Restore a pre-migration backup to recover the retired room tables and their data.');
    }
};
