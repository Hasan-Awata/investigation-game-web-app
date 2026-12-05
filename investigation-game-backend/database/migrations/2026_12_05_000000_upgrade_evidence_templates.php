<?php

use App\Support\EvidenceTemplateCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Check all legacy rows before starting the write pass.
        foreach ($this->rows() as $row) {
            $this->conversion($row);
        }

        DB::transaction(function (): void {
            foreach ($this->rows(lock: true) as $row) {
                $metadata = $this->conversion($row);
                if ($metadata !== null) {
                    DB::table('evidences')->where('id', $row->id)->update([
                        'evidence_type' => 'document',
                        'metadata' => json_encode($metadata, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                    ]);
                }
            }
        });
    }

    public function down(): void
    {
        throw new RuntimeException('Restore the paired database and media backup to roll back the evidence release.');
    }

    private function rows(bool $lock = false): iterable
    {
        $query = DB::table('evidences')->select('id', 'evidence_type', 'title', 'metadata');
        if ($lock) {
            $query->lockForUpdate();
        }

        return $query->lazyById(100);
    }

    private function conversion(stdClass $row): ?array
    {
        $metadata = json_decode($row->metadata ?? '{}', true, flags: JSON_THROW_ON_ERROR);
        $template = $metadata['template'] ?? null;
        if ($metadata !== null && ! is_array($metadata)) {
            $this->stop($row, 'malformed evidence metadata');
        }
        $metadata ??= [];
        if (array_key_exists('doc', $metadata) || array_key_exists('terminal', $metadata)) {
            $this->stop($row, 'legacy paper or terminal payload');
        }

        if ($row->evidence_type === 'testimony' && $template === null) {
            $values = $metadata;
            if (($values['subject_name'] ?? null) === ($values['subject'] ?? null)) {
                unset($values['subject_name']);
            } elseif (! isset($values['subject']) && isset($values['subject_name'])) {
                $values['subject'] = $values['subject_name'];
                unset($values['subject_name']);
            }
            if (array_key_exists('signature_asset', $values)) {
                $this->stop($row, 'unexpected testimony signature override');
            }
            $values['signature_asset'] = sprintf('signature_%02d', ($row->id % 19) + 1);

            return ['template' => $this->validated($row, ['id' => 'statement', 'version' => 1, 'values' => $values])];
        }

        if ($template === null && in_array($row->evidence_type, ['image', 'audio'], true)) {
            return null;
        }
        if (! is_array($template) || ! is_array($template['values'] ?? null)) {
            $this->stop($row, 'missing or malformed template');
        }

        $id = $template['id'] ?? '';
        $version = $template['version'] ?? 0;
        if (! is_string($id) || ! is_int($version)) {
            $this->stop($row, 'malformed template ID or version');
        }
        if (EvidenceTemplateCatalog::definition($id, $version) !== null) {
            $errors = EvidenceTemplateCatalog::errors($template, $row->evidence_type);
            if ($errors !== []) {
                $this->stop($row, implode(', ', array_keys($errors)));
            }

            return null;
        }

        $values = $template['values'];
        $replacement = match ([$row->evidence_type, $id, $version]) {
            ['document', 'evidence_log', 1] => $this->exhibits($row, $values),
            ['forensic', 'background_check', 3] => $this->removeLocked($row, $values, ['stamp_asset' => 'reviewed']),
            ['document', 'financial_records', 1] => $this->removeLocked($row, $values, [
                'classification' => 'نسخة مصدّقة',
                'certification' => 'طُوبقت القيود مع كشف الأمانات الأصلي',
                'stamp_asset' => 'officially_certified',
            ]),
            ['document', 'phone_records', 1] => $values,
            default => $this->stop($row, 'unrecognized evidence type or template version'),
        };
        if ($id === 'background_check' && ($replacement['fingerprint_asset'] ?? '') === '') {
            $replacement['fingerprint_asset'] = 'default';
        }

        $metadata['template'] = $this->validated($row, [
            ...$template,
            'version' => $version + 1,
            'values' => $replacement,
        ]);

        return $metadata;
    }

    private function exhibits(stdClass $row, array $values): array
    {
        $values = $this->removeLocked($row, $values, ['classification' => 'مضبوطة موثّقة']);
        $exhibits = [];
        foreach ($values as $key => $value) {
            if (preg_match('/^exhibit_([1-8])_(reference|description|photo|collected|location|condition|custody)$/D', $key, $matches)) {
                $exhibits[(int) $matches[1]][$matches[2]] = $value;
                unset($values[$key]);
            }
        }
        ksort($exhibits);
        $values['exhibits'] = array_values(array_filter($exhibits, fn (array $exhibit): bool => array_filter(
            $exhibit,
            fn (mixed $value): bool => ! is_string($value) || trim($value) !== '',
        ) !== []));

        return $values;
    }

    private function removeLocked(stdClass $row, array $values, array $locked): array
    {
        foreach ($locked as $key => $expected) {
            if (($values[$key] ?? null) !== $expected) {
                $this->stop($row, "unrecognized presentation value for {$key}");
            }
            unset($values[$key]);
        }

        return $values;
    }

    private function validated(stdClass $row, array $template): array
    {
        $errors = EvidenceTemplateCatalog::errors($template, 'document');
        if ($errors !== []) {
            $this->stop($row, implode(', ', array_keys($errors)));
        }

        return $template;
    }

    private function stop(stdClass $row, string $reason): never
    {
        throw new RuntimeException("Evidence #{$row->id} ({$row->title}): {$reason}.");
    }
};
