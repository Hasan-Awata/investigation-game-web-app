export function fitText(characters: string[], start: number, fits: (text: string, end: number) => boolean): number {
  let limit = Math.min(start + 128, characters.length);
  let end = start;
  while (fits(characters.slice(start, limit).join(''), limit)) {
    end = limit;
    if (end === characters.length) return end;
    limit = Math.min(start + 2 * (end - start), characters.length);
  }
  while (limit - end > 1) {
    const middle = Math.floor((limit + end) / 2);
    if (fits(characters.slice(start, middle).join(''), middle)) end = middle;
    else limit = middle;
  }
  // Preserve whole words when the last line ends mid-word.
  const breakAt = characters.slice(start, end).findLastIndex(character => /\s/u.test(character));
  return breakAt > 0 && end - (start + breakAt) < 40 && !/\s/u.test(characters[end]) ? start + breakAt + 1 : end;
}
