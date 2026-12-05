<?php

namespace App\Http\Requests\Admin;

use App\Support\MediaValidationRules;
use Illuminate\Validation\ValidationException;

trait CaseRequestTrait
{
    public function casePriceAttributes(): array
    {
        $data = $this->validated();
        if (! array_key_exists('price_usd', $data)) {
            return [];
        }

        if ($data['price_usd'] === null) {
            return ['price_usd_cents' => null];
        }

        [$whole, $fraction] = array_pad(explode('.', $data['price_usd']), 2, '');
        $cents = ltrim($whole.str_pad($fraction, 2, '0'), '0');
        if (strlen($cents) > 10 || (strlen($cents) === 10 && strcmp($cents, '4294967295') > 0)) {
            throw ValidationException::withMessages(['price_usd' => 'The price exceeds the supported maximum.']);
        }

        return ['price_usd_cents' => (int) $cents];
    }

    protected function caseRules(): array
    {
        return [
            'price_usd' => ['sometimes', 'nullable', 'string', 'regex:/\A[0-9]+(?:\.[0-9]{1,2})?\z/'],
            'title' => ['required', 'string', 'max:255'],
            'story' => ['required', 'string'],
            'map_url' => ['prohibited'],
            'XP_on_solve' => ['required', 'integer', 'min:0'],
            'rating_stars' => ['required', 'numeric', 'min:0', 'max:5'],
            'age_rating' => ['required', 'string', 'max:50'],
            'estimated_playtime' => ['required', 'string', 'max:100'],
            'difficulty' => ['required', 'string', 'max:50'],
            'tags' => ['nullable', 'string'],
            'author_name' => ['required', 'string', 'max:100'],
            'image' => ['nullable', ...MediaValidationRules::IMAGE],
            'map' => ['nullable', ...MediaValidationRules::IMAGE],
            'clear_map' => ['sometimes', 'boolean'],
            'is_published' => ['required', 'boolean'],
            'store_locally' => ['sometimes', 'boolean'],
        ];
    }
}
