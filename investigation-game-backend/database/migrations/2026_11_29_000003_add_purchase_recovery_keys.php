<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('purchase_orders', function (Blueprint $table) {
            $table->ulid('replaces_order_id')->nullable()->unique();
        });
        Schema::table('purchase_history', function (Blueprint $table) {
            $table->uuid('request_id')->nullable();
            $table->unique(['order_id', 'request_id']);
        });
    }

    public function down(): void
    {
        Schema::table('purchase_history', function (Blueprint $table) {
            $table->dropUnique(['order_id', 'request_id']);
            $table->dropColumn('request_id');
        });
        Schema::table('purchase_orders', function (Blueprint $table) {
            $table->dropUnique(['replaces_order_id']);
            $table->dropColumn('replaces_order_id');
        });
    }
};
