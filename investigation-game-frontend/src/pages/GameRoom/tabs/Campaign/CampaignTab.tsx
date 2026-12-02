import React, { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRoomData } from '@/context/RoomContext.shared';
import { useInvestigationPhase } from '@/hooks/useInvestigationPhase';
import type { Character, Zone, Level } from '@/types';
import CampaignMap from './CampaignMap';
import LevelCard, { CampaignCard } from './LevelCard';
import CampaignCharacterPreview from './CampaignCharacterPreview';
import CampaignPreviewShell from './CampaignPreviewShell';
import { PersonIcon } from '../Characters/CharacterArtwork';
import SquareLock01Icon from './SquareLock01Icon';
import { isLocationLevelInspected } from '@/utils/locationProgress';
import PopupAction from '@/components/PopupAction';
import InterrogationPhase from './Levels/Interrogation/InterrogationPhase';
import LocationPhase from './Levels/Location/LocationPhase';
import campaignTab from './CampaignTab.module.css';
import levelCard from './LevelCard.module.css';
import { useCaseMedia } from '@/hooks/useCaseMedia';

type Selection = { kind: 'level'; id: number } | { kind: 'character'; id: number };

const CampaignTab = ({ onOpenRequiredRequest, isVisible = true }: {
  onOpenRequiredRequest: (requestId: number) => void;
  isVisible?: boolean;
}) => {
  const { t } = useTranslation();
  const { room, accumulatedCharacters } = useRoomData();
  const requiredRequestLabelId = useId();
  const { activeGroup, isInitiating, isJoining, initiatePhase, joinGroup } = useInvestigationPhase();
  const zones = useMemo<Zone[]>(() => room.game_case?.zones ?? [], [room.game_case?.zones]);
  const sortedZones = useMemo(() => [...zones].sort((a, b) => a.order_index - b.order_index), [zones]);
  const charactersByZone = useMemo(() => {
    const groups = new Map<number, Character[]>();
    for (const character of [...(accumulatedCharacters ?? [])].sort((a, b) => a.id - b.id)) {
      const group = groups.get(character.zone_id);
      if (group) group.push(character);
      else groups.set(character.zone_id, [character]);
    }
    return groups;
  }, [accumulatedCharacters]);
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [returnPinId, setReturnPinId] = useState<number | null>(null);
  const zoneHeading = useRef<HTMLHeadingElement>(null);
  const focusZoneHeading = useRef(false);
  const unlockedIds = new Set(room.unlocked_levels?.map(level => level.id) ?? []);
  const activeLevel = activeGroup
    ? sortedZones.flatMap(zone => zone.levels ?? []).find(level => level.id === activeGroup.level_id) ?? null
    : null;
  const zone = activeGroup
    ? sortedZones.find(item => item.levels?.some(level => level.id === activeGroup.level_id)) ?? null
    : sortedZones.find(item => item.id === selectedZoneId) ?? null;
  const levels = zone?.levels?.slice().sort((a, b) => a.order_index - b.order_index) ?? [];
  const characters = zone ? charactersByZone.get(zone.id) ?? [] : [];
  const isFree = !activeGroup;
  const selectedCharacter = isFree && selection?.kind === 'character'
    ? characters.find(character => character.id === selection.id) : undefined;
  const selectedLevel = selection?.kind === 'level'
    ? levels.find(level => level.id === selection.id && (level.is_initial || unlockedIds.has(level.id))) : undefined;
  const [contentLevelId, setContentLevelId] = useState<number | null>(null);
  if (selection && !selectedCharacter && !selectedLevel) {
    setSelection(null);
    if (!activeGroup) setContentLevelId(null);
  }
  if (isFree && selectedZoneId !== null && !zone) setSelectedZoneId(null);
  const defaultLevel = levels.find(level => level.is_initial || unlockedIds.has(level.id)) ?? levels[0];
  const previewCharacter = selectedCharacter ?? (isFree && !defaultLevel ? characters[0] : undefined);
  const previewLevel = previewCharacter ? null : activeLevel ?? selectedLevel ?? defaultLevel ?? null;
  const completedIds = new Set(room.completed_levels?.map(level => level.id) ?? []);
  const completedRequestIds = new Set(room.completed_requests?.map(request => request.id) ?? []);
  const isMapMode = isFree && !zone;
  const discovered = !!previewLevel && (previewLevel.is_initial || unlockedIds.has(previewLevel.id));
  const previewImage = useCaseMedia(discovered ? previewLevel?.img_url : undefined);
  const gated = !!previewLevel?.required_request_id && !completedRequestIds.has(previewLevel.required_request_id);
  const requiredRequest = room.procedural_requests?.find(request => request.id === previewLevel?.required_request_id);
  const completed = !!previewLevel && completedIds.has(previewLevel.id);
  const isLocation = previewLevel?.presentation_type === 'location';
  const available = discovered && !gated && !completed && room.status === 'active';
  const joinableGroup = previewLevel && room.encounter_groups?.find(group => group.level_id === previewLevel.id && group.status === 'active');
  const isActiveLevel = !!activeGroup && previewLevel?.id === activeGroup.level_id;
  const canSwap = discovered && !gated && ((isLocation && isFree) || isActiveLevel || completed);
  const showContent = canSwap && contentLevelId === previewLevel?.id;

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
    if (!isFree) return;
    setReturnPinId(zone?.id ?? null);
    setSelectedZoneId(null);
    setSelection(null);
    setContentLevelId(null);
  };

  return <div className={campaignTab['campaign-tab-wrapper']}>
    {isMapMode ? <CampaignMap zones={sortedZones} unlockedLevelIds={unlockedIds} charactersByZone={charactersByZone} onEnterZone={enterZone} returnPinId={returnPinId} mapImageUrl={room.game_case?.map_url} isVisible={isVisible} /> : (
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
              const isCompleted = level.presentation_type === 'location'
                ? isLocationLevelInspected(level, room.inspections ?? [])
                : completedIds.has(level.id);
              const isGated = isDiscovered && !!level.required_request_id && !completedRequestIds.has(level.required_request_id);
              const status: 'undiscovered' | 'gated' | 'actionable' | 'completed' = !isDiscovered ? 'undiscovered' : isGated ? 'gated' : isCompleted ? 'completed' : 'actionable';
              return <LevelCard key={`level-${level.id}`} level={level} status={status} disabled={!isFree} isSelected={previewLevel?.id === level.id} displayTitle={isDiscovered ? level.title : t('pages.gameRoom.campaign.unknownLead', 'UNKNOWN LEAD')} onSelect={() => { setSelection({ kind: 'level', id: level.id }); setContentLevelId(null); }} />;
            })}
            {characters.map(character => (
              <CampaignCard key={`character-${character.id}`} title={character.name}
                typeLabel={t('pages.gameRoom.campaign.types.character')} icon={<PersonIcon />}
                isSelected={previewCharacter?.id === character.id} disabled={!isFree}
                onSelect={() => { setSelection({ kind: 'character', id: character.id }); setContentLevelId(null); }} />
            ))}
            <button type="button" className={`${campaignTab['return-map-card']} ${!isFree ? campaignTab['locked'] : ''}`} disabled={!isFree} onClick={returnToMap}>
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
          {previewCharacter && <CampaignCharacterPreview key={`character-${previewCharacter.id}`} character={previewCharacter} />}
          {previewLevel && <CampaignPreviewShell>
            <div className={`${campaignTab['preview-bg-layer']} ${showContent ? campaignTab['blurred'] : ''} ${discovered && gated ? campaignTab['gated-image'] : ''}`} style={{ backgroundImage: `url(${discovered ? previewImage || '/placeholder-crime-scene.jpg' : ''})` }} />
            <div className={campaignTab['top-right-actions']}>
              {canSwap && (
                <button 
                  type="button" 
                  className={campaignTab['swap-view-btn']} 
                  onClick={() => setContentLevelId(showContent ? null : previewLevel.id)}
                  title={showContent ? t('pages.gameRoom.campaign.showLevelInfo', 'Show details') : t('pages.gameRoom.campaign.showGameplay', 'Show workspace')}
                  aria-label={showContent ? t('pages.gameRoom.campaign.showLevelInfo', 'Show details') : t('pages.gameRoom.campaign.showGameplay', 'Show workspace')}
                  aria-pressed={showContent}
                >
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="17 11 21 7 17 3"></polyline>
                    <line x1="21" y1="7" x2="9" y2="7"></line>
                    <polyline points="7 21 3 17 7 13"></polyline>
                    <line x1="3" y1="17" x2="15" y2="17"></line>
                  </svg>
                </button>
              )}
              {available && !isLocation && isFree && (joinableGroup
                ? <button type="button" className={campaignTab['primary-action']} disabled={isJoining} onClick={() => joinGroup(joinableGroup.id, () => setContentLevelId(previewLevel.id))}>{isJoining ? t('pages.gameRoom.campaign.joiningEncounter', 'Joining…') : t('pages.gameRoom.campaign.joinEncounter', 'Join encounter')}</button>
                : <button
                    type="button"
                    className={campaignTab['swap-view-btn']}
                    disabled={isInitiating}
                    aria-busy={isInitiating}
                    aria-label={isInitiating ? t('pages.gameRoom.campaign.lockingCoordinator', 'Starting…') : t('pages.gameRoom.campaign.commenceInvestigation', 'Start interrogation')}
                    title={isInitiating ? t('pages.gameRoom.campaign.lockingCoordinator', 'Starting…') : t('pages.gameRoom.campaign.commenceInvestigation', 'Start interrogation')}
                    onClick={() => initiatePhase(previewLevel.id, () => setContentLevelId(previewLevel.id))}
                  >
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m8 5 11 7-11 7z" fill="currentColor" />
                    </svg>
                  </button>)}
            </div>
            <div className={campaignTab['preview-content-layer']} data-workspace={showContent}>
              {discovered && gated && !showContent && (
                <div className={campaignTab['request-lock-area']}>
                  <PopupAction className={campaignTab['request-lock']}
                    aria-label={t('pages.gameRoom.campaign.openRequiredRequest', 'Open required request')}
                    aria-describedby={requiredRequest ? requiredRequestLabelId : undefined}
                    onClick={() => onOpenRequiredRequest(previewLevel.required_request_id!)}>
                    <SquareLock01Icon size={42} />
                  </PopupAction>
                  {requiredRequest && <span id={requiredRequestLabelId} className={campaignTab['request-lock-label']}>
                    {t(`pages.gameRoom.campaign.needsRequest.${requiredRequest.request_type}`)}
                  </span>}
                </div>
              )}
              {!showContent ? <div className={campaignTab['info-view']}><div className={campaignTab['preview-content-box']}><h3 className={campaignTab['preview-title']}>{discovered ? previewLevel.title : t('pages.gameRoom.campaign.unknownLead', 'UNKNOWN LEAD')}</h3><p className={campaignTab['preview-desc']}>{gated ? t('pages.gameRoom.campaign.gatedDesc', 'A required request has not been completed.') : previewLevel.details}</p></div></div> : (
                <div className={campaignTab['gameplay-view']}>
                  {previewLevel.presentation_type === 'interrogation' && (isActiveLevel || completed) && <InterrogationPhase level={previewLevel} />}
                  {previewLevel.presentation_type === 'location' && isFree && !gated && <LocationPhase level={previewLevel} isVisible={isVisible} />}
                  {previewLevel.presentation_type === 'location' && !isFree && <p>{t('pages.gameRoom.campaign.activeEncounterLocked', 'Finish your active interrogation before entering a location.')}</p>}
                  {available && !isLocation && !isFree && <p>{t('pages.gameRoom.campaign.activeEncounterLocked', 'Finish your active interrogation before entering another level.')}</p>}
                </div>
              )}
            </div>
          </CampaignPreviewShell>}
        </div>
      </div>
    )}
  </div>;
};

export default React.memo(CampaignTab);
