import { groupBy } from '@/utils/parsers';
import { useRoomData } from '@/context/RoomContext.shared';
import { useRoomRecords } from '@/context/RoomContentContext';
import type { Level } from '@/types';
import RoomContentStatus from '../../../../components/RoomStatus/RoomContentStatus';
import LocationPhase from './LocationPhase';

export default function ReleasedLocationWorkspace({ level, isVisible }: { level: Level; isVisible: boolean }) {
  const { room } = useRoomData();
  const questionIds = (room.released_questions ?? []).filter(question => question.level_id === level.id).map(question => question.id);
  const localQuestions = new Set(questionIds);
  const pointIds = (room.released_points ?? []).filter(point => localQuestions.has(point.question_id)).map(point => point.id);
  const questions = useRoomRecords('question', questionIds, isVisible);
  const points = useRoomRecords('point', pointIds, isVisible);
  if (!room.content_stamps) return <LocationPhase level={level} isVisible={isVisible} />;

  const choicesByQuestion = groupBy(points.records, point => point.question_id);
  const scenes = questions.records
    .slice().sort((first, second) => (first.order_index ?? 0) - (second.order_index ?? 0) || first.id - second.id)
    .map(question => ({ ...question, choices: choicesByQuestion.get(question.id) ?? [] }));

  const pending = questions.pending || points.pending;
  const error = questions.error || points.error;
  const showWorkspace = scenes.length > 0 || (!pending && !error);
  return <>
    <RoomContentStatus pending={pending} error={error}
      retry={() => { questions.retry(); points.retry(); }} />
    {showWorkspace && <LocationPhase level={{ ...level, questions: scenes }} isVisible={isVisible} />}
  </>;
}
