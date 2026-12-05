import { useLayoutEffect, useRef, useState } from 'react';
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';
import { useTranslation } from 'react-i18next';
import type { ReactZoomPanPinchContentRef } from 'react-zoom-pan-pinch';
import type { Character, Zone } from '@/types';
import { useRoomImageState } from '@/hooks/useCaseMedia';
import { PendingIndicator } from '@/components/ChunkPending';
import ZoneCard from './ZoneCard';
import { assetUrl } from '@/utils/assetUrl';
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

const MAP_SCALE = 1.03;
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

export default function CampaignMap({ zones, unlockedLevelIds, charactersByZone, onEnterZone, returnPinId, mapImageUrl, isVisible = true }: CampaignMapProps) {
  const { t } = useTranslation();
  const { url: mapSource, pending } = useRoomImageState(isVisible && mapImageUrl ? assetUrl(mapImageUrl) : '');
  const [unreadableMap, setUnreadableMap] = useState('');
  const map = mapSource !== unreadableMap ? mapSource : '';
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const centeredImageSrc = useRef<string | null>(null);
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
  const targetPinId = visibleZones.at(-1)?.pinId;
  const selectedZone = visibleZones.find(({ zone }) => zone.id === selectedZoneId)?.zone;

  const centerLoadedMap = ({ zoomToElement, centerView }: ReactZoomPanPinchContentRef) => {
    const image = imageRef.current;
    // The image can finish loading while another tab is visible.
    if (!image?.complete || !image.naturalWidth || !image.getClientRects().length || centeredImageSrc.current === image.src) return;

    centeredImageSrc.current = image.src;
    if (targetPinId) {
      zoomToElement(targetPinId, MAP_SCALE, 0);
    } else {
      centerView(MAP_SCALE, 0);
    }
  };

  return (
    <div className={campaignMap['campaign-map-container']} aria-busy={pending || undefined}>
      {isVisible && mapImageUrl && (pending || !map) && (
        <div className={campaignMap['map-media-status']} role="status">
          {pending && <PendingIndicator inline />}
          {t(pending ? 'pages.gameRoom.campaign.map.loading' : 'pages.gameRoom.campaign.map.unavailable')}
        </div>
      )}
      <TransformWrapper
        initialScale={MAP_SCALE}
        minScale={MAP_SCALE}
        maxScale={MAP_SCALE}
        limitToBounds={true}
        disablePadding={true}
        wheel={{ disabled: true }}
        pinch={{ disabled: true }}
        doubleClick={{ disabled: true }}
        panning={{ velocityDisabled: true }}
        onInit={centerLoadedMap}
      >
        {controls => (
          <TransformComponent
            wrapperClass={campaignMap['map-transform-wrapper']}
            contentClass={campaignMap['map-transform-content']}
          >
            <div className={campaignMap['custom-map-canvas']}>
              <img
                ref={imageRef}
                src={map || assetUrl('/Maps/tactical-damascus-blueprint.png')}
                alt={t('pages.gameRoom.campaign.map.imageAlt')}
                className={campaignMap['custom-map-image']}
                onLoad={() => centerLoadedMap(controls)}
                onError={() => { if (map) setUnreadableMap(map); }}
              />

              {visibleZones.map(({ zone, pinId }, index) => {
                const coords = zone.coord_x && zone.coord_y
                  ? { left: `${zone.coord_x}%`, top: `${zone.coord_y}%` }
                  : getFallbackCoordinates(index);

                return (
                  <button
                    type="button"
                    key={zone.id}
                    id={pinId}
                    ref={returnPinId === zone.id ? returnPin : undefined}
                    aria-label={zone.title}
                    className={campaignMap['map-pin-wrapper']}
                    style={coords}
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
        )}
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
