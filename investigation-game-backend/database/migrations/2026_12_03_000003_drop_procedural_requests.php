<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasColumn('levels', 'required_request_id')) {
            // A retry can find the column after a database has committed the FK drop.
            if (collect(Schema::getForeignKeys('levels'))->contains('columns', ['required_request_id'])) {
                Schema::table('levels', function (Blueprint $table): void {
                    $table->dropForeign(['required_request_id']);
                });
            }

            Schema::table('levels', function (Blueprint $table): void {
                $table->dropColumn('required_request_id');
            });
        }

        Schema::dropIfExists('room_investigation_requests');
        Schema::dropIfExists('investigation_request_items');
        Schema::dropIfExists('investigation_request_characters');
        Schema::dropIfExists('room_filed_requests');
        Schema::dropIfExists('investigation_requests');

        DB::table('room_submission_attempts')->where('action', 'request')->delete();
    }

    public function down(): void
    {
        throw new LogicException('Restore a pre-migration backup to recover the procedural request schema and data.');
    }
};
