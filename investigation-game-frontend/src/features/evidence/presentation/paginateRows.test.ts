import { describe, expect, it } from 'vitest';
import { paginateRows } from './paginateRows';

describe('paginateRows', () => {
  it('fills each page with as many measured rows as fit and reserves the sign-off on the last page', () => {
    expect(paginateRows([36, 34, 28, 39, 40, 16, 18], 100, 20)).toEqual([3, 6, 7]);
    expect(paginateRows([36, 34], 100, 30)).toEqual([2]);
  });

  it('keeps at least one row with the sign-off and advances past an oversized row', () => {
    expect(paginateRows([38, 40, 18], 100, 20)).toEqual([2, 3]);
    expect(paginateRows([110, 15, 25], 100, 20)).toEqual([1, 3]);
  });
});
