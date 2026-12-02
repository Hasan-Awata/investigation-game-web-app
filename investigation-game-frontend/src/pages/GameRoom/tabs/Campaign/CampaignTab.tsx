import React, { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRoomData } from '@/context/RoomContext.shared';
import type { Character, Zone, Level } from '@/types';
import CampaignMap from './CampaignMap';
import LevelCard, { CampaignCard } from './LevelCard';
import CampaignCharacterPreview from './CampaignCharacterPreview';
import CampaignPreviewShell from './CampaignPreviewShell';
import { PersonIcon } from '../Characters/CharacterArtwork';
import SquareLock01Icon from './SquareLock01Icon';
import { isLocationLevelInspected } from '@/utils/locationProgress';
import PopupAction from '@/components/PopupAction';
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
  const completedRequestIds = new Set(room.completed_requests?.map(request => request.id) ?? []);
  const isMapMode = !zone;
  const discovered = !!previewLevel && (previewLevel.is_initial || unlockedIds.has(previewLevel.id));
  const previewImage = useCaseMedia(discovered ? previewLevel?.img_url : undefined);
  const gated = !!previewLevel?.required_request_id && !completedRequestIds.has(previewLevel.required_request_id);
  const requiredRequest = room.procedural_requests?.find(request => request.id === previewLevel?.required_request_id);
  const canSwap = discovered && !gated;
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
              const isCompleted = isLocationLevelInspected(level, room.inspections ?? []);
              const isGated = isDiscovered && !!level.required_request_id && !completedRequestIds.has(level.required_request_id);
              const status: 'undiscovered' | 'gated' | 'actionable' | 'completed' = !isDiscovered ? 'undiscovered' : isGated ? 'gated' : isCompleted ? 'completed' : 'actionable';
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
                  <LocationPhase level={previewLevel} isVisible={isVisible} />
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
