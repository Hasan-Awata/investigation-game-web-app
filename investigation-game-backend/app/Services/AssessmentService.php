<?php

namespace App\Services;

use App\Enums\CaseUserStatus;
use App\Enums\RoomStatus;
use App\Models\Character;
use App\Models\Evidence;
use App\Models\GameRoom;
use App\Models\User;
use App\Support\Result;
use Illuminate\Support\Facades\DB;

class AssessmentService
{
    public function __construct(private readonly RoomUpdates $updates) {}

    /** The caller holds the room lock inside its gameplay transaction. */
    public function deductManagementTrust(
        GameRoom $room,
        int $requestedLoss,
        string $reason,
        int $caught = 0,
        int $innocents = 0,
    ): array {
        $result = $this->applyTrustLoss($room, $requestedLoss, $caught, $innocents);
        if ($result['trust_loss'] > 0) {
            $result['update'] = $this->publishVerdict($room, $result, $reason);
        }

        return $result;
    }

    private function applyTrustLoss(GameRoom $room, int $requestedLoss, int $caught, int $innocents): array
    {
        if ($room->status !== RoomStatus::Active) {
            throw new \LogicException('Management Trust can only change in an active room.');
        }

        $loss = min($room->management_trust, max(0, $requestedLoss));
        $remaining = $room->management_trust - $loss;
        if ($loss === 0) {
            return ['trust_loss' => 0, 'management_trust' => $remaining];
        }

        $room->update(['management_trust' => $remaining]);

        $result = ['trust_loss' => $loss, 'management_trust' => $remaining];
        if ($remaining === 0) {
            $total = Character::query()->where('case_id', $room->case_id)->where('is_guilty', true)->count();
            $stats = $this->generateFinalStats($room, 0, $caught, $total, $innocents);
            $stats['failure_reason'] = CaseUserStatus::FailedTrust->value;
            $result['stats'] = $this->conclude($room, RoomStatus::Failed, $stats, CaseUserStatus::FailedTrust, 0);
        }

        return $result;
    }

    private function rejectVerdict(GameRoom $room, string $message, int $caught, int $innocents): Result
    {
        $trust = $this->applyTrustLoss($room, 25, $caught, $innocents);
        if ($trust['management_trust'] === 0) {
            return Result::success(['status' => 'failed_final', 'message' => $message] + $trust);
        }

        return Result::success(['status' => 'failed', 'message' => $message] + $trust);
    }

    /**
     * Possession of all vital evidence satisfies the conviction requirement.
     * If a client explicitly submits evidence presentation, that set must also
     * contain every vital item and each presented item must be possessed.
     */
    public function evaluateFinalVerdict(
        GameRoom $room,
        array $submittedCharacterIds,
        ?array $presentedEvidenceIds = null
    ): Result {
        return DB::transaction(function () use ($room, $submittedCharacterIds, $presentedEvidenceIds) {
            $room = GameRoom::where('id', $room->id)->lockForUpdate()->firstOrFail();
            $result = $this->evaluate($room, $submittedCharacterIds, $presentedEvidenceIds);
            if ($result->isFailure()) {
                return $result;
            }

            return Result::success($result->value + ['update' => $this->publishVerdict($room, $result->value, 'verdict')]);
        });
    }

    private function publishVerdict(GameRoom $room, array $result, string $reason): array
    {
        $patch = [];
        if (($result['trust_loss'] ?? 0) > 0) {
            $patch['management_trust'] = $room->management_trust;
        }
        if ($room->status !== RoomStatus::Active) {
            $patch['status'] = $room->status->value;
            $patch['final_stats'] = $room->final_stats;
            $patch['users'] = RoomUpdates::members($room);
        }
        $notice = $room->status !== RoomStatus::Active && isset($result['message'])
            ? ['type' => 'verdict', 'message' => $result['message']]
            : ['type' => 'trust', 'loss' => $result['trust_loss'], 'reason' => $reason];

        return $this->updates->publish($room, $patch, $notice);
    }

