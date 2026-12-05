/** Reads a `message` off a value without trusting its type. */
const readMessage = (val: unknown): unknown => {
  if (val === null || typeof val !== 'object' || !('message' in val)) return undefined;
  return val.message;
};

/**
 * Coerces an unknown error/payload value into a renderable string.
 *
 * Guards against React's "Objects are not valid as a React child" crash by
 * guaranteeing a `string` return. Anything that is not a string (or a string
 * reachable one level down through `message`) yields the `fallback`.
 */
export const getSafeString = (val: unknown, fallback: string): string => {
  if (!val) return fallback;
  if (typeof val === 'string') return val;

  const message = readMessage(val);
  if (typeof message === 'string') return message;

  const nested = readMessage(message);
  if (typeof nested === 'string') return nested;

  return fallback;
};

/**
 * Merges a realtime patch payload into an existing collection.
 *
 *   - existing entries keep their original position and take the new value,
 *   - unknown entries are appended in payload order,
 *   - duplicate ids within the payload collapse to the last one.
 *
 * Pure: no mutation of either argument.
 */
export const patchArray = <T extends { id: number | string }>(oldArr: T[] = [], newItems: T[] = []): T[] => {
  const map = new Map<number | string, T>();
  oldArr.forEach((item) => map.set(item.id, item));
  newItems.forEach((item) => map.set(item.id, item));
  return Array.from(map.values());
};

export function groupBy<T, K>(items: readonly T[], keyFor: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyFor(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
