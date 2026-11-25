<?php

namespace App\Support;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

final class CatalogPage
{
    private const SIZE = 20;

    /**
     * @param  array<string, 'asc'|'desc'>  $order
     */
    public static function read(Request $request, Builder $query, string $scope, array $order): array
    {
        $cursor = $request->validate(['cursor' => ['sometimes', 'required', 'string', 'max:512']])['cursor'] ?? null;
        $columns = array_keys($order);
        if ($cursor !== null) {
            $decoded = base64_decode(strtr($cursor, '-_', '+/'), true);
            $position = $decoded === false ? null : json_decode($decoded, true);
            $keys = $position['keys'] ?? null;
            if (! preg_match('/\A[A-Za-z0-9_-]+\z/', $cursor)
                || ($position['scope'] ?? null) !== $scope
                || ! is_array($keys) || array_keys($keys) !== $columns) {
                throw ValidationException::withMessages(['cursor' => 'Invalid pagination cursor.']);
            }
            foreach ($keys as $column => $value) {
                $valid = $column === 'created_at'
                    ? $value === null || (is_string($value) && preg_match('/\A\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?\z/', $value))
                    : is_int($value) && ($column !== 'id' || $value > 0);
                if (! $valid) {
                    throw ValidationException::withMessages(['cursor' => 'Invalid pagination cursor.']);
                }
            }

            $query->where(function (Builder $after) use ($query, $keys, $order, $columns): void {
                foreach ($columns as $index => $column) {
                    $value = $keys[$column];
                    if ($value === null) {
                        continue;
                    }
                    $after->orWhere(function (Builder $branch) use ($query, $column, $value, $keys, $order, $columns, $index): void {
                        foreach (array_slice($columns, 0, $index) as $previous) {
                            $branch->where($query->qualifyColumn($previous), $keys[$previous]);
                        }
                        $qualified = $query->qualifyColumn($column);
                        $branch->where(function (Builder $comparison) use ($qualified, $column, $order, $value): void {
                            $comparison->where($qualified, $order[$column] === 'desc' ? '<' : '>', $value);
                            if ($column === 'created_at') {
                                $comparison->orWhereNull($qualified);
                            }
                        });
                    });
                }
            });
        }

        foreach ($order as $column => $direction) {
            $qualified = $query->qualifyColumn($column);
            if ($column === 'created_at') {
                $query->orderByRaw("CASE WHEN {$qualified} IS NULL THEN 1 ELSE 0 END");
            }
            $query->orderBy($qualified, $direction);
        }
        $rows = $query->limit(self::SIZE + 1)->get();
        $page = $rows->take(self::SIZE);
        $next = null;
        if ($rows->count() > self::SIZE) {
            $keys = [];
            foreach ($columns as $column) {
                $keys[$column] = $column === 'created_at'
                    ? $page->last()->getRawOriginal($column)
                    : (int) $page->last()->getAttribute($column);
            }
            $next = rtrim(strtr(base64_encode(json_encode(['scope' => $scope, 'keys' => $keys], JSON_THROW_ON_ERROR)), '+/', '-_'), '=');
        }

        return [$page, $next];
    }
}