    private function evaluate(GameRoom $room, array $submittedCharacterIds, ?array $presentedEvidenceIds): Result
    {
        $case = $room->gameCase;

        if ($room->status !== RoomStatus::Active) {
            return Result::failure('This investigation has already been concluded.');
        }

        $unlockedCharIds = $room->getUnlockedCharacterIds();
        if ($unlockedCharIds === []) {
            return Result::failure('Discover at least one character before closing the case.');
        }

        $submittedCharacterIds = array_unique(array_map('intval', $submittedCharacterIds));
        if (array_diff($submittedCharacterIds, $unlockedCharIds)) {
            return Result::failure('You cannot indict suspects who have not yet been discovered in your investigation.');
        }

        $allPossessedEvidenceIds = $room->getPossessedEvidenceIds();
        if ($presentedEvidenceIds !== null) {
            $presentedEvidenceIds = array_unique(array_map('intval', $presentedEvidenceIds));
            if (array_diff($presentedEvidenceIds, $allPossessedEvidenceIds)) {
                return Result::failure('You cannot present evidence your team has not discovered.');
            }
        }

        $vitalEvidenceIds = Evidence::where('case_id', $case->id)
            ->where('is_vital_for_conviction', true)->pluck('id')->toArray();
        $missingVital = array_diff($vitalEvidenceIds, $allPossessedEvidenceIds);
        $totalGuiltyCount = Character::where('case_id', $case->id)->where('is_guilty', true)->count();

        if (! empty($missingVital)) {
            $stats = $this->generateFinalStats($room, 0, 0, $totalGuiltyCount, 0);
            $stats = $this->conclude($room, RoomStatus::Failed, $stats, CaseUserStatus::FailedNoProof, 0);

            $message = 'INSTANT FAILURE: The DA threw out the case due to lack of definitive proof. You failed to uncover vital evidence.';

            return Result::success([
                'status' => 'failed_final',
                'message' => $message,
                'stats' => $stats,
            ]);
        }

        if ($presentedEvidenceIds !== null && array_diff($vitalEvidenceIds, $presentedEvidenceIds)) {
            return Result::failure('The final case must present every piece of vital evidence.');
        }

        $trueGuiltyIds = Character::where('case_id', $case->id)->where('is_guilty', true)->pluck('id')->toArray();

        $innocentsSubmitted = array_diff($submittedCharacterIds, $trueGuiltyIds);
        $missedGuilty = array_diff($trueGuiltyIds, $submittedCharacterIds);
        $correctGuesses = array_intersect($submittedCharacterIds, $trueGuiltyIds);

        $innocentMessage = '';
        if (count($innocentsSubmitted) > 0) {
            $innocentNames = Character::whereIn('id', $innocentsSubmitted)->pluck('name')->toArray();
            $verb = count($innocentNames) > 1 ? 'were' : 'was';
            $innocentMessage = ' '.implode(', ', $innocentNames)." {$verb} found innocent.";
        }

        if ($totalGuiltyCount === 0) {
            if (count($submittedCharacterIds) === 0) {
                $stats = $this->generateFinalStats($room, $case->XP_on_solve, 0, 0, 0);
                $stats = $this->conclude($room, RoomStatus::Solved, $stats, CaseUserStatus::SolvedPerfect, $case->XP_on_solve);

                $message = 'PERFECT WIN: You successfully proved that no foul play was involved. Case closed.';

                return Result::success([
                    'status' => 'success',
                    'message' => $message,
                    'stats' => $stats,
                ]);
            }

            return $this->rejectVerdict(
                $room,
                'The DA has rejected your indictment. Are you certain a murder was even committed?'.$innocentMessage,
                0,
                count($innocentsSubmitted),
            );
        }

        if (count($missedGuilty) === 0 && count($innocentsSubmitted) === 0) {
            $stats = $this->generateFinalStats($room, $case->XP_on_solve, count($correctGuesses), $totalGuiltyCount, 0);
            $stats = $this->conclude($room, RoomStatus::Solved, $stats, CaseUserStatus::SolvedPerfect, $case->XP_on_solve);

            $message = 'PERFECT WIN: You successfully identified all perpetrators with irrefutable proof. Case closed.';

            return Result::success([
                'status' => 'success',
                'message' => $message,
                'stats' => $stats,
            ]);
        }

        if (count($missedGuilty) === 0 && count($innocentsSubmitted) > 0) {
            $innocentsAccusedCount = count($innocentsSubmitted);
            $totalInnocentsInCase = Character::where('case_id', $case->id)->where('is_guilty', false)->count();
            $deductionPerInnocent = $totalInnocentsInCase > 0 ? (int) ceil(100 / $totalInnocentsInCase) : 100;
            $totalDeduction = min(100, $deductionPerInnocent * $innocentsAccusedCount);
            $multiplier = max(0, 100 - $totalDeduction) / 100;

            $xpPayload = (int) floor($case->XP_on_solve * $multiplier);
            $stats = $this->generateFinalStats($room, $xpPayload, count($correctGuesses), $totalGuiltyCount, $innocentsAccusedCount);

            $stats = $this->conclude($room, RoomStatus::Solved, $stats, CaseUserStatus::SolvedPartial, $xpPayload);

            $message = 'PARTIAL WIN: You successfully caught all perpetrators, but collateral damage was done.'.$innocentMessage;

            return Result::success([
                'status' => 'success',
                'message' => $message,
                'stats' => $stats,
            ]);
        }

        $unpossessedMissedGuilty = array_diff($missedGuilty, $unlockedCharIds);

        if (count($unpossessedMissedGuilty) > 0) {
            $stats = $this->generateFinalStats($room, 0, count($correctGuesses), $totalGuiltyCount, count($innocentsSubmitted));
            $stats = $this->conclude($room, RoomStatus::Failed, $stats, CaseUserStatus::FailedIncomplete, 0);

            $message = 'INSTANT FAILURE: The true masterminds were never even on your radar. The remaining guilty people have escaped.'.$innocentMessage;

            return Result::success([
                'status' => 'failed_final',
                'message' => $message,
                'stats' => $stats,
            ]);
        }

        return $this->rejectVerdict(
            $room,
            'The DA has rejected your indictment. Your investigation has uncovered guilty people you have yet to accuse.'.$innocentMessage,
            count($correctGuesses),
            count($innocentsSubmitted),
        );
    }

