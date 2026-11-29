<?php

namespace App\Models;

use App\Models\Concerns\HasMediaUrls;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Relations\HasManyThrough;

class GameCase extends Model
{
    use HasMediaUrls;
    protected $table = 'cases';

    protected $attributes = ['price_usd_cents' => null];

    protected $fillable = [
        'price_usd_cents',
        'title',
        'story',
        'map_url', 
        'min_player_XP',
        'XP_on_solve',
        'img_url',
        'rating_stars',
        'age_rating',
        'estimated_playtime',
        'difficulty',
        'tags',
        'author_name',
        'is_published',
    ];

    protected function casts(): array
    {
        return [
            'price_usd_cents' => 'integer',
            'tags' => 'array',
            'is_published' => 'boolean',
        ];
    }

    protected function mapUrl(): Attribute
    {
        return Attribute::make(
            get: fn (?string $value) => $this->formatMediaUrl($value),
        );
    }

    public function levels(): HasManyThrough
    {
        return $this->hasManyThrough(Level::class, Zone::class, 'case_id', 'zone_id');
    }

    public function zones(): HasMany
    {
        return $this->hasMany(Zone::class, 'case_id');
    }

    public function evidences(): HasMany
    {
        return $this->hasMany(Evidence::class, 'case_id');
    }

    public function investigationRequests(): HasMany
    {
        return $this->hasMany(InvestigationRequest::class, 'case_id');
    }

    public function rooms(): HasMany
    {
        return $this->hasMany(GameRoom::class, 'case_id');
    }

    public function users(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'case_user', 'case_id', 'user_id')
            ->withPivot('status', 'completed_at')
            ->withTimestamps();
    }

    public function characters(): HasMany
    {
        return $this->hasMany(Character::class, 'case_id');
    }

}
