<?php

namespace App\Http\Requests\Admin;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateCharacterRequest extends FormRequest
{
    use CharacterRequestTrait;

    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            ...$this->characterRules(),
            'case_id' => ['required', 'integer', Rule::in([$this->route('character')->case_id])],
        ];
    }

    public function messages(): array
    {
        return ['case_id.in' => 'This character belongs to its original case.'];
    }
}
