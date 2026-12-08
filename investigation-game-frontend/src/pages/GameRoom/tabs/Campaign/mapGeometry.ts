interface MapGeometry {
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

const COVER_MARGIN = 1.03;

export function getMapTransform(geometry: MapGeometry, anchor: { x: number; y: number }) {
  const { width, height, viewportWidth, viewportHeight } = geometry;
  const scale = COVER_MARGIN * Math.max(viewportWidth / width, viewportHeight / height);
  const scaledWidth = width * scale;
  const scaledHeight = height * scale;

  return {
    scale,
    x: Math.min(0, Math.max(viewportWidth - scaledWidth, viewportWidth / 2 - anchor.x * scaledWidth)),
    y: Math.min(0, Math.max(viewportHeight - scaledHeight, viewportHeight / 2 - anchor.y * scaledHeight)),
  };
}
