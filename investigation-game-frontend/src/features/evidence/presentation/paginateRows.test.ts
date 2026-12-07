import { describe, expect, it } from 'vitest';
import { paginateRowRanges, paginateRows } from './paginateRows';

describe('paginateRows', () => {
  it('fills each page with as many measured rows as fit and reserves the sign-off on the last page', () => {
    expect(paginateRows([36, 34, 28, 39, 40, 16, 18], 100, 20)).toEqual([3, 6, 7]);
    expect(paginateRows([36, 34], 100, 30)).toEqual([2]);
  });

  it('keeps at least one row with the sign-off and advances past an oversized row', () => {
    expect(paginateRows([38, 40, 18], 100, 20)).toEqual([2, 3]);
    expect(paginateRows([110, 15, 25], 100, 20)).toEqual([1, 3]);
  });

  it('uses the continuation capacity and accepts a final page that fits exactly with its sign-off', () => {
    const fits = (start: number, end: number, finalPage: boolean) =>
      (end - start) * 30 + (finalPage ? 10 : 0) <= (start === 0 ? 60 : 100);
    expect(paginateRowRanges(5, fits)).toEqual([2, 5]);
    expect(paginateRowRanges(6, fits)).toEqual([2, 5, 6]);
    expect(paginateRows([30, 30, 30, 30, 30], 60, 10, 100)).toEqual([2, 5]);
  });
});
