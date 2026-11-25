<?php

namespace App\Http\Requests\Admin;

use App\Models\Zone;
use Illuminate\Database\Query\Builder;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateQuestionRequest extends FormRequest
{
    use QuestionRequestTrait;

    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        $caseId = $this->route('question')->level->zone->case_id;

        return [
            ...$this->questionRules(),
            'level_id' => [
                'bail',
                'required',
                $this->wireInteger(1),
                Rule::exists('levels', 'id')->where(fn (Builder $query) => $query->whereIn(
                    'zone_id',
                    Zone::query()->where('case_id', $caseId)->select('id'),
                )),
            ],
        ];
    }

    public function messages(): array
    {
        return ['level_id.exists' => 'Choose a level in this case.'];
    }
}
