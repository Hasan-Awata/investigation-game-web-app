<?php

namespace Tests\Support;

final class ImageFixture
{
    public static function png(int $width, int $height, string $comment = ''): string
    {
        $chunk = static fn (string $type, string $data) => pack('N', strlen($data)).$type.$data.pack('N', crc32($type.$data));

        return "\x89PNG\r\n\x1a\n"
            .$chunk('IHDR', pack('NNCCCCC', $width, $height, 8, 0, 0, 0, 0))
            .($comment !== '' ? $chunk('tEXt', "Comment\0".$comment) : '')
            .$chunk('IDAT', gzcompress(str_repeat("\0", ($width + 1) * $height)))
            .$chunk('IEND', '');
    }
}
