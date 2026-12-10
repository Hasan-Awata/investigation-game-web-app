import { groupBy } from '@/utils/parsers';
import React, { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { useRoomBriefing, useRoomRecords } from '@/context/RoomContentContext';
import { useRoomData, useRoomSelection } from '@/context/RoomContext.shared';
import type { GameRoom, Zone, Level } from '@/types';
import CampaignMap from './CampaignMap';
import LevelCard, { CampaignCard } from './LevelCard';
import CampaignCharacterPreview from './CampaignCharacterPreview';
import CampaignPreviewShell from './CampaignPreviewShell';
import { PersonIcon } from '../Characters/CharacterArtwork';
import { isLocationLevelInspected } from '@/utils/locationProgress';
import ReleasedLocationWorkspace from './Levels/Location/ReleasedLocationWorkspace';
import RoomContentStatus from '../../components/RoomStatus/RoomContentStatus';
import campaignTab from './CampaignTab.module.css';
import levelCard from './LevelCard.module.css';
import { useCaseMedia } from '@/hooks/useCaseMedia';

type Selection = { kind: 'level'; id: number } | { kind: 'character'; id: number };

const selectCampaign = ({ case_id, game_case, unlocked_levels, released_zones, released_characters,
  released_questions, released_points, inspections }: GameRoom) => ({
  case_id, game_case, unlocked_levels, released_zones, released_characters,
  released_questions, released_points, inspections,
});

const CampaignTab = ({ isVisible = true }: {
  isVisible?: boolean;
}) => {
  const { t } = useTranslation();
  const { accumulatedCharacters } = useRoomData();
  const room = useRoomSelection(selectCampaign);
  const briefing = useRoomBriefing();
  const isReleased = room.released_zones !== undefined;
  const mapContent = useRoomRecords('campaign', isReleased ? [room.case_id] : [], isVisible);
  const zoneContent = useRoomRecords('zone', room.released_zones?.map(zone => zone.id) ?? [], isVisible);
  const leadContent = useRoomRecords('lead', isReleased ? room.unlocked_levels?.map(level => level.id) ?? [] : [], isVisible);
  const roster = useRoomRecords('character', room.released_characters?.map(character => character.id) ?? [], isVisible);
  const loadingSummaries = [mapContent, zoneContent, leadContent, roster];
  const summariesPending = loadingSummaries.some(content => content.pending);
  const summariesFailed = loadingSummaries.some(content => content.error);
  const retrySummaries = () => loadingSummaries.forEach(content => content.retry());
  const zones = useMemo<Zone[]>(() => {
    if (!isReleased) return room.game_case?.zones ?? [];
    const leadsByZone = groupBy(leadContent.records, lead => lead.zone_id);
    return zoneContent.records.map(zone => {
      const bySlot = new Map((leadsByZone.get(zone.id) ?? []).map(lead => [lead.slot, lead]));
      const levels = zone.lead_slots.map((order, index) => {
        const lead = bySlot.get(index);
        return lead ? { ...lead, details: '' } : {
          id: -(index + 1), zone_id: zone.id, order_index: order, title: '', details: '', is_initial: false,
        };
      });
      return { ...zone, levels };
    });
  }, [isReleased, room.game_case?.zones, leadContent.records, zoneContent.records]);
  const sortedZones = useMemo(() => [...zones].sort((a, b) => a.order_index - b.order_index), [zones]);
  const charactersByZone = useMemo(() => {
    const status = new Map(room.released_characters?.map(character => [character.id, character.current_status]));
    const characters = isReleased ? roster.records.flatMap(record => {
      const current = status.get(record.id);
      return current ? [{ ...record, current_status: current, is_unlocked: true as const }] : [];
    }) : accumulatedCharacters ?? [];
    return groupBy([...characters].sort((a, b) => a.id - b.id), character => character.zone_id);
  }, [accumulatedCharacters, isReleased, room.released_characters, roster.records]);
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [returnPinId, setReturnPinId] = useState<number | null>(null);
  const zoneHeading = useRef<HTMLHeadingElement>(null);
  const focusZoneHeading = useRef(false);
  const unlockedIds = useMemo(() => new Set(room.unlocked_levels?.map(level => level.id)), [room.unlocked_levels]);
  const zone = sortedZones.find(item => item.id === selectedZoneId) ?? null;
  const levels = zone?.levels?.slice().sort((a, b) => a.order_index - b.order_index) ?? [];
  const characters = zone ? charactersByZone.get(zone.id) ?? [] : [];
  const selectedCharacter = selection?.kind === 'character'
    ? characters.find(character => character.id === selection.id) : undefined;
  const selectedLevel = selection?.kind === 'level'
    ? levels.find(level => level.id === selection.id && (level.is_initial || unlockedIds.has(level.id))) : undefined;
  const [contentLevelId, setContentLevelId] = useState<number | null>(null);
  if (selection && !selectedCharacter && !selectedLevel) {
    setSelection(null);
    setContentLevelId(null);
  }
  if (selectedZoneId !== null && !zone) setSelectedZoneId(null);
  const defaultLevel = levels.find(level => level.is_initial || unlockedIds.has(level.id)) ?? levels[0];
  const previewCharacter = selectedCharacter ?? (!defaultLevel ? characters[0] : undefined);
  const previewLevel = previewCharacter ? null : selectedLevel ?? defaultLevel ?? null;
  const isMapMode = !zone;
  const discovered = !!previewLevel && (previewLevel.is_initial || unlockedIds.has(previewLevel.id));
  const details = useRoomRecords('level', isReleased && discovered && previewLevel ? [previewLevel.id] : [], isVisible);
  const levelDetails = isReleased ? details.records[0] : previewLevel;
  const previewImage = useCaseMedia(discovered ? levelDetails?.img_url : undefined);
  const showContent = discovered && contentLevelId === previewLevel?.id;
  const levelPreviewContentId = useId();
  const levelSwitchLabel = showContent
    ? t('pages.gameRoom.campaign.showLevelInfo', 'Show details')
    : t('pages.gameRoom.campaign.showGameplay', 'Show workspace');
  const inspected = new Set(room.inspections?.map(inspection => inspection.choice_id));
  const answered = new Set((room.released_points ?? []).filter(point => inspected.has(point.id)).map(point => point.question_id));
  const questionsByLevel = groupBy(room.released_questions ?? [], question => question.level_id);
  const isComplete = (level: Level) => {
    if (!isReleased) return isLocationLevelInspected(level, room.inspections ?? []);
    const questions = questionsByLevel.get(level.id);
    return !!questions?.length && questions.every(question => answered.has(question.id));
  };

  useLayoutEffect(() => {
    if (!focusZoneHeading.current) return;
    focusZoneHeading.current = false;
    zoneHeading.current?.focus();
  }, [selectedZoneId]);

  const enterZone = (id: number) => {
    focusZoneHeading.current = true;
    setSelectedZoneId(id);
    setSelection(null);
    setContentLevelId(null);
  };

  const returnToMap = () => {
    setReturnPinId(zone?.id ?? null);
    setSelectedZoneId(null);
    setSelection(null);
    setContentLevelId(null);
  };

  return <div className={campaignTab['campaign-tab-wrapper']} data-map-mode={isMapMode || undefined}>
    {isMapMode ? (
      <CampaignMap
        zones={sortedZones}
        unlockedLevelIds={unlockedIds}
        charactersByZone={charactersByZone}
        onEnterZone={enterZone}
        returnPinId={returnPinId}
        mapImageUrl={mapContent.records[0]?.map_url ?? (briefing ?? room.game_case)?.map_url}
        mapRecordPending={mapContent.pending}
        pinRecordsPending={zoneContent.pending || leadContent.pending}
        summariesPending={summariesPending}
        summariesFailed={summariesFailed}
        retrySummaries={retrySummaries}
        isVisible={isVisible}
      />
    ) : <>
      <RoomContentStatus pending={summariesPending} error={summariesFailed} retry={retrySummaries} />
      <div className={campaignTab['campaign-roadmap-container']}>
        <div className={campaignTab['split-screen-layout']}>
          <div className={campaignTab['level-list-column']}>
            <div className={campaignTab['phase-info-sidebar']}>
              <h2 ref={zoneHeading} tabIndex={-1} className={campaignTab['phase-sidebar-title']} data-text={zone?.title ?? t('pages.gameRoom.campaign.unknownZone', 'UNKNOWN DISTRICT')}>{zone?.title ?? t('pages.gameRoom.campaign.unknownZone', 'UNKNOWN DISTRICT')}</h2>
              {zone?.description && <p className={campaignTab['phase-sidebar-desc']}>{zone.description}</p>}
            </div>
            {levels.length === 0 && characters.length === 0 && <p className={campaignTab['phase-sidebar-desc']}>{t('pages.gameRoom.campaign.noLeads', 'No leads are currently available in this zone.')}</p>}
            {levels.map((level: Level) => {
              const isDiscovered = level.is_initial || unlockedIds.has(level.id);
              const isCompleted = isComplete(level);
              const status: 'undiscovered' | 'actionable' | 'completed' = !isDiscovered ? 'undiscovered' : isCompleted ? 'completed' : 'actionable';
              return <LevelCard key={`level-${level.id}`} status={status} isSelected={previewLevel?.id === level.id} displayTitle={isDiscovered ? level.title : t('pages.gameRoom.campaign.unknownLead', 'UNKNOWN LEAD')} onSelect={() => { setSelection({ kind: 'level', id: level.id }); setContentLevelId(null); }} />;
            })}
            {characters.map(character => (
              <CampaignCard key={`character-${character.id}`} title={character.name}
                typeLabel={t('pages.gameRoom.campaign.types.character')} icon={<PersonIcon />}
                isSelected={previewCharacter?.id === character.id}
                onSelect={() => { setSelection({ kind: 'character', id: character.id }); setContentLevelId(null); }} />
            ))}
            <button type="button" className={campaignTab['return-map-card']} onClick={returnToMap}>
              <div className={levelCard['list-item-content']}>
                <div className={`${levelCard['list-item-title-area']} ${campaignTab['map-return-area']}`}>
                  <span className={campaignTab['return-icon']}>
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="19" y1="12" x2="5" y2="12"></line>
                      <polyline points="12 19 5 12 12 5"></polyline>
                    </svg>
                  </span>
                  <h4 className={`${levelCard['list-item-title']} ${campaignTab['return-map-label']}`}>{t('pages.gameRoom.campaign.map.backToMap')}</h4>
                </div>
              </div>
            </button>
          </div>
          {previewCharacter && <CampaignCharacterPreview key={`character-${previewCharacter.id}`} character={previewCharacter} isVisible={isVisible} />}
          {previewLevel && <CampaignPreviewShell>
            <div className={`${campaignTab['preview-bg-layer']} ${showContent ? campaignTab['blurred'] : ''}`} style={{ backgroundImage: `url(${discovered ? previewImage || '/placeholder-crime-scene.jpg' : ''})` }} />
            <div className={`${campaignTab['top-right-actions']} ${campaignTab['location-preview-actions']}`}>
              {discovered && levelDetails && (
                <button
                  type="button"
                  className={campaignTab['preview-action']}
                  onClick={() => setContentLevelId(showContent ? null : previewLevel.id)}
                  title={levelSwitchLabel}
                  aria-label={levelSwitchLabel}
                  aria-controls={levelPreviewContentId}
                >
                  <MagnifyingGlass size={20} aria-hidden="true" />
                </button>
              )}
            </div>
            <div id={levelPreviewContentId} className={campaignTab['preview-content-layer']} data-workspace={showContent}>
              {!showContent ? <div className={campaignTab['info-view']}><div className={campaignTab['preview-content-box']}><h3 className={campaignTab['preview-title']}>{discovered ? previewLevel.title : t('pages.gameRoom.campaign.unknownLead', 'UNKNOWN LEAD')}</h3><RoomContentStatus {...details} />{levelDetails && <p className={campaignTab['preview-desc']}>{levelDetails.details}</p>}</div></div> : (
                <div className={campaignTab['gameplay-view']}>
                  {levelDetails && <ReleasedLocationWorkspace key={levelDetails.id} level={levelDetails} isVisible={isVisible} />}
                </div>
              )}
            </div>
          </CampaignPreviewShell>}
        </div>
      </div>
    </>}
  </div>;
};

export default React.memo(CampaignTab);
