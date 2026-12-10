import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { DEFAULT_ERROR_TITLE_KEY, useGameMutation } from '@/hooks/useGameMutation';
import { useRoomData, useRoomSelection, useRoomUI } from '@/context/RoomContext.shared';
import { getSafeStorage, setSafeStorage, getLocationStateKey, pruneStaleLocationState } from '@/utils/storage';
import type { Level, Choice, RoomInspection, GameRoom } from '@/types';
import { recordRoomInspection } from '@/services/roomState';
import { inspectLocationWithRetry, isTransientInspectionFailure } from './inspectLocationWithRetry';
import { checkIsLockedByNarrative } from '@/utils/narrativeLocks';
import locationPhase from './LocationPhase.module.css';
import { getOpenLocationQuestions } from '@/utils/locationProgress';

interface LocationPhaseProps { level: Level; isVisible?: boolean; }

function SceneButton({ source, ...props }: React.ComponentProps<'button'> & { source?: string }) {
  const image = useCaseMedia(source);
  return <button {...props} style={{ backgroundImage: `url(${image || '/placeholder-crime-scene.jpg'})` }} />;
}

const selectLocationState = ({ id, inspections, available_location_point_ids, released_evidence_ids }: GameRoom) =>
  ({ id, inspections, available_location_point_ids, released_evidence_ids });

