const points: Record<string, [number, number]> = {
  front_head: [63, 30], front_chest: [63, 88], front_abdomen: [62, 130],
  front_right_arm: [29, 115], front_left_arm: [94, 115], front_right_leg: [48, 203], front_left_leg: [73, 203],
  back_head: [215, 30], back_upper: [214, 88], back_lower: [214, 132],
  back_left_arm: [181, 115], back_right_arm: [246, 115], back_left_leg: [200, 203], back_right_leg: [225, 203],
};

export type MarkerPoint = [number, number];

function coordinate(value: string | undefined, min: number, max: number, fallback: number) {
  const digits = value?.trim().replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15));
  if (!digits || !/^[0-9]{1,3}$/.test(digits)) return fallback;
  return min + (max - min) * Math.min(Number(digits), 100) / 100;
}

export function markerPoint(region: string, x?: string, y?: string): MarkerPoint {
  const [defaultX, defaultY] = points[region] ?? [138, 130];
  return [coordinate(x, 11, 265, defaultX), coordinate(y, 11, 255, defaultY)];
}
