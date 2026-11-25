<?php

namespace App\Http\Requests\Admin;

use App\Enums\CharacterStatus;
use App\Support\MediaValidationRules;
use Closure;
use Illuminate\Validation\Rules\Enum;

trait QuestionRequestTrait
{
    protected function wireInteger(int $minimum, int $maximum = 9007199254740991): Closure
    {
        return static function (string $attribute, mixed $value, Closure $fail) use ($minimum, $maximum): void {
            if ((! is_int($value) && (! is_string($value) || ! preg_match('/^(?:0|[1-9][0-9]*)$/D', $value)))
                || $value < $minimum || $value > $maximum) {
                $fail('The :attribute field must be a whole number in the allowed range.');
            }
        };
    }

    protected function questionRules(): array
    {
        $id = $this->wireInteger(1);

        return [
            'level_id' => ['bail', 'required', $id, 'exists:levels,id'],
            'order_index' => ['nullable', 'integer', 'min:0'],
            'text' => ['required', 'string'],
            'image' => ['nullable', ...MediaValidationRules::IMAGE],
            'choices' => ['nullable', 'array', 'list'],
            'choices.*' => ['required', 'array:id,text,outcomes,requirements'],
            'choices.*.id' => ['nullable', $id, 'distinct'],
            'choices.*.text' => ['required', 'string', 'max:255'],
            'choices.*.outcomes' => ['nullable', 'array:feedback,next_question_id,trust_loss,unlock_evidence,unlock_levels,unlock_location_points,character_updates'],
            'choices.*.outcomes.feedback' => ['nullable', 'string'],
            'choices.*.outcomes.next_question_id' => ['nullable', $id],
            'choices.*.outcomes.trust_loss' => ['sometimes', $this->wireInteger(0, 100)],
            'choices.*.outcomes.unlock_evidence' => ['nullable', 'array', 'list'],
            'choices.*.outcomes.unlock_evidence.*' => ['required', $id],
            'choices.*.outcomes.unlock_levels' => ['nullable', 'array', 'list'],
            'choices.*.outcomes.unlock_levels.*' => ['required', $id],
            'choices.*.outcomes.unlock_location_points' => ['nullable', 'array', 'list'],
            'choices.*.outcomes.unlock_location_points.*' => ['required', $id],
            'choices.*.outcomes.character_updates' => ['nullable', 'array', 'list'],
            'choices.*.outcomes.character_updates.*' => ['required', 'array:id,status,is_unlocked'],
            'choices.*.outcomes.character_updates.*.id' => ['required', $id],
            'choices.*.outcomes.character_updates.*.status' => ['sometimes', new Enum(CharacterStatus::class)],
            'choices.*.outcomes.character_updates.*.is_unlocked' => ['sometimes', 'boolean'],
            'choices.*.requirements' => ['nullable', 'array:required_evidence,required_choices'],
            'choices.*.requirements.required_evidence' => ['nullable', 'array', 'list'],
            'choices.*.requirements.required_evidence.*' => ['required', $id],
            'choices.*.requirements.required_choices' => ['nullable', 'array', 'list'],
            'choices.*.requirements.required_choices.*' => ['required', $id],
            'store_locally' => ['required', 'boolean'],
        ];
    }
}