export default function LocationPhase({ level, isVisible = true }: LocationPhaseProps) {
  const { t } = useTranslation();
  const room = useRoomSelection(selectLocationState);
  const { accumulatedEvidences, patchRoomData, applyRoomUpdate, refreshRoomData, queryClient, queryKey, signal } = useRoomData();
  const { setGlobalFeedback } = useRoomUI();
  const evidenceIds = useMemo(() => new Set(room.released_evidence_ids ?? accumulatedEvidences.map(evidence => evidence.id)),
    [accumulatedEvidences, room.released_evidence_ids]);

  const [inspectingQuestionId, setInspectingQuestionId] = useState<number | null>(null);

  // --- ZOOM & PAN STATE ---
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [lastMouse, setLastMouse] = useState({ x: 0, y: 0 });

  const wrapperRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const keyPrefix = 'pages.gameRoom.campaign.levels.location.';
  const displayQuestions = getOpenLocationQuestions(level.questions ?? [], room.inspections ?? []);
  const activeQuestion = isVisible ? displayQuestions.find(q => q.id === inspectingQuestionId) : undefined;
  const viewerOpen = Boolean(activeQuestion);

  useEffect(() => {
    if (!viewerOpen) return;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [viewerOpen]);

  // Bounded cleanup: sweep keys written under older location-state schemas
  // once per mount so per-level keys never accumulate across sessions.
  useEffect(() => {
    pruneStaleLocationState();
  }, []);

  const [activeBubbles, setActiveBubbles] = useState<Set<number>>(() => {
    return new Set(getSafeStorage<number[]>('local', getLocationStateKey(room.id, level.id, 'bubbles'), []));
  });

  useEffect(() => {
    setSafeStorage('local', getLocationStateKey(room.id, level.id, 'bubbles'), Array.from(activeBubbles));
  }, [activeBubbles, room.id, level.id]);

  const inFlight = useRef(new Set<number>());
  const [pendingPoints, setPendingPoints] = useState<ReadonlySet<number>>(() => new Set());
  const latestInspections = useRef(room.inspections);
  useLayoutEffect(() => {
    latestInspections.current = room.inspections;
  }, [room.inspections]);

  const clickedDeadEnds = new Set([
    ...(room.inspections?.filter((i: RoomInspection) => i.is_dead_end).map((i: RoomInspection) => i.choice_id) || [])
  ]);

  const inspectMutation = useGameMutation({
    mutationFn: async (choiceId: number) => {
      const result = await inspectLocationWithRetry(room.id, choiceId, signal);
      if (!signal?.aborted && !result.isSuccess &&
        (result.kind === 'invalid-response' || isTransientInspectionFailure(result))) {
        await refreshRoomData();
      }
      return result;
    },
    dispatchErrorFeedback: false,
    onError: (error, choiceId) => {
      if (signal?.aborted) return;
      const currentRoom = queryKey ? queryClient?.getQueryData<GameRoom>(queryKey) : undefined;
      const inspections = currentRoom ? currentRoom.inspections : latestInspections.current;
      if (inspections?.some(inspection => inspection.choice_id === choiceId)) {
        setActiveBubbles(prev => new Set(prev).add(choiceId));
        return;
      }
      const title = t(DEFAULT_ERROR_TITLE_KEY);
      setGlobalFeedback({ type: 'error', title, message: error.message || title });
    },
    onSuccess: (data, choiceId) => {
      if (signal?.aborted) return;
      setActiveBubbles(prev => new Set(prev).add(choiceId));
      const canApplyUpdate = data.update && applyRoomUpdate;
      if (data.update && applyRoomUpdate) {
        applyRoomUpdate(data.update);
      } else {
        patchRoomData?.(previous => recordRoomInspection(previous, data.inspection));
      }
      if (data.duplicate || (!canApplyUpdate && !data.inspection.is_dead_end)) void refreshRoomData();
    },
    onSettled: (_data, _error, choiceId) => {
      inFlight.current.delete(choiceId);
      setPendingPoints(new Set(inFlight.current));
    },
  });

  const handlePointClick = (e: React.MouseEvent, choice: Choice) => {
    e.stopPropagation();

    if (isDragging || signal?.aborted || inFlight.current.has(choice.id)) return;

    const isAlreadyDiscovered = room.inspections?.some((inspection: RoomInspection) => inspection.choice_id === choice.id);

    if (isAlreadyDiscovered) {
      setActiveBubbles(prev => {
        const next = new Set(prev);
        if (next.has(choice.id)) next.delete(choice.id);
        else next.add(choice.id);
        return next;
      });
      return;
    }

    inFlight.current.add(choice.id);
    setPendingPoints(new Set(inFlight.current));
    inspectMutation.mutate(choice.id);
  };

  const closeViewer = () => {
    setInspectingQuestionId(null);
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  const clampPosition = (targetX: number, targetY: number, currentScale: number) => {
    if (!wrapperRef.current) return { x: targetX, y: targetY };

    const { clientWidth, clientHeight } = wrapperRef.current;

    const maxX = Math.max(0, (clientWidth * currentScale - (stageRef.current?.clientWidth ?? clientWidth)) / 2);
    const maxY = Math.max(0, (clientHeight * currentScale - (stageRef.current?.clientHeight ?? clientHeight)) / 2);

    return {
      x: Math.min(Math.max(targetX, -maxX), maxX),
      y: Math.min(Math.max(targetY, -maxY), maxY)
    };
  };

  const handleWheel = (e: React.WheelEvent) => {
    const zoomSensitivity = 0.005;
    const delta = e.deltaY * -zoomSensitivity;
    const newScale = Math.min(Math.max(1, scale + delta), 5);

    setScale(newScale);

    if (newScale === 1) {
      setPosition({ x: 0, y: 0 });
    } else {
      setPosition(prev => clampPosition(prev.x, prev.y, newScale));
    }
  };

  const handleMouseDown = (e: React.PointerEvent) => {
    if (scale > 1 && e.button === 0) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsDragging(true);
      setLastMouse({ x: e.clientX, y: e.clientY });
    }
  };

  const handleMouseMove = (e: React.PointerEvent) => {
    if (isDragging && scale > 1) {
      const deltaX = e.clientX - lastMouse.x;
      const deltaY = e.clientY - lastMouse.y;

      const newX = position.x + deltaX;
      const newY = position.y + deltaY;

      setPosition(clampPosition(newX, newY, scale));
      setLastMouse({ x: e.clientX, y: e.clientY });
    }
  };

  const handleMouseUp = () => setIsDragging(false);

  const updateScale = (value: number) => {
    const next = Math.min(5, Math.max(1, value));
    setScale(next);
    setPosition(previous => next === 1 ? { x: 0, y: 0 } : clampPosition(previous.x, previous.y, next));
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.stopPropagation(); closeViewer(); return; }
    if (event.key === 'Tab') {
      const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    if (scale <= 1 || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    setPosition(previous => clampPosition(
      previous.x + (event.key === 'ArrowLeft' ? 40 : event.key === 'ArrowRight' ? -40 : 0),
      previous.y + (event.key === 'ArrowUp' ? 40 : event.key === 'ArrowDown' ? -40 : 0), scale));
  };

  const activeImage = useCaseMedia(activeQuestion?.img_url);

  const fullScreenViewer = activeQuestion ? createPortal(
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={t(keyPrefix + 'inspectLocation')}
      className={locationPhase['location-fullscreen-overlay']} onKeyDown={handleKeyDown}>
      <header className={locationPhase.toolbar}>
        <div className={locationPhase['zoom-controls']}>
          {(['zoomOut', 'zoomIn', 'resetZoom'] as const).map(action => (
            <button key={action} type="button" className={locationPhase['viewer-control']}
              aria-label={t(keyPrefix + action)} title={t(keyPrefix + action)}
              disabled={action === 'zoomIn' ? scale >= 5 : scale <= 1}
              onClick={() => updateScale(action === 'resetZoom' ? 1 : scale + (action === 'zoomIn' ? 0.5 : -0.5))}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                {action === 'resetZoom' ? <path d="M4 10a8 8 0 1 1 1 8M4 4v6h6"/> : <><path d="M5 12h14"/>{action === 'zoomIn' && <path d="M12 5v14"/>}</>}
              </svg>
            </button>
          ))}
          <output className={locationPhase['zoom-value']}>{Math.round(scale * 100)}%</output>
        </div>
      <button
        ref={closeRef} type="button" className={`${locationPhase['viewer-control']} ${locationPhase['exit-control']}`}
        onClick={closeViewer}
        title={t('pages.gameRoom.campaign.levels.location.closeViewer')}
        aria-label={t('pages.gameRoom.campaign.levels.location.closeViewer')}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
      </button>
      </header>

      <div ref={stageRef}
        className={locationPhase['location-image-container']}
        onWheel={handleWheel}
        onPointerDown={handleMouseDown}
        onPointerMove={handleMouseMove}
        onPointerUp={handleMouseUp}
        onPointerCancel={handleMouseUp}
        style={{ cursor: isDragging ? 'grabbing' : (scale > 1 ? 'grab' : 'auto') }}
      >
        <div
          ref={wrapperRef}
          className={locationPhase['location-image-wrapper']}
          style={{
            transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
            '--image-scale': scale
          } as React.CSSProperties}
        >
          <img src={activeImage || '/placeholder-crime-scene.jpg'} alt={t('pages.gameRoom.campaign.levels.location.crimeSceneAlt')} className={locationPhase['location-image-full']} draggable="false" />

          {activeQuestion.choices?.map(choice => {
            const parts = choice.text.split('|');
            if (parts.length < 2) return null;

            const coords = parts[0].trim();
            const title = parts[1].trim();
            const coordParts = coords.split(',');
            if (coordParts.length < 2) return null;

            const x = coordParts[0].trim();
            const y = coordParts[1].trim();

            const inspection = room.inspections?.find((item: RoomInspection) => item.choice_id === choice.id);
            const correctFind = !!inspection && !inspection.is_dead_end;
            const isSelected = !!inspection;
            const isDeadEndClicked = clickedDeadEnds.has(choice.id);

            // STRICT FILTER CHECK
            const isNarrativeLocked = checkIsLockedByNarrative(choice, evidenceIds);
            const isDiscovered = isSelected || isDeadEndClicked;

            let zoneClass = locationPhase['loc-hover-zone'];
            if (correctFind) {
              zoneClass += ` ${locationPhase['selected']}`;
            } else if (isDeadEndClicked || isNarrativeLocked) {
              zoneClass += ` ${locationPhase['investigated']}`;
            }

            const isPending = pendingPoints.has(choice.id) && !isDiscovered;
            const isBubbleActive = isPending || (isDiscovered && (activeBubbles.has(choice.id) || pendingPoints.has(choice.id)));

            // If the element does not meet evidence prerequisites, it completely vanishes
            const isInteractable = !isNarrativeLocked || isDiscovered;
            const isAvailable = room.available_location_point_ids?.includes(choice.id) ?? true;
            const shouldRender = isAvailable && (!isNarrativeLocked || isDiscovered);

            if (!shouldRender) return null;
            return (
              <button type="button" aria-label={title} aria-expanded={isBubbleActive}
                data-discovered={isDiscovered}
                data-edge={Number(x) < 25 ? 'left' : Number(x) > 75 ? 'right' : undefined} data-top={Number(y) < 25}
                aria-disabled={isPending || undefined}
                key={choice.id}
                className={zoneClass}
                style={{
                  top: `${y}%`,
                  left: `${x}%`,
                  cursor: isNarrativeLocked ? 'not-allowed' : (isInteractable ? 'pointer' : 'default'),
                  pointerEvents: shouldRender ? 'auto' : 'none',
                  display: shouldRender ? 'flex' : 'none'
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  if (!isInteractable) return;
                  handlePointClick(e, choice);
                }}
              >
                <span aria-hidden="true" className={locationPhase['loc-crosshair']}></span>

                {!isBubbleActive && (
                  <span className={locationPhase['loc-tooltip']}>
                    {isNarrativeLocked ? t('pages.gameRoom.campaign.levels.location.requiresIntel') : title}
                  </span>
                )}

{isBubbleActive && (
                  <span role="status"
                    className={`${locationPhase['loc-info-bubble']} ${isPending ? '' : locationPhase[correctFind ? 'success' : 'error']}`}>
                    {t(keyPrefix + (isPending ? 'inspecting' : correctFind ? 'foundUseful' : 'nothingFound'))}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  ) : null;

  return (
    <div className={locationPhase['location-phase-wrapper']}>
      {displayQuestions.length === 0 && <p className={locationPhase['location-hint']}>{t(keyPrefix + 'emptyScenes')}</p>}
      {displayQuestions.map(q => (
        <div key={q.id} className={locationPhase['location-thumbnail-container']}>
          <SceneButton type="button" className={locationPhase['location-thumbnail']}
            aria-describedby={`scene-hint-${level.id}-${q.id}`}
            source={q.img_url ?? undefined}
            onClick={() => setInspectingQuestionId(q.id)}>
            <span className={locationPhase['thumbnail-overlay']}>
              <MagnifyingGlass size={24} aria-hidden="true" />
              {t(keyPrefix + 'inspectLocation')}
            </span>
          </SceneButton>
          <p id={`scene-hint-${level.id}-${q.id}`} className={locationPhase['location-hint']}>{q.text || t(keyPrefix + 'enterViewerHint')}</p>
        </div>
      ))}

      {fullScreenViewer}
    </div>
  );
}
import { useCaseMedia } from '@/hooks/useCaseMedia';
