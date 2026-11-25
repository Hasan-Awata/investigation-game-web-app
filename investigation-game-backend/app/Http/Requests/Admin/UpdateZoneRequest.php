<?php

namespace App\Http\Requests\Admin;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateZoneRequest extends FormRequest
{
    use ZoneRequestTrait;

    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            ...$this->zoneRules(),
            'case_id' => ['required', 'integer', Rule::in([$this->route('zone')->case_id])],
        ];
    }

    public function messages(): array
    {
        return ['case_id.in' => 'This zone belongs to its original case.'];
    }
}
