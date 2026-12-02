<?php

namespace App\Models;

use App\Models\Concerns\HasMediaUrls;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use App\Enums\CharacterStatus;
use App\Enums\CharacterCharge;

class Character extends Model
{
    use HasMediaUrls;
    protected $fillable = [
        'case_id',
        'zone_id',
        'name',
        'background',
        'statement',
        'img_url',
        'is_guilty',
        'charge',
        'default_status',
    ];

    protected function casts(): array
    {
        return [
            'is_guilty' => 'boolean',
            'charge' => CharacterCharge::class,
            'default_status' => CharacterStatus::class,
        ];
    }



    public function gameCase(): BelongsTo
    {
        return $this->belongsTo(GameCase::class, 'case_id');
    }

    public function zone(): BelongsTo
    {
        return $this->belongsTo(Zone::class);
    }
}
