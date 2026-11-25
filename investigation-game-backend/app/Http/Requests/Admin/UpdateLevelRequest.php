<?php

namespace App\Http\Requests\Admin;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateLevelRequest extends FormRequest
{
    use LevelRequestTrait;

    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        $caseId = $this->route('level')->zone->case_id;

        return [
            ...$this->levelRules(),
            'zone_id' => ['required', 'integer', Rule::exists('zones', 'id')->where('case_id', $caseId)],
        ];
    }

    public function messages(): array
    {
        return ['zone_id.exists' => 'Choose a zone in this case.'];
    }
}
