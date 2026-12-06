<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class RoomUser extends Model
{
    protected $hidden = ['departure_generation', 'joined_revision'];

    protected $fillable = [
        'room_id',
        'user_id',
        'role',
        'joined_at',
        'joined_revision',
    ];

    protected $casts = [
        'joined_at' => 'datetime',
        'joined_revision' => 'integer',
    ];

    public function room(): BelongsTo
    {
        return $this->belongsTo(GameRoom::class, 'room_id');
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
