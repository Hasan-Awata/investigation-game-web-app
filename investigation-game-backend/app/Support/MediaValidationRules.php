<?php

namespace App\Support;

final class MediaValidationRules
{
    private const IMAGE_FILE = ['image', 'mimes:jpeg,png,jpg,webp', 'max:4096'];

    private const MAX_IMAGE_DIMENSIONS = 'max_width=4096,max_height=4096';

    public const IMAGE = [...self::IMAGE_FILE, 'dimensions:'.self::MAX_IMAGE_DIMENSIONS];

    public const MAP = [...self::IMAGE_FILE, 'dimensions:min_width=1280,min_height=720,'.self::MAX_IMAGE_DIMENSIONS];

    public const AUDIO = ['file', 'mimetypes:audio/mpeg,audio/mp3,audio/ogg,audio/wav,audio/x-wav,audio/vnd.wave,audio/wave', 'max:10240'];
}
