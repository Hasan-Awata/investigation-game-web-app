<?php

namespace App\Http\Requests\Admin;

use App\Enums\EvidenceType;
use App\Support\EvidenceTemplateCatalog;
use App\Support\MediaValidationRules;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Validator as Validation;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Enum;
use Illuminate\Validation\Validator;

class EvidenceRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    protected function prepareForValidation(): void
    {
        $metadata = $this->input('metadata');
        if (! is_string($metadata)) {
            return;
        }

        $raw = trim($metadata);
        if ($raw === '') {
            $this->merge(['metadata' => null]);

            return;
        }

        if ($raw[0] === '{' && is_array($decoded = json_decode($raw, true))) {
            $this->merge(['metadata' => $decoded]);
        }
    }

    public function withValidator(Validator $validator): void
    {
        $validator->after(function (Validator $validator): void {
            $existing = $this->route('evidence');
            $inputType = $this->input('evidence_type');
            $type = is_string($inputType) ? EvidenceType::tryFrom($inputType) : $existing?->evidence_type;
            $uploads = $this->templateUploads();
            $metadataProvided = $this->exists('metadata');
            $sameRecordScope = $existing && $type === $existing->evidence_type && (int) $this->input('case_id') === $existing->case_id;
            $storedMetadata = $existing?->metadata ?? [];
            $metadata = $metadataProvided ? $this->input('metadata') : ($sameRecordScope ? $storedMetadata : null);
            $hasTemplate = is_array($metadata) && array_key_exists('template', $metadata);

            if (! $metadataProvided && ! $sameRecordScope && (array_key_exists('template', $storedMetadata) || array_key_exists('doc', $storedMetadata))) {
                $validator->errors()->add('metadata.template', 'Include evidence metadata when changing the case or type of a paper record.');
            } elseif ($hasTemplate || $type?->isPaper()) {
                foreach (EvidenceTemplateCatalog::errors($hasTemplate ? $metadata['template'] : null, $type?->value ?? '', $uploads) as $path => $messages) {
                    foreach ($messages as $message) {
                        $validator->errors()->add($path, $message);
                    }
                }
            }
            if (is_array($metadata) && array_key_exists('doc', $metadata)) {
                $validator->errors()->add('metadata.doc', 'Convert the legacy document to a template before saving.');
            }
            if (count($uploads) > 20) {
                $validator->errors()->add('template_images', 'Upload up to 20 template images per request.');
            }
            foreach ($uploads as $path => $file) {
                $uploadValidator = Validation::make(['image' => $file], ['image' => ['required', ...MediaValidationRules::IMAGE]]);
                foreach ($uploadValidator->errors()->get('image') as $message) {
                    $validator->errors()->add("template_images.{$path}", $message);
                }
            }
            if ($uploads && (! $metadataProvided || ! $hasTemplate)) {
                $validator->errors()->add('template_images', 'Include template metadata when attaching images.');
            }

            if ($this->hasFile('audio') && $type !== EvidenceType::Audio) {
                $validator->errors()->add('audio', 'Audio files can only be uploaded for audio evidence.');
            }

            if ($this->hasFile('image') && $type !== EvidenceType::Image) {
                $validator->errors()->add('image', 'Direct image uploads are only supported for image evidence.');
            }
        });
    }

    public function templateUploads(): array
    {
        $files = $this->file('template_images', []);

        return is_array($files) ? Arr::dot($files) : [];
    }

    public function rules(): array
    {
        $evidence = $this->route('evidence');

        return [
            'case_id' => $evidence
                ? ['required', 'integer', Rule::in([$evidence->case_id])]
                : ['required', 'exists:cases,id'],
            'title' => ['required', 'string', 'max:255'],
            'description' => ['nullable', 'string'],
            'evidence_type' => ['required', new Enum(EvidenceType::class)],
            'metadata' => ['nullable', 'array'],
            'is_initial' => ['required', 'boolean'],
            'is_vital_for_conviction' => ['required', 'boolean'],
            'image' => ['nullable', ...MediaValidationRules::IMAGE],
            'audio' => ['nullable', ...MediaValidationRules::AUDIO],
            'template_images' => ['sometimes', 'array', 'max:20'],
            'img_url' => ['nullable', 'string', 'max:2048'],
            'audio_url' => ['nullable', 'string', 'max:2048'],
            'clear_img' => ['nullable', 'boolean'],
            'clear_audio' => ['nullable', 'boolean'],
            'store_locally' => ['sometimes', 'boolean'],
        ];
    }

    public function messages(): array
    {
        return ['case_id.in' => 'This evidence belongs to its original case.'];
    }
}
