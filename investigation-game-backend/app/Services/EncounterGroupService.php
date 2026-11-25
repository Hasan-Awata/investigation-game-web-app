<?php

namespace App\Services;

use App\Enums\LevelPresentationType;
use App\Enums\RoomStatus;
use App\Models\EncounterGroup;
use App\Models\EncounterGroupMember;
use App\Models\GameCase;
use App\Models\GameRoom;
use App\Models\Level;
use App\Models\Question;
use App\Models\RoomVote;
use App\Models\User;
use App\Models\Choice;
use App\Models\Evidence;
use App\Jobs\FinalizeEncounterQuestion;
use App\Events\EncounterGroupUpdated;
use App\Events\ItemsUnlocked;
use App\Events\LevelTransitioned;
use App\Support\Concerns\BroadcastsAfterCommit;
use App\Support\Result;
use Illuminate\Support\Facades\DB;

class EncounterGroupService
{
    use BroadcastsAfterCommit;

    public function __construct(private readonly LocationInspectionService $locationInspections) {}

    public function closeForConcludedRoom(GameRoom $room): int
    {
        return DB::transaction(function () use ($room): int {
            $room = GameRoom::query()->whereKey($room->id)->lockForUpdate()->firstOrFail();
            if ($room->status === RoomStatus::Active) return 0;

            $groups = $room->encounterGroups()->where('status', 'active')->orderBy('id')->lockForUpdate()->get();
            foreach ($groups as $group) {
                $this->releaseActiveMembers($group);
                $group->update([
                    'status' => $room->status === RoomStatus::Solved ? 'completed' : 'failed',
                    'active_room_id' => null,
                    'active_level_id' => null,
                    'finalizes_at' => null,
                    'completed_at' => now(),
                ]);
                $this->broadcastAfterCommit(new EncounterGroupUpdated($group->fresh()));
            }

            return $groups->count();
        });
    }

