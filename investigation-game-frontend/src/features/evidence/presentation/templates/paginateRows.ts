export function paginateRows(heights: number[], available: number, signoff: number, continuationAvailable = available): number[] {
  const offsets = [0];
  for (const height of heights) offsets.push(offsets[offsets.length - 1] + height);
  return paginateRowRanges(heights.length, (start, end, finalPage) =>
    offsets[end] - offsets[start] + (finalPage ? signoff : 0) <= (start === 0 ? available : continuationAvailable));
}

export function paginateRowRanges(rowCount: number, fits: (start: number, end: number, finalPage: boolean) => boolean): number[] {
  const ends: number[] = [];
  let start = 0;

  while (start < rowCount) {
    if (start === rowCount - 1 || fits(start, rowCount, true)) {
      ends.push(rowCount);
      break;
    }

    // Keep at least one row with the sign-off and always advance past oversized rows.
    let end = start + 1;
    let high = rowCount - 1;
    while (end < high) {
      const candidate = Math.ceil((end + high) / 2);
      if (fits(start, candidate, false)) end = candidate;
      else high = candidate - 1;
    }
    ends.push(end);
    start = end;
  }

  return ends;
}
