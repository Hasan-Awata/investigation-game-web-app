import { useLayoutEffect, useRef, useState } from 'react';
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
  onEnterZone: (zoneId: number) => void;
  returnPinId: number | null;
  mapImageUrl?: string | null;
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

export default function CampaignMap({ zones, unlockedLevelIds, charactersByZone, onEnterZone, returnPinId, mapImageUrl, isVisible = true }: CampaignMapProps) {
  const { t } = useTranslation();
  const { url: mapSource, pending } = useRoomImageState(mapImageUrl ? assetUrl(mapImageUrl) : '');
  const [unreadableMap, setUnreadableMap] = useState('');
  const [fallbackUnavailable, setFallbackUnavailable] = useState(false);
  const map = mapSource !== unreadableMap ? mapSource : '';
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<ReactZoomPanPinchContentRef>(null);
  const updateTransformRef = useRef<(() => void) | null>(null);
  const previousLayout = useRef<{ source: string; width: number; height: number } | null>(null);
  const source = map || assetUrl('/Maps/tactical-damascus-blueprint.png');
  const returnPin = useRef<HTMLButtonElement>(null);
  const restoredFocus = useRef(false);

  useLayoutEffect(() => {
    if (!isVisible || restoredFocus.current || !returnPin.current) return;
    returnPin.current.focus({ preventScroll: true });
    restoredFocus.current = true;
  }, [isVisible, returnPinId]);

  const visibleZones = zones.flatMap(zone => {
    const hasDiscoveredLevel = zone.levels?.some(level => level.is_initial || unlockedLevelIds.has(level.id));
    if (!hasDiscoveredLevel) return [];

    return [{ zone, pinId: `zone-pin-${zone.id}` }];
  });
  const initialPin = visibleZones.at(-1)?.zone;
  const initialCoords = initialPin ? getPinCoordinates(initialPin, visibleZones.length - 1) : null;
  const initialX = initialCoords ? parseFloat(initialCoords.left) / 100 : 0.5;
  const initialY = initialCoords ? parseFloat(initialCoords.top) / 100 : 0.5;
  const selectedZone = visibleZones.find(({ zone }) => zone.id === selectedZoneId)?.zone;

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const image = imageRef.current;
    if (!isVisible || !viewport || !image) return;

    const updateTransform = () => {
      const controls = controlsRef.current;
      const width = viewport.clientWidth;
      const height = viewport.clientHeight;
      const artworkWidth = image.offsetWidth;
      const artworkHeight = image.offsetHeight;
      if (!controls || !image.complete || (!image.naturalWidth && !image.dataset.fallbackUnavailable)
        || !width || !height || !artworkWidth || !artworkHeight) return;

      const previous = previousLayout.current;
      const sameSource = previous?.source === source;
      if (sameSource && previous.width === width && previous.height === height) return;

      const { scale, positionX, positionY } = controls.state;
      const anchor = sameSource
        ? {
            x: (previous.width / 2 - positionX) / (artworkWidth * scale),
            y: (previous.height / 2 - positionY) / (artworkHeight * scale),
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
      previousLayout.current = { source, width, height };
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
  }, [fallbackUnavailable, initialX, initialY, isVisible, source]);

  return (
    <div ref={viewportRef} className={campaignMap['campaign-map-container']} aria-busy={pending || undefined}>
      {isVisible && mapImageUrl && (pending || !map) && (
        <div className={campaignMap['map-media-status']} role="status">
          {pending && <PendingIndicator inline />}
          {t(pending ? 'pages.gameRoom.campaign.map.loading' : 'pages.gameRoom.campaign.map.unavailable')}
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
        panning={{ velocityDisabled: true }}
      >
        <TransformComponent
          wrapperClass={campaignMap['map-transform-wrapper']}
          contentClass={campaignMap['map-transform-content']}
        >
          <div className={campaignMap['custom-map-canvas']}>
            <img
              ref={imageRef}
              key={source}
              src={source}
              alt={t('pages.gameRoom.campaign.map.imageAlt')}
              className={campaignMap['custom-map-image']}
              data-fallback-unavailable={(!map && fallbackUnavailable) || undefined}
              onError={() => {
                if (map) setUnreadableMap(map);
                else setFallbackUnavailable(true);
              }}
            />

            {visibleZones.map(({ zone, pinId }, index) => {
              return (
                <button
                  type="button"
                  key={zone.id}
                  id={pinId}
                  ref={returnPinId === zone.id ? returnPin : undefined}
                  aria-label={zone.title}
                  className={campaignMap['map-pin-wrapper']}
                  style={getPinCoordinates(zone, index)}
                  onClick={() => setSelectedZoneId(zone.id)}
                >
                  <ZonePin />
                  <span className={campaignMap['pin-tooltip']} aria-hidden="true" dir="auto">
                    {zone.title}
                  </span>
                </button>
              );
            })}
          </div>
        </TransformComponent>
      </TransformWrapper>

      {isVisible && selectedZone && (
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
