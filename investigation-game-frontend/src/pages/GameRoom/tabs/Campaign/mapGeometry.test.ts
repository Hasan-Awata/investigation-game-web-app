import { describe, expect, it } from 'vitest';
import { getMapTransform } from './mapGeometry';

describe('campaign map geometry', () => {
  it.each([
    [1920, 360],
    [1920, 994],
    [1640, 994],
    [400, 1080],
  ])('covers a %i by %i viewport even when centered on an edge pin', (viewportWidth, viewportHeight) => {
    const width = 1280;
    const height = 720;
    const { x, y, scale } = getMapTransform({ width, height, viewportWidth, viewportHeight }, { x: 0, y: 1 });

    expect(x).toBe(0);
    expect(y).toBeCloseTo(viewportHeight - height * scale);
    expect(x + width * scale).toBeGreaterThanOrEqual(viewportWidth);
    expect(y + height * scale).toBeGreaterThanOrEqual(viewportHeight - 1e-8);
  });

  it('keeps the artwork point at the viewport center when the sidebar opens', () => {
    const width = 1600;
    const height = 900;
    const anchor = { x: 0.53, y: 0.5 };
    const { x, y, scale } = getMapTransform({ width, height, viewportWidth: 1640, viewportHeight: 1080 }, anchor);

    expect(x + anchor.x * width * scale).toBeCloseTo(820);
    expect(y + anchor.y * height * scale).toBeCloseTo(540);
  });
});
