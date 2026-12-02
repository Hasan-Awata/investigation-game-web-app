<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        $backfill = $this->backfill();

        if (! Schema::hasIndex('zones', ['id', 'case_id'], 'unique')) {
            Schema::table('zones', function (Blueprint $table) {
                $table->unique(['id', 'case_id']);
            });
        }

        if (! Schema::hasColumn('characters', 'zone_id')) {
            Schema::table('characters', function (Blueprint $table) use ($backfill) {
                $table->foreignId('zone_id')->nullable($backfill !== []);
            });
        }
        if (! Schema::hasColumn('characters', 'statement')) {
            Schema::table('characters', function (Blueprint $table) use ($backfill) {
                $table->longText('statement')->nullable($backfill !== []);
            });
        }

        DB::transaction(function () use ($backfill) {
            foreach ($backfill as $characterId => $values) {
                DB::table('characters')->where('id', $characterId)->update($values);
            }
            if (DB::table('characters')->whereNull('zone_id')->orWhereNull('statement')->exists()) {
                throw new RuntimeException('Some character records are missing their zone or statement.');
            }
        });

        $nullable = collect(Schema::getColumns('characters'))->whereIn('name', ['zone_id', 'statement'])->where('nullable', true)->isNotEmpty();
        if ($nullable) {
            Schema::table('characters', function (Blueprint $table) {
                $table->foreignId('zone_id')->nullable(false)->change();
                $table->longText('statement')->nullable(false)->change();
            });
        }
        if (! Schema::hasIndex('characters', ['zone_id', 'case_id'])) {
            Schema::table('characters', function (Blueprint $table) {
                $table->index(['zone_id', 'case_id']);
            });
        }
        $hasZoneConstraint = collect(Schema::getForeignKeys('characters'))->contains(
            fn (array $key) => $key['columns'] === ['zone_id', 'case_id'] && $key['foreign_table'] === 'zones',
        );
        if (! $hasZoneConstraint) {
            Schema::table('characters', function (Blueprint $table) {
                $table->foreign(['zone_id', 'case_id'])->references(['id', 'case_id'])->on('zones');
            });
        }
        if (Schema::hasColumn('characters', 'is_initial')) {
            Schema::table('characters', function (Blueprint $table) {
                $table->dropColumn('is_initial');
            });
        }
    }

    /** @return array<int, array{zone_id: int, statement: string}> */
    private function backfill(): array
    {
        $characters = DB::table('characters')->pluck('case_id', 'id');
        if ($characters->isEmpty()) {
            return [];
        }

        $path = getenv('CHARACTER_AUTHORING_BACKFILL');
        if (! $path || ! is_file($path) || filesize($path) > 16000000) {
            throw new RuntimeException('Set CHARACTER_AUTHORING_BACKFILL to the reviewed JSON mapping for this database.');
        }
        $contents = file_get_contents($path);
        $rows = $contents === false ? null : json_decode($contents, true);
        if (! is_array($rows) || ! array_is_list($rows) || count($rows) !== $characters->count()) {
            throw new RuntimeException('The backfill must contain one entry per existing character.');
        }

        $zones = DB::table('zones')->pluck('case_id', 'id');
        $backfill = [];
        foreach ($rows as $row) {
            $id = $row['character_id'] ?? null;
            $case = $row['case_id'] ?? null;
            $zone = $row['zone_id'] ?? null;
            $statement = $row['statement'] ?? null;
            if (! is_int($id) || ! is_int($case) || ! is_int($zone) || ! is_string($statement) || trim($statement) === ''
                || ! $characters->has($id) || ! $zones->has($zone) || isset($backfill[$id])
                || (int) $characters[$id] !== $case || (int) $zones[$zone] !== $case) {
                throw new RuntimeException('The backfill contains an invalid statement, duplicate character, or mismatched case or zone.');
            }
            $backfill[$id] = ['zone_id' => $zone, 'statement' => trim($statement)];
        }

        return $backfill;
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
