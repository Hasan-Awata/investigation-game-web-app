export function paginateRows(heights: number[], available: number, signoff: number): number[] {
  const ends: number[] = [];
  let remaining = heights.reduce((sum, height) => sum + height, 0);
  let start = 0;

  while (start < heights.length) {
    if (remaining + signoff <= available || start === heights.length - 1) {
      ends.push(heights.length);
      break;
    }

    let end = start + 1;
    let used = heights[start];
    while (end < heights.length - 1 && used + heights[end] <= available) {
      used += heights[end++];
    }
    ends.push(end);
    remaining -= used;
    start = end;
  }

  return ends;
}
