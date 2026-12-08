<?php

namespace App\Services\Case;

use App\Models\Choice;
use App\Models\Evidence;
use App\Models\GameCase;
use App\Services\ActiveInvestigationAuthoring;
use App\Services\MediaService;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class EvidenceDeletion
{
    public function __construct(
        private readonly ActiveInvestigationAuthoring $activeInvestigations,
        private readonly MediaService $media,
    ) {}

    public function delete(Evidence $evidence): void
    {
        $removed = DB::transaction(function () use ($evidence) {
            $case = GameCase::query()->lockForUpdate()->findOrFail($evidence->case_id);
            $rooms = $this->activeInvestigations->lockActiveRooms($case);
            $current = $case->evidences()->lockForUpdate()->findOrFail($evidence->id);
            $id = (int) $current->id;

            $choices = Choice::query()->whereHas('question.level.zone', fn ($query) => $query->where('case_id', $case->id))
                ->where(fn ($query) => $query
                    ->whereJsonContains('outcomes->unlock_evidence', $id)
                    ->orWhereJsonContains('outcomes->unlock_evidence', (string) $id)
                    ->orWhereJsonContains('requirements->required_evidence', $id)
                    ->orWhereJsonContains('requirements->required_evidence', (string) $id))
                ->orderBy('id')->limit(11)->pluck('id');

            $inActiveRoom = $rooms->isNotEmpty() && DB::table('room_evidences')
                ->where('evidence_id', $id)->whereIntegerInRaw('room_id', $rooms)->exists();
            $messages = [];
            if ($choices->isNotEmpty()) {
                $ids = $choices->take(10)->implode(', ');
                $more = $choices->count() > 10 ? ' and other choices' : '';
                $messages[] = "Remove this evidence from choices {$ids}{$more} before deleting it.";
            }
            if ($inActiveRoom) {
                $messages[] = 'An active investigation already holds this evidence. Wait until it ends before deleting the evidence.';
            }
            if ($messages !== []) {
                throw ValidationException::withMessages(['evidence' => $messages]);
            }

            $urls = [
                $current->getRawOriginal('img_url'),
                $current->getRawOriginal('audio_url'),
                ...$this->media->extractMetadataImageUrls($current->metadata),
            ];
            $current->delete();

            return $urls;
        });
        $this->media->deleteCaseOrphans($evidence->case_id, $removed);
    }
}
