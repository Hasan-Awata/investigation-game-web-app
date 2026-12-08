<?php

namespace App\Services\Case;

use App\Enums\EvidenceType;
use App\Models\Evidence;
use App\Models\GameCase;
use App\Services\MediaService;
use Illuminate\Validation\ValidationException;

final class EvidenceMediaReadiness
{
    public function __construct(private readonly MediaService $media) {}

    /** @return array<string, string> */
    public function errors(Evidence $evidence): array
    {
        $type = $evidence->evidence_type;
        if ($type->isPaper()) {
            return [];
        }

        $isAudio = $type === EvidenceType::Audio;
        $column = $isAudio ? 'audio_url' : 'img_url';
        $attributes = $evidence->getAttributes();
        $sources = $isAudio ? ['audio_url' => $attributes['audio_url'] ?? null] : [];
        $sources['img_url'] = $attributes['img_url'] ?? null;
        $sources['metadata.url'] = $evidence->metadata['url'] ?? null;
        foreach ($sources as $field => $source) {
            if (! is_string($source) || $source === '') {
                continue;
            }

            return $this->media->existingCaseReference(trim($source), $evidence->case_id, $isAudio) !== null
                ? []
                : [$field => $isAudio
                    ? 'Select a playable audio file from this case.'
                    : 'Select a playable image from this case.'];
        }

        return [$column => $isAudio ? 'Attach an audio recording.' : 'Attach an image.'];
    }

    public function assertCaseCanBePublished(GameCase $case): void
    {
        $messages = [];
        $evidences = $case->evidences()->whereIn('evidence_type', [EvidenceType::Image->value, EvidenceType::Audio->value])
            ->lazyById(100, 'id');
        foreach ($evidences as $evidence) {
            foreach ($this->errors($evidence) as $message) {
                if (count($messages) === 20) {
                    $messages[] = 'Review the remaining media evidence before publishing.';
                    break 2;
                }
                $messages[] = "Evidence #{$evidence->id}. {$message}";
            }
        }
        if ($messages !== []) {
            throw ValidationException::withMessages(['is_published' => $messages]);
        }
    }
}
