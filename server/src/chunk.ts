import type { ExtractedPage } from './extract.js';

export interface Chunk {
  page: number | null;
  content: string;
}

const TARGET = 1200; // characters (~300 tokens): small enough to cite precisely
const OVERLAP = 200;

/**
 * Split each page on line boundaries, never mid-line, so table rows stay whole.
 * Chunks never cross pages, which keeps page citations exact.
 */
export function chunkPages(pages: ExtractedPage[]): Chunk[] {
  const chunks: Chunk[] = [];
  for (const { page, text } of pages) {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    let current: string[] = [];
    let size = 0;
    let fresh = 0; // lines added since the last flush (overlap lines don't count)
    const flush = () => {
      if (!fresh) return;
      chunks.push({ page, content: current.join('\n') });
      // carry the last lines forward as overlap for context
      const keep: string[] = [];
      let kept = 0;
      for (let i = current.length - 1; i >= 0 && kept < OVERLAP; i--) {
        keep.unshift(current[i]);
        kept += current[i].length;
      }
      current = keep.length < current.length ? keep : [];
      size = current.reduce((s, l) => s + l.length, 0);
      fresh = 0;
    };
    for (const line of lines) {
      // very long single lines (e.g. paragraphs without breaks) are split by sentence
      const parts = line.length > TARGET ? line.match(/[^.!?]+[.!?]*\s*/g) ?? [line] : [line];
      for (const part of parts) {
        if (size + part.length > TARGET && size > 0) flush();
        current.push(part.trim());
        size += part.length;
        fresh++;
      }
    }
    if (fresh) chunks.push({ page, content: current.join('\n') });
  }
  return chunks.filter((c) => c.content.length > 20);
}
