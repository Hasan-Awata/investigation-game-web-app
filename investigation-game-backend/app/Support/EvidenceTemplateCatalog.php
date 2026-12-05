<?php

namespace App\Support;

use Generator;

final class EvidenceTemplateCatalog
{
    private static ?array $definitions = null;

    public static function definition(string $id, int $version): ?array
    {
        self::$definitions ??= json_decode(file_get_contents(config_path('evidence-template-catalog.json')), true, flags: JSON_THROW_ON_ERROR);

        foreach (self::$definitions as $definition) {
            if ($definition['id'] === $id && $definition['version'] === $version) {
                return $definition;
            }
        }

        return null;
    }

    public static function errors(mixed $template, string $type, array $uploads = []): array
    {
        if (! is_array($template) || ! is_string($template['id'] ?? null) || ! is_int($template['version'] ?? null)
            || ! is_array($template['values'] ?? null) || array_diff(array_keys($template), ['id', 'version', 'values'])) {
            return ['metadata.template' => ['Provide a template ID, version and field values.']];
        }

        $definition = self::definition($template['id'], $template['version']);
        if ($definition === null) {
            return ['metadata.template.version' => ['This evidence template version is unavailable.']];
        }
        if (! in_array($type, $definition['types'], true)) {
            return ['metadata.template.id' => ['This template does not support the selected evidence type.']];
        }

        $errors = self::fieldErrors($definition['fields'], $template['values'], 'metadata.template.values', $uploads);
        $imageKeys = array_keys(iterator_to_array(self::imageFields($definition['fields'], $template['values'])));
        foreach (array_diff(array_keys($uploads), $imageKeys) as $key) {
            $errors["template_images.{$key}"][] = 'The upload does not match an existing template image slot.';
        }

        return $errors;
    }

    private static function fieldErrors(array $fields, array $values, string $prefix, array $uploads = []): array
    {
        $errors = [];
        foreach (array_diff(array_keys($values), array_column($fields, 'key')) as $key) {
            $errors["{$prefix}.{$key}"][] = 'This field is not defined by the template.';
        }
        foreach ($fields as $field) {
            $key = $field['key'];
            $path = "{$prefix}.{$key}";
            $value = $values[$key] ?? null;
            $empty = $value === null || $value === [] || (is_string($value) && preg_match('/^\s*$/u', $value));
            if (($field['required'] ?? false) && $empty && ! isset($uploads[$key])) {
                $errors[$path][] = 'This field is required.';

                continue;
            }
            if ($value === null || ($value === '' && $field['kind'] !== 'rows')) {
                continue;
            }
            if ($field['kind'] === 'rows') {
                if (! is_array($value) || ! array_is_list($value)) {
                    $errors[$path][] = 'Provide an ordered list of rows.';

                    continue;
                }
                $substantive = false;
                foreach ($value as $index => $row) {
                    if (! is_array($row)) {
                        $errors["{$path}.{$index}"][] = 'Provide row field values.';

                        continue;
                    }
                    $rowUploads = [];
                    foreach ($field['fields'] as $column) {
                        $columnKey = $column['key'];
                        if (isset($uploads["{$key}.{$index}.{$columnKey}"])) {
                            $rowUploads[$columnKey] = $uploads["{$key}.{$index}.{$columnKey}"];
                        }
                        $content = $row[$columnKey] ?? null;
                        if ($column['kind'] !== 'image' && is_string($content) && preg_match('/\S/u', $content)) {
                            $substantive = true;
                        }
                    }
                    $errors += self::fieldErrors($field['fields'], $row, "{$path}.{$index}", $rowUploads);
                }

                if (($field['substantive'] ?? false) && ! $substantive) {
                    $errors[$path][] = 'Provide at least one exhibit with details.';
                }

                continue;
            }
            if (! is_string($value)) {
                $errors[$path][] = 'Provide a text value.';
            } elseif ($field['kind'] === 'asset' && ! in_array($value, $field['assetIds'], true)) {
                $errors[$path][] = 'Choose an asset from the available options.';
            } elseif ($field['kind'] === 'choice' && ! array_key_exists($value, $field['options'])) {
                $errors[$path][] = 'Choose one of the available options.';
            } elseif ($field['kind'] === 'date' && ! self::isDate($value)) {
                $errors[$path][] = 'Provide a valid date in YYYY-MM-DD format.';
            } elseif (mb_strlen($value) > ($field['max'] ?? 2048)) {
                $errors[$path][] = 'This value exceeds the field length limit.';
            }
        }

        return $errors;
    }

    private static function isDate(string $value): bool
    {
        return preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $value, $parts)
            && checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1]);
    }

    public static function imagePaths(mixed $template): Generator
    {
        if (! is_array($template) || ! is_string($template['id'] ?? null) || ! is_int($template['version'] ?? null)) {
            return;
        }
        $definition = self::definition($template['id'], $template['version']);
        $values = $template['values'] ?? [];
        if (! is_array($values)) {
            return;
        }

        foreach (self::imageFields($definition['fields'] ?? [], $values) as $path => $value) {
            if (is_string($value) && $value !== '') {
                yield "template.values.{$path}" => $value;
            }
        }
    }

    private static function imageFields(array $fields, array $values, string $prefix = ''): Generator
    {
        foreach ($fields as $field) {
            $key = $field['key'];
            $value = $values[$key] ?? null;
            if ($field['kind'] === 'image') {
                yield $prefix.$key => $value;
            } elseif ($field['kind'] === 'rows' && is_array($value) && array_is_list($value)) {
                foreach ($value as $index => $row) {
                    if (is_array($row)) {
                        yield from self::imageFields($field['fields'], $row, "{$prefix}{$key}.{$index}.");
                    }
                }
            }
        }
    }

    public static function withDefaults(array $template): array
    {
        $definition = self::definition($template['id'], $template['version']);
        foreach ($definition['fields'] ?? [] as $field) {
            $key = $field['key'];
            if (isset($field['default']) && ! array_key_exists($key, $template['values'])) {
                $template['values'][$key] = $field['default'];
            }
        }

        return $template;
    }
}
