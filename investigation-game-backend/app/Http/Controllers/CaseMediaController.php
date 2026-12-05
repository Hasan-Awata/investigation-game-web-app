<?php

namespace App\Http\Controllers;

use App\Models\GameCase;
use App\Models\GameRoom;
use App\Services\MediaService;
use App\Services\RoomContent;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

final class CaseMediaController extends Controller
{
    public function player(Request $request, GameCase $case, string $asset, RoomContent $content, MediaService $media): BinaryFileResponse
    {
        $reference = "/api/case-media/{$case->id}/{$asset}";
        $roomId = $request->query('room');
        $evidenceId = $request->query('evidence');
        if ($roomId === null) {
            abort_if($evidenceId !== null, 404);
            abort_unless($case->is_published && MediaService::privateReference($case->getRawOriginal('img_url'), $case->id) === $reference, 404);
        } else {
            abort_unless(is_string($roomId) && ctype_digit($roomId), 404);
            abort_unless($evidenceId === null || (is_string($evidenceId) && ctype_digit($evidenceId)), 404);

            return DB::transaction(function () use ($request, $case, $roomId, $evidenceId, $reference, $media, $content) {
                $room = GameRoom::query()->where('case_id', $case->id)->sharedLock()->find($roomId);
                abort_unless($room?->isParticipant((int) $request->user()->id), 404);
                abort_unless($content->allowsMedia($room, $reference, $evidenceId === null ? null : (int) $evidenceId, $media), 404);

                return $this->serve($media, $reference);
            }, 3);
        }

        return $this->serve($media, $reference);
    }

    public function admin(GameCase $case, string $asset, MediaService $media): BinaryFileResponse
    {
        return $this->serve($media, "/api/case-media/{$case->id}/{$asset}");
    }

    private function serve(MediaService $media, string $reference): BinaryFileResponse
    {
        abort_unless(MediaService::privateReference($reference) === $reference, 404);
        $path = $media->localPath($reference);
        abort_if($path === null, 404);
        $mime = $media->detectMimeType($path);
        abort_if($mime === null, 404);

        return response()->file($path, [
            'Content-Type' => $mime,
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'private, no-store',
        ])->setPrivate();
    }
}
