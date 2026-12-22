import mammoth from 'mammoth';

export interface ExtractedPage {
  page: number | null; // null for formats without pages
  text: string;
}

/**
 * PDFs: rebuild lines from positioned text items so tables keep their row structure.
 * Items on the same baseline become one line; a wide horizontal gap becomes " | ",
 * so a table row like "Q3   12.4   +8%" reads as "Q3 | 12.4 | +8%" instead of loose words.
 */
async function extractPdf(buf: Buffer): Promise<ExtractedPage[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true });
  const doc = await task.promise;

  const pages: ExtractedPage[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    type Item = { str: string; x: number; y: number; w: number; h: number };
    const items: Item[] = [];
    for (const it of content.items as any[]) {
      if (!('str' in it) || !it.str.trim()) continue;
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: Math.abs(it.transform[3]) || 10 });
    }
    // group into lines by y (PDF y grows upward)
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Item[][] = [];
    for (const it of items) {
      const line = lines[lines.length - 1];
      if (line && Math.abs(line[0].y - it.y) <= Math.max(2, it.h * 0.35)) line.push(it);
      else lines.push([it]);
    }
    const text = lines
      .map((line) => {
        line.sort((a, b) => a.x - b.x);
        let out = '';
        let prevEnd: number | null = null;
        for (const it of line) {
          if (prevEnd !== null) {
            const gap = it.x - prevEnd;
            const charW = it.str.length ? it.w / it.str.length : 5;
            if (gap > Math.max(4, charW * 1.0)) out += ' | ';
            else if (gap > charW * 0.15 && !out.endsWith(' ') && !it.str.startsWith(' ')) out += ' ';
          }
          out += it.str;
          prevEnd = it.x + it.w;
        }
        return out.replace(/\s+/g, ' ').trim();
      })
      .filter(Boolean)
      .join('\n');
    pages.push({ page: p, text });
    page.cleanup();
  }
  await task.destroy();
  return pages;
}

function htmlToText(html: string) {
  return html
    .replace(/<(td|th)([^>]*)>\s*<p>/gi, '<$1$2>')
    .replace(/<\/p>\s*<\/(td|th)>/gi, '</$1>')
    .replace(/<\/(td|th)>\s*<(td|th)[^>]*>/gi, ' | ')
    .replace(/<\/(p|tr|h[1-6]|li)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

export async function extractText(filename: string, buf: Buffer): Promise<ExtractedPage[]> {
  const ext = filename.toLowerCase().split('.').pop();
  if (ext === 'pdf') return extractPdf(buf);
  if (ext === 'docx') {
    // HTML keeps table structure; convert rows to "cell | cell" lines like the PDF path.
    const { value: html } = await mammoth.convertToHtml({ buffer: buf });
    return [{ page: null, text: htmlToText(html) }];
  }
  if (ext === 'txt' || ext === 'md' || ext === 'csv') return [{ page: null, text: buf.toString('utf8') }];
  throw new Error('Unsupported file type. Upload PDF, DOCX, TXT, MD or CSV.');
}

export const SUPPORTED_EXTENSIONS = ['pdf', 'docx', 'txt', 'md', 'csv'];