    public function start(GameRoom $room, Level $level, User $user): Result
    {
        return DB::transaction(function () use ($room, $level, $user): Result {
            $room = GameRoom::query()->whereKey($room->id)->lockForUpdate()->firstOrFail();
            GameCase::query()->whereKey($room->case_id)->sharedLock()->firstOrFail();
            User::query()->whereKey($user->id)->lockForUpdate()->firstOrFail();
            $level = Level::query()->with('zone')->whereKey($level->id)->firstOrFail();

            if ($room->status !== RoomStatus::Active || !$room->isParticipant((int) $user->id)) {
                return Result::failure('You cannot start an encounter in this room.');
            }
            if ($level->presentation_type !== LevelPresentationType::Interrogation || (int) $level->zone?->case_id !== (int) $room->case_id) {
                return Result::failure('This level is not an interrogation in the active case.');
            }
            if (!$room->isLevelUnlocked((int) $level->id) || $room->completedLevels()->whereKey($level->id)->exists()) {
                return Result::failure('This interrogation is unavailable.');
            }
            if ($level->required_request_id && !$room->completedRequests()->where('request_id', $level->required_request_id)->exists()) {
                return Result::failure('The required procedural request has not been completed.');
            }
            if (EncounterGroupMember::query()->where('user_id', $user->id)->whereNull('left_at')->exists()) {
                return Result::failure('Leave your current encounter before starting another.');
            }
            if (EncounterGroup::query()->where('room_id', $room->id)->where('level_id', $level->id)->where('status', 'active')->exists()) {
                return Result::failure('An active group already exists; join it explicitly.');
            }

            $question = $this->nextUnresolvedQuestion($room, $level);
            if (!$question) {
                return Result::failure('This interrogation has no unresolved question.');
            }

            $group = EncounterGroup::query()->create([
                'room_id' => $room->id,
                'level_id' => $level->id,
                'creator_user_id' => $user->id,
                'active_room_id' => $room->id,
                'active_level_id' => $level->id,
                'status' => 'active',
                'current_question_id' => $question->id,
            ]);
            $this->addMember($group, $user);
            DB::table('encounter_question_voters')->insert([
                'encounter_group_id' => $group->id,
                'question_id' => $question->id,
                'user_id' => $user->id,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $group = $this->loadActiveMembers($group);
            $this->broadcastAfterCommit(new EncounterGroupUpdated($group));
            return Result::success($group);
        });
    }

    public function join(GameRoom $room, EncounterGroup $group, User $user): Result
    {
        return DB::transaction(function () use ($room, $group, $user): Result {
            $room = GameRoom::query()->whereKey($room->id)->lockForUpdate()->firstOrFail();
            User::query()->whereKey($user->id)->lockForUpdate()->firstOrFail();
            $group = EncounterGroup::query()->whereKey($group->id)->where('room_id', $room->id)
                ->whereHas('level.zone', fn ($zone) => $zone->where('case_id', $room->case_id))
                ->lockForUpdate()->first();
            if ($room->status !== RoomStatus::Active || !$group || $group->status !== 'active' || !$room->isParticipant((int) $user->id)) {
                return Result::failure('This encounter group is unavailable.');
            }
            if (EncounterGroupMember::query()->where('user_id', $user->id)->whereNull('left_at')->exists()) {
                return Result::failure('You are already in an active encounter.');
            }
            $this->addMember($group, $user);
            $group = $this->loadActiveMembers($group);
            $this->broadcastAfterCommit(new EncounterGroupUpdated($group));
            return Result::success($group);
        });
    }

    public function vote(GameRoom $room, Question $question, int $choiceId, User $user): Result
    {
        return $this->updateVote($room, $question, $user, $choiceId);
    }

    public function clearVote(GameRoom $room, Question $question, User $user): Result
    {
        return $this->updateVote($room, $question, $user, null);
    }

    private function updateVote(GameRoom $room, Question $question, User $user, ?int $choiceId): Result
    {
        return DB::transaction(function () use ($room, $question, $user, $choiceId): Result {
            $room = GameRoom::query()->whereKey($room->id)->lockForUpdate()->firstOrFail();
            GameCase::query()->whereKey($room->case_id)->sharedLock()->firstOrFail();
            User::query()->whereKey($user->id)->lockForUpdate()->firstOrFail();
            if ($room->status !== RoomStatus::Active) {
                return Result::failure('This investigation is no longer active.');
            }
            $membership = EncounterGroupMember::query()->where('user_id', $user->id)->whereNull('left_at')->first();
            if (!$membership) return Result::failure('You are not in an active encounter group.');
            $group = EncounterGroup::query()->whereKey($membership->encounter_group_id)->where('room_id', $room->id)
                ->where('status', 'active')->lockForUpdate()->first();
            if (!$group || (int) $group->current_question_id !== (int) $question->id) {
                return Result::failure('This question is not open for your group.');
            }
            $question = $this->currentQuestionInCase($room, $group, (int) $question->id);
            if (!$question) {
                return Result::failure('This question is not open for your group.');
            }
            if ($room->questionResolutions()->where('level_id', $group->level_id)->where('question_id', $question->id)->exists()) {
                return Result::failure('This question has already been resolved.');
            }
            $isRequiredVoter = DB::table('encounter_question_voters')
                ->where('encounter_group_id', $group->id)
                ->where('question_id', $question->id)
                ->where('user_id', $user->id)
                ->whereNull('left_at')
                ->exists();
            if (!$isRequiredVoter) return Result::failure('You will vote starting with the next question.');
            $existing = RoomVote::query()->where('encounter_group_id', $group->id)->where('question_id', $question->id)->where('user_id', $user->id)->first();
            if ($choiceId === null) {
                if (!$existing) return Result::success(['group' => $group, 'vote' => null, 'unchanged' => true]);
                $existing?->delete();
            } else {
                $choice = $question->choices()->whereKey($choiceId)->first();
                if (!$choice) return Result::failure('The selected choice does not belong to this question.');
                if ((int) $existing?->choice_id === $choiceId) {
                    return Result::success(['group' => $group, 'vote' => $existing, 'unchanged' => true]);
                }
                $requirements = $choice->requirements ?? [];
                if (! empty($requirements['required_evidence'])
                    && array_diff($requirements['required_evidence'], $room->getPossessedEvidenceIds())) {
                    return Result::failure('You do not possess the required evidence to select this choice.');
                }
                if (!empty($requirements['required_choices'])) {
                    $priorChoiceIds = RoomVote::query()->where('room_id', $room->id)->where('user_id', $user->id)
                        ->whereIn('choice_id', $requirements['required_choices'])->pluck('choice_id')->all();
                    if (array_diff($requirements['required_choices'], $priorChoiceIds)) {
                        return Result::failure('Prerequisite choice was not selected in earlier questioning.');
                    }
                }
                $existing = RoomVote::query()->updateOrCreate(
                    ['encounter_group_id' => $group->id, 'question_id' => $question->id, 'user_id' => $user->id],
                    ['room_id' => $room->id, 'choice_id' => $choiceId]
                );
            }
            $group->finalizes_at = $this->readyToFinalize($group, $question) ? now()->addSeconds(5) : null;
            $group->save();
            $group = $group->fresh();
            $this->broadcastAfterCommit(new EncounterGroupUpdated($group));
            if ($group->finalizes_at) {
                $deadline = $group->finalizes_at->toISOString();
                DB::afterCommit(fn () => FinalizeEncounterQuestion::dispatch($group->id, $question->id, $deadline)->delay($group->finalizes_at));
            }
            return Result::success(['group' => $group, 'vote' => $existing?->fresh()]);
        });
    }

    public function membershipDeparted(EncounterGroup $group): void
    {
        if ($group->status !== 'active' || !$group->current_question_id) {
            $this->broadcastAfterCommit(new EncounterGroupUpdated($group->fresh()));
            return;
        }
        $question = Question::query()->find($group->current_question_id);
        if (!$question) return;
        $group->finalizes_at = $this->readyToFinalize($group, $question) ? now()->addSeconds(5) : null;
        $group->save();
        $group->refresh();
        $this->broadcastAfterCommit(new EncounterGroupUpdated($group));
        if ($group->finalizes_at) {
            $deadline = $group->finalizes_at->toISOString();
            DB::afterCommit(fn () => FinalizeEncounterQuestion::dispatch($group->id, $question->id, $deadline)->delay($group->finalizes_at));
        }
    }

    public function finalize(EncounterGroup $candidate, int $questionId, string $deadline): void
    {
        DB::transaction(function () use ($candidate, $questionId, $deadline): void {
            // Room first matches leaveRoom's lock order and prevents a room/group deadlock.
            $room = GameRoom::query()->whereKey($candidate->room_id)->lockForUpdate()->first();
            if (!$room || $room->status !== RoomStatus::Active) return;
            GameCase::query()->whereKey($room->case_id)->sharedLock()->firstOrFail();
            $group = EncounterGroup::query()->whereKey($candidate->id)->lockForUpdate()->first();
            if (!$group || $group->status !== 'active' || (int) $group->current_question_id !== $questionId) return;
            if (!$group->finalizes_at || $group->finalizes_at->toISOString() !== $deadline || $group->finalizes_at->isFuture()) return;
            if ((int) $group->room_id !== (int) $room->id) return;
            $question = $this->currentQuestionInCase($room, $group, $questionId);
            if (!$question) return;
            $choiceId = $this->eligibleWinner($group, $question);
            if ($choiceId === null) {
                $group->update(['finalizes_at' => null]);
                return;
            }
            if ($room->questionResolutions()->where('level_id', $group->level_id)->where('question_id', $questionId)->exists()) return;
            $choice = Choice::query()->whereKey($choiceId)->firstOrFail();
            $room->questionResolutions()->create([
                'level_id' => $group->level_id,
                'question_id' => $question->id,
                'choice_id' => $choice->id,
                'encounter_group_id' => $group->id,
                'resolved_at' => now(),
            ]);
            $this->applyChoiceOutcome($room, $group, $choice);
        });
    }

    private function currentQuestionInCase(GameRoom $room, EncounterGroup $group, int $questionId): ?Question
    {
        return Question::query()->whereKey($questionId)->where('level_id', $group->level_id)
            ->whereHas('level', fn ($level) => $level->where('presentation_type', LevelPresentationType::Interrogation)
                ->whereHas('zone', fn ($zone) => $zone->where('case_id', $room->case_id)))->first();
    }

    private function readyToFinalize(EncounterGroup $group, Question $question): bool
    {
        return $this->eligibleWinner($group, $question) !== null;
    }

    private function eligibleWinner(EncounterGroup $group, Question $question): ?int
    {
        $votes = DB::table('encounter_question_voters as voters')
            ->leftJoin('room_votes as votes', fn ($join) => $join
                ->on('votes.encounter_group_id', '=', 'voters.encounter_group_id')
                ->on('votes.question_id', '=', 'voters.question_id')
                ->on('votes.user_id', '=', 'voters.user_id'))
            ->where('voters.encounter_group_id', $group->id)
            ->where('voters.question_id', $question->id)
            ->whereNull('voters.left_at')
            ->get(['voters.user_id', 'votes.choice_id']);

        $weights = [];
        foreach ($votes as $vote) {
            if ($vote->choice_id === null) {
                return null;
            }
            $weight = (int) $vote->user_id === (int) $group->creator_user_id ? 2 : 1;
            $weights[(int) $vote->choice_id] = ($weights[(int) $vote->choice_id] ?? 0) + $weight;
        }
        if (!$weights) return null;
        arsort($weights);
        $counts = array_values($weights);
        return count($counts) > 1 && $counts[0] === $counts[1] ? null : (int) array_key_first($weights);
    }

    private function applyChoiceOutcome(GameRoom $room, EncounterGroup $group, Choice $choice): void
    {
        $outcomes = $choice->outcomes ?? [];
        $evidence = new \Illuminate\Database\Eloquent\Collection();
        $levels = new \Illuminate\Database\Eloquent\Collection();
        if (!empty($outcomes['unlock_evidence'])) {
            $evidence = Evidence::query()->where('case_id', $room->case_id)->whereIn('id', $outcomes['unlock_evidence'])->get();
            $room->unlockedEvidences()->syncWithoutDetaching($evidence->modelKeys());
        }
        if (!empty($outcomes['unlock_levels'])) {
            $levels = Level::query()->whereHas('zone', fn ($query) => $query->where('case_id', $room->case_id))->whereIn('id', $outcomes['unlock_levels'])->get();
            $room->unlockedLevels()->syncWithoutDetaching($levels->modelKeys());
        }
        $unlockedLocationPointIds = $this->locationInspections->unlockPoints($room, $outcomes['unlock_location_points'] ?? []);
        $changes = app(RoomCharacterOutcomes::class)->apply($room, $outcomes['character_updates'] ?? []);
        if ($evidence->isNotEmpty() || $levels->isNotEmpty() || $changes['deltas'] || $changes['refresh'] || $unlockedLocationPointIds) {
            $this->broadcastAfterCommit(new ItemsUnlocked($room, $evidence, $levels, $changes['deltas'], $unlockedLocationPointIds, $changes['refresh']));
        }
        $loss = (int) ($outcomes['trust_loss'] ?? 0);
        if ($loss > 0) {
            $trust = app(AssessmentService::class)->deductManagementTrust($room, $loss, 'encounter');
            if ($trust['management_trust'] === 0) {
                return;
            }
        }
        $nextQuestionId = $outcomes['next_question_id'] ?? null;
        $nextQuestion = $nextQuestionId ? Question::query()->where('level_id', $group->level_id)->find($nextQuestionId) : null;
        if ($nextQuestion) {
            $group->update(['current_question_id' => $nextQuestion->id, 'finalizes_at' => null]);
            $memberIds = $group->members()->whereNull('left_at')->distinct()->pluck('user_id');
            foreach ($memberIds as $memberId) {
                DB::table('encounter_question_voters')->updateOrInsert(
                    ['encounter_group_id' => $group->id, 'question_id' => $nextQuestion->id, 'user_id' => $memberId],
                    ['left_at' => null, 'updated_at' => now(), 'created_at' => now()]
                );
            }
            $this->broadcastAfterCommit(new EncounterGroupUpdated($group->fresh()));
            return;
        }
        $room->completedLevels()->syncWithoutDetaching([$group->level_id]);
        $this->releaseActiveMembers($group);
        $group->update(['status' => 'completed', 'active_room_id' => null, 'active_level_id' => null, 'completed_at' => now(), 'current_question_id' => null, 'finalizes_at' => null]);
        $this->broadcastAfterCommit(new EncounterGroupUpdated($group->fresh()));
        $this->broadcastAfterCommit(new LevelTransitioned($room));
    }

    private function nextUnresolvedQuestion(GameRoom $room, Level $level): ?Question
    {
        $question = $level->questions()->orderBy('order_index')->orderBy('id')->first();
        if (! $question) {
            return null;
        }

        $resolutions = $room->questionResolutions()
            ->where('level_id', $level->id)
            ->whereHas('question', fn ($query) => $query->where('level_id', $level->id))
            ->with('choice:id,outcomes')
            ->get(['question_id', 'choice_id'])
            ->keyBy('question_id');
        if (! $resolutions->has($question->id)) {
            return $question;
        }

        $questionId = $question->id;
        $visited = [];
        while (! isset($visited[$questionId])) {
            $visited[$questionId] = true;
            $resolution = $resolutions->get($questionId);
            if (! $resolution) {
                return $level->questions()->whereKey($questionId)->first();
            }
            $next = $resolution->choice?->outcomes['next_question_id'] ?? null;
            if ((! is_int($next) && (! is_string($next) || ! ctype_digit($next))) || (int) $next < 1) {
                return null;
            }
            $questionId = (int) $next;
        }

        return null;
    }

    private function addMember(EncounterGroup $group, User $user): void
    {
        EncounterGroupMember::query()->create([
            'encounter_group_id' => $group->id,
            'user_id' => $user->id,
            'active_user_id' => $user->id,
            'joined_at' => now(),
        ]);
    }

    private function loadActiveMembers(EncounterGroup $group): EncounterGroup
    {
        $group->setRelation('members', $group->members()->whereNull('left_at')->with('user:id,name')->get());
        return $group->load('level');
    }

    private function releaseActiveMembers(EncounterGroup $group): void
    {
        $departedAt = now();
        $userIds = $group->members()->whereNull('left_at')->pluck('user_id');
        if ($userIds->isEmpty()) return;

        $group->members()->whereNull('left_at')->update([
            'left_at' => $departedAt,
            'active_user_id' => null,
            'updated_at' => $departedAt,
        ]);
        DB::table('encounter_question_voters')
            ->where('encounter_group_id', $group->id)
            ->whereIn('user_id', $userIds)
            ->whereNull('left_at')
            ->update(['left_at' => $departedAt, 'updated_at' => $departedAt]);
    }
}
