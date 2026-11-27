<?php

namespace App\Http\Controllers;

use App\Models\GameCase;
use App\Models\GameRoom;
use App\Services\MediaService;
use App\Support\EvidenceTemplateCatalog;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

final class CaseMediaController extends Controller
{
    public function player(Request $request, GameCase $case, string $asset, GameRoomController $rooms, MediaService $media): BinaryFileResponse
    {
        $reference = "/api/case-media/{$case->id}/{$asset}";
        $roomId = $request->query('room');
        $evidenceId = $request->query('evidence');
        if ($roomId === null) {
            abort_if($evidenceId !== null, 404);
            abort_unless($case->is_published && MediaService::privateReference($case->getRawOriginal('img_url'), $case->id) === $reference, 404);
        } else {
            abort_unless(is_string($roomId) && ctype_digit($roomId), 404);
            $room = GameRoom::query()->where('case_id', $case->id)->find($roomId);
            abort_unless($room?->isParticipant((int) $request->user()->id), 404);
            if ($evidenceId !== null) {
                abort_unless(is_string($evidenceId) && ctype_digit($evidenceId), 404);
                $evidence = $room->unlockedEvidences()->where('evidences.case_id', $case->id)
                    ->where('evidences.id', $evidenceId)
                    ->first(['evidences.id', 'evidences.metadata']);
                foreach (EvidenceTemplateCatalog::imagePaths($evidence?->metadata['template'] ?? null) as $image) {
                    if (MediaService::privateReference($image, $case->id) === $reference) {
                        return $this->serve($media, $reference);
                    }
                }

                abort(404);
            }

            $payload = $rooms->show($request, $room)->getData(true)['room'] ?? [];
            abort_unless($this->visibleInRoom($payload, $reference, $media), 404);
        }

        return $this->serve($media, $reference);
    }

    public function admin(GameCase $case, string $asset, MediaService $media): BinaryFileResponse
    {
        return $this->serve($media, "/api/case-media/{$case->id}/{$asset}");
    }

    private function visibleInRoom(array $room, string $reference, MediaService $media): bool
    {
        $case = $room['game_case'] ?? [];
        $matches = fn ($value) => is_string($value) && MediaService::privateReference($value) === $reference;
        if ($matches($case['img_url'] ?? null) || $matches($case['map_url'] ?? null)) {
            return true;
        }
        foreach ($case['zones'] ?? [] as $zone) {
            foreach ($zone['levels'] ?? [] as $level) {
                if ($matches($level['img_url'] ?? null)) {
                    return true;
                }
                foreach ($level['questions'] ?? [] as $question) {
                    if ($matches($question['img_url'] ?? null)) {
                        return true;
                    }
                }
            }
        }
        foreach ([...($room['accumulated_evidences'] ?? []), ...($room['accumulated_characters'] ?? [])] as $item) {
            if ($matches($item['img_url'] ?? null) || $matches($item['audio_url'] ?? null)) {
                return true;
            }
            foreach ($media->extractMetadataImageUrls($item['metadata'] ?? null) as $value) {
                if ($matches($value)) {
                    return true;
                }
            }
        }

        return false;
    }

    private function serve(MediaService $media, string $reference): BinaryFileResponse
    {
        abort_unless(MediaService::privateReference($reference), 404);
        $path = $media->localPath($reference);
        abort_if($path === null, 404);
        $mime = match (pathinfo($path, PATHINFO_EXTENSION)) {
            'jpg', 'jpeg' => 'image/jpeg',
            'png' => 'image/png',
            'webp' => 'image/webp',
            'mp3' => 'audio/mpeg',
            'ogg' => 'audio/ogg',
            'wav' => 'audio/wav',
            default => abort(404),
        };

        return response()->file($path, [
            'Content-Type' => $mime,
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'private, no-store',
        ])->setPrivate();
    }
}
