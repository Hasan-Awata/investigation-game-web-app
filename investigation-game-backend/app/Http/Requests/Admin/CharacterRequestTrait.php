<?php

namespace App\Http\Requests\Admin;

use App\Enums\CharacterCharge;
use App\Enums\CharacterStatus;
use App\Support\MediaValidationRules;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Enum;

trait CharacterRequestTrait
{
    protected function prepareForValidation(): void
    {
        if (is_string($statement = $this->input('statement'))) {
            $this->merge(['statement' => Str::trim($statement)]);
        }
    }

    protected function characterRules(): array
    {
        return [
            'case_id' => ['bail', 'required', 'integer', 'exists:cases,id'],
            'zone_id' => ['bail', 'required', 'integer', Rule::exists('zones', 'id')->where('case_id', $this->integer('case_id'))],
            'name' => ['required', 'string', 'max:255'],
            'background' => ['nullable', 'string'],
            'statement' => ['required', 'string'],
            'is_guilty' => ['required', 'boolean'],
            'charge' => ['nullable', new Enum(CharacterCharge::class)],
            'default_status' => ['required', new Enum(CharacterStatus::class)],
            'image' => ['nullable', ...MediaValidationRules::IMAGE],
            'store_locally' => ['sometimes', 'boolean'],
        ];
    }
}
