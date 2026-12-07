export type Span = { start: number; end: number };

export type MedicalBlock = { size: number; text?: string[] };

export function slices(blocks: MedicalBlock[], span: Span) {
  let offset = 0;
  return blocks.map(block => {
    const start = Math.max(0, span.start - offset);
    const end = Math.min(block.size, span.end - offset);
    offset += block.size;
    return start < end ? { text: block.text?.slice(start, end).join('') } : null;
  });
}
