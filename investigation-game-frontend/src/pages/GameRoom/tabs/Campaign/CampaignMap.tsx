import { useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';
import { useTranslation } from 'react-i18next';
import type { ReactZoomPanPinchContentRef } from 'react-zoom-pan-pinch';
import type { Character, Zone } from '@/types';
import { useRoomImageState } from '@/hooks/useCaseMedia';
import { PendingIndicator } from '@/components/ChunkPending';
import ZoneCard from './ZoneCard';
import { assetUrl } from '@/utils/assetUrl';
import { getMapTransform } from './mapGeometry';
import campaignMap from './CampaignMap.module.css';

interface CampaignMapProps {
  zones: Zone[];
  unlockedLevelIds: Set<number>;
  charactersByZone: ReadonlyMap<number, readonly Character[]>;
  isZoneVisited: (zoneId: number) => boolean;
  onEnterZone: (zoneId: number) => void;
  returnPinId: number | null;
  mapImageUrl?: string | null;
  mapRecordPending: boolean;
  pinRecordsPending: boolean;
  summariesPending: boolean;
  summariesFailed: boolean;
  retrySummaries: () => void;
  isVisible?: boolean;
}

const ZonePin = () => (
  <svg width="40" height="48" viewBox="0 0 40 48" fill="none" className={campaignMap['tactical-svg-pin']} aria-hidden="true">
    <path d="M 20 44 L 11 30 A 15 15 0 1 1 29 30 Z" fill="#141518" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
    <circle cx="18" cy="16" r="4.5" stroke="currentColor" strokeWidth="2" />
    <line x1="21" y1="19" x2="24.5" y2="22.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
  </svg>
);

function getFallbackCoordinates(index: number) {
  const row = Math.floor(index / 3);
  const column = index % 3;
  const x = row % 2 === 0 ? 20 + (column * 30) : 80 - (column * 30);
  const y = 20 + (row * 25);
  return { top: `${y}%`, left: `${x}%` };
}

function getPinCoordinates(zone: Zone, index: number) {
  return zone.coord_x && zone.coord_y
    ? { left: `${zone.coord_x}%`, top: `${zone.coord_y}%` }
    : getFallbackCoordinates(index);
}

function MapPin({ zone, index, pinRef, onSelect, animateOnMount, isVisible, isUnvisited }: {
  zone: Zone;
  index: number;
  pinRef?: Ref<HTMLButtonElement>;
  onSelect: () => void;
  animateOnMount: boolean;
  isVisible: boolean;
  isUnvisited: boolean;
}) {
  const { t } = useTranslation();
  const [entering, setEntering] = useState(animateOnMount);
  if (entering && !isVisible) setEntering(false);

  return (
    <button
      type="button"
      id={`zone-pin-${zone.id}`}
      ref={pinRef}
      aria-label={zone.title}
      aria-description={isUnvisited ? t('pages.gameRoom.campaign.map.unvisitedZone') : undefined}
      className={campaignMap['map-pin-wrapper']}
      style={getPinCoordinates(zone, index)}
      data-entering={entering || undefined}
      data-unvisited={isUnvisited || undefined}
      onAnimationEnd={() => setEntering(false)}
      onClick={onSelect}
    >
      <ZonePin />
      <span className={campaignMap['pin-tooltip']} aria-hidden="true" dir="auto">{zone.title}</span>
    </button>
  );
}

export default function CampaignMap({
  zones, unlockedLevelIds, charactersByZone, isZoneVisited, onEnterZone, returnPinId, mapImageUrl,
  mapRecordPending, pinRecordsPending, summariesPending, summariesFailed, retrySummaries, isVisible = true,
}: CampaignMapProps) {
  const { t } = useTranslation();
  const { url: mapSource, pending: mediaPending } = useRoomImageState(mapImageUrl ? assetUrl(mapImageUrl) : '');
  const [unreadableMap, setUnreadableMap] = useState('');
  const [fallbackUnavailable, setFallbackUnavailable] = useState(false);
  const map = mapSource !== unreadableMap ? mapSource : '';
  const fallback = assetUrl('/Maps/tactical-damascus-blueprint.png');
  const source = mapRecordPending || mediaPending ? undefined : map || fallback;
  const fallbackFailed = source === fallback && fallbackUnavailable;
  const [mapLayout, setMapLayout] = useState<{ source?: string; initialPinIds?: ReadonlySet<number> }>({ source });
  if (mapLayout.source !== source) setMapLayout({ source });
  const initialPinIds = mapLayout.source === source ? mapLayout.initialPinIds : undefined;
  const mapReady = initialPinIds !== undefined;
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<ReactZoomPanPinchContentRef>(null);
  const updateTransformRef = useRef<(() => void) | null>(null);
  const previousLayout = useRef<{
    image: HTMLImageElement; width: number; height: number; artworkWidth: number; artworkHeight: number;
  } | null>(null);
  const returnPin = useRef<HTMLButtonElement>(null);
  const restoredFocus = useRef(false);

  const visibleZones = useMemo(() => zones.filter(zone =>
    zone.levels?.some(level => level.is_initial || unlockedLevelIds.has(level.id))), [zones, unlockedLevelIds]);
  const initialPin = visibleZones.at(-1);
  const initialCoords = initialPin ? getPinCoordinates(initialPin, visibleZones.length - 1) : null;
  const initialX = initialCoords ? parseFloat(initialCoords.left) / 100 : 0.5;
  const initialY = initialCoords ? parseFloat(initialCoords.top) / 100 : 0.5;
  const selectedZone = visibleZones.find(zone => zone.id === selectedZoneId);
  const hasReturnPin = visibleZones.some(zone => zone.id === returnPinId);

  useLayoutEffect(() => {
    if (!isVisible || !mapReady || !hasReturnPin || restoredFocus.current || !returnPin.current) return;
    returnPin.current.focus({ preventScroll: true });
    restoredFocus.current = true;
  }, [hasReturnPin, isVisible, mapReady, returnPinId]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const image = imageRef.current;
    if (!isVisible || !source || !viewport || !image) return;

    const updateTransform = () => {
      const controls = controlsRef.current;
      const width = viewport.clientWidth;
      const height = viewport.clientHeight;
      const artworkWidth = image.offsetWidth;
      const artworkHeight = image.offsetHeight;
      if (!controls || (!fallbackFailed && (!image.complete || !image.naturalWidth))
        || !width || !height || !artworkWidth || !artworkHeight) return;

      const previous = previousLayout.current;
      const sameImage = previous?.image === image;
      if (!sameImage && pinRecordsPending) return;
      if (sameImage && previous.width === width && previous.height === height
        && previous.artworkWidth === artworkWidth && previous.artworkHeight === artworkHeight) return;

      const { scale, positionX, positionY } = controls.state;
      const anchor = sameImage
        ? {
            x: (previous.width / 2 - positionX) / (previous.artworkWidth * scale),
            y: (previous.height / 2 - positionY) / (previous.artworkHeight * scale),
          }
        : { x: initialX, y: initialY };
      const next = getMapTransform({
        width: artworkWidth,
        height: artworkHeight,
        viewportWidth: width,
        viewportHeight: height,
      }, anchor);

      controls.setTransform(next.x, next.y, next.scale, 0);
      viewport.style.setProperty('--map-pin-scale', String(1 / next.scale));
      previousLayout.current = { image, width, height, artworkWidth, artworkHeight };
      if (!sameImage) setMapLayout({ source, initialPinIds: new Set(visibleZones.map(zone => zone.id)) });
    };

    updateTransformRef.current = updateTransform;
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(updateTransform);
    observer?.observe(viewport);
    image.addEventListener('load', updateTransform);
    updateTransform();

    return () => {
      updateTransformRef.current = null;
      observer?.disconnect();
      image.removeEventListener('load', updateTransform);
    };
  }, [fallbackFailed, initialX, initialY, isVisible, pinRecordsPending, source, visibleZones]);

  const loading = !mapReady || summariesPending;
  const artworkUnavailable = fallbackFailed || (!!mapImageUrl && !map);

  return (
    <div ref={viewportRef} className={campaignMap['campaign-map-container']}>
      {isVisible && (summariesFailed || loading || artworkUnavailable) && (
        <div className={campaignMap['map-media-status']} role="status">
          {summariesFailed ? <>
            <span>{t('pages.gameRoom.content.failed')}</span>
            <button type="button" onClick={retrySummaries}>{t('retry')}</button>
          </> : loading ? <>
            <PendingIndicator inline />
            {t(mapReady ? 'pages.gameRoom.content.loading' : 'pages.gameRoom.campaign.map.loading')}
          </> : t('pages.gameRoom.campaign.map.unavailable')}
        </div>
      )}
      <TransformWrapper
        onInit={controls => {
          // A cached image can be measurable before the transform elements initialize.
          controlsRef.current = controls;
          updateTransformRef.current?.();
        }}
        limitToBounds={true}
        disablePadding={true}
        wheel={{ disabled: true }}
        pinch={{ disabled: true }}
        doubleClick={{ disabled: true }}
        panning={{ disabled: !mapReady || !isVisible, velocityDisabled: true }}
      >
        <TransformComponent
          wrapperClass={campaignMap['map-transform-wrapper']}
          contentClass={campaignMap['map-transform-content']}
        >
          <div className={campaignMap['custom-map-canvas']} data-map-ready={mapReady} inert={!mapReady}>
            {source && <img
              ref={imageRef}
              key={source}
              src={source}
              alt={t('pages.gameRoom.campaign.map.imageAlt')}
              className={campaignMap['custom-map-image']}
              data-fallback-unavailable={fallbackFailed || undefined}
              onError={() => {
                if (source === fallback) setFallbackUnavailable(true);
                else setUnreadableMap(source);
              }}
            />}

            {initialPinIds && visibleZones.map((zone, index) => (
              <MapPin
                key={zone.id}
                zone={zone}
                index={index}
                pinRef={returnPinId === zone.id ? returnPin : undefined}
                onSelect={() => setSelectedZoneId(zone.id)}
                animateOnMount={isVisible && !initialPinIds.has(zone.id)}
                isVisible={isVisible}
                isUnvisited={!isZoneVisited(zone.id)}
              />
            ))}
          </div>
        </TransformComponent>
      </TransformWrapper>

      {isVisible && mapReady && selectedZone && (
        <ZoneCard
          zone={selectedZone}
          unlockedLevelIds={unlockedLevelIds}
          characters={charactersByZone.get(selectedZone.id)}
          onClose={() => setSelectedZoneId(null)}
          onEnter={onEnterZone}
        />
      )}
    </div>
  );
}