    private function conclude(GameRoom $room, RoomStatus $status, array $stats, CaseUserStatus $result, int $xp): array
    {
        $room->update(['status' => $status, 'final_stats' => $stats]);
        $stats['xp_awards'] = $this->finalizeCaseForParticipants($room, $result->value, $xp);
        $room->update(['final_stats' => $stats]);

        return $stats;
    }

    /** @return array<int, int> Actual awards, including replay reductions, by participant. */
    private function finalizeCaseForParticipants(GameRoom $room, string $finalStatus, int $xpGained): array
    {
        $userIds = $room->users()->orderBy('user_id')->pluck('user_id');
        foreach ($userIds as $userId) {
            User::query()->whereKey($userId)->lockForUpdate()->firstOrFail();
        }
        $case = $room->gameCase;
        $awards = [];

        foreach ($userIds as $userId) {
            $existingRecord = DB::table('case_user')
                ->where('user_id', $userId)
                ->where('case_id', $case->id)
                ->lockForUpdate()
                ->first();

            $previousStatus = $existingRecord->status ?? null;
            $actualXpToAward = 0;

            if (! $existingRecord) {
                $actualXpToAward = $xpGained;
            } else {
                $isPreviousWin = in_array($previousStatus, [
                    CaseUserStatus::SolvedPerfect->value,
                    CaseUserStatus::SolvedPartial->value,
                ]);

                if ($isPreviousWin) {
                    $actualXpToAward = 0;
                } else {
                    $actualXpToAward = (int) floor($xpGained / 2);
                }
            }

            if ($actualXpToAward > 0) {
                User::where('id', $userId)->increment('XP', $actualXpToAward);
            }
            $awards[(int) $userId] = $actualXpToAward;

            if ($existingRecord) {
                $protectFromDowngrade = false;

                $isNewFail = in_array($finalStatus, [
                    CaseUserStatus::FailedNoProof->value,
                    CaseUserStatus::FailedIncomplete->value,
                    CaseUserStatus::FailedTrust->value,
                ]);

                if ($previousStatus === CaseUserStatus::SolvedPerfect->value) {
                    $protectFromDowngrade = true;
                } elseif ($previousStatus === CaseUserStatus::SolvedPartial->value && $isNewFail) {
                    $protectFromDowngrade = true;
                }

                if ($protectFromDowngrade) {
                    DB::table('case_user')
                        ->where('id', $existingRecord->id)
                        ->update([
                            'completed_at' => now(),
                            'updated_at' => now(),
                        ]);
                } else {
                    DB::table('case_user')
                        ->where('id', $existingRecord->id)
                        ->update([
                            'status' => $finalStatus,
                            'completed_at' => now(),
                            'updated_at' => now(),
                        ]);
                }
            } else {
                DB::table('case_user')->insert([
                    'user_id' => $userId,
                    'case_id' => $case->id,
                    'status' => $finalStatus,
                    'completed_at' => now(),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }

        return $awards;
    }

    private function generateFinalStats(GameRoom $room, int $xpGained, int $caught, int $total, int $innocents): array
    {
        $case = $room->gameCase;
        $diff = $room->created_at->diff(now());

        if ($diff->y > 0) {
            $timeTaken = "{$diff->y} years".($diff->m > 0 ? " {$diff->m} months" : '');
        } elseif ($diff->m > 0) {
            $timeTaken = "{$diff->m} months".($diff->d > 0 ? " {$diff->d} days" : '');
        } elseif ($diff->d >= 7) {
            $weeks = (int) floor($diff->d / 7);
            $days = $diff->d % 7;
            $timeTaken = "{$weeks} weeks".($days > 0 ? " {$days} days" : '');
        } elseif ($diff->d > 0) {
            $timeTaken = "{$diff->d} days".($diff->h > 0 ? " {$diff->h} hours" : '');
        } elseif ($diff->h > 0) {
            $timeTaken = "{$diff->h} hours".($diff->i > 0 ? " {$diff->i} minutes" : '');
        } elseif ($diff->i > 0) {
            $timeTaken = "{$diff->i} ".($diff->i === 1 ? 'minute' : 'minutes');
        } else {
            $timeTaken = 'Less than a minute';
        }

        return [
            'time_taken' => $timeTaken,
            'xp_gained' => $xpGained,
            'max_xp' => $case->XP_on_solve,
            'suspects_caught' => $caught,
            'total_guilty' => $total,
            'innocents_accused' => $innocents,
        ];
    }
}
