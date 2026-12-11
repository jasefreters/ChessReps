// Read puzzle documents in the browser: Word (.docx), plain text and PGN.
// Nothing is uploaded anywhere; the file is read on this device.

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/** Pull one file out of a .zip (a .docx is a zip) without any library. */
async function unzipEntry(buf, name) {
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("This doesn't look like a Word (.docx) file.");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const fname = dec.decode(new Uint8Array(buf, p + 46, nlen));
    if (fname === name) {
      const lnlen = dv.getUint16(local + 26, true);
      const lxlen = dv.getUint16(local + 28, true);
      const data = new Uint8Array(buf, local + 30 + lnlen + lxlen, csize);
      if (method === 0) return dec.decode(data);
      if (method === 8) {
        if (typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to read .docx files. Save the document as .txt and import that instead.');
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Response(stream).text();
      }
      throw new Error('This .docx uses a compression this page cannot read. Save it as .txt and import that instead.');
    }
    p += 46 + nlen + xlen + clen;
  }
  return null;
}

/** { text, title } from a .docx: one line per paragraph. */
export async function readDocx(file) {
  const buf = await file.arrayBuffer();
  const xml = await unzipEntry(buf, 'word/document.xml');
  if (!xml) throw new Error("This .docx has no document text in it.");
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const lines = [];
  for (const para of doc.getElementsByTagNameNS(W_NS, 'p')) {
    let line = '';
    for (const el of para.getElementsByTagNameNS(W_NS, '*')) {
      if (el.localName === 't') line += el.textContent;
      else if (el.localName === 'tab') line += ' ';
      else if (el.localName === 'br') line += '\n';
    }
    if (line.trim()) lines.push(line);
  }
  let title = '';
  try {
    const core = await unzipEntry(buf, 'docProps/core.xml');
    if (core) title = new DOMParser().parseFromString(core, 'application/xml').getElementsByTagName('dc:title')[0]?.textContent || '';
  } catch { /* no title */ }
  return { text: lines.join('\n'), title: title.trim() };
}

const SQUARES = /\b([a-h][1-8])\s*(?:→|->|–|—|-|to)\s*([a-h][1-8])\b/;

/**
 * Find puzzles in document text. Understands:
 *  - blocks headed "Puzzle N" with "FEN:", "Solution:", optional "Pattern:"
 *    and a "last move" line giving two squares (e.g. "Last move: h1 → f1");
 *  - PGN games with a [FEN "…"] tag (title from [Event], weakness from [Weakness] or [Theme]).
 * Returns [{ label, fen, solution, last, pattern }]; checking happens later.
 */
export function findPuzzles(text) {
  if (/\[FEN\s+"/.test(text)) return findPgnPuzzles(text);
  const items = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = /^Puzzle\s+(\d+)\b/i.exec(line);
    if (head) {
      cur = { label: `Puzzle ${head[1]}`, fen: '', solution: '', last: null, pattern: '' };
      items.push(cur);
      continue;
    }
    if (!cur) continue;
    let m;
    if ((m = /^FEN\s*:\s*(.+)$/i.exec(line))) cur.fen = m[1].trim();
    else if ((m = /^Solution\s*:\s*(.+)$/i.exec(line))) cur.solution = m[1].trim();
    else if ((m = /^(?:Pattern|Theme|Weakness)\s*:\s*(.+)$/i.exec(line))) cur.pattern = m[1].trim();
    else if (/last/i.test(line) && (m = SQUARES.exec(line))) cur.last = m[1] + m[2];
    else if (cur.solution && !/^[A-Z][a-z]+\s*:/.test(line)) cur.solution += ` ${line}`; // solution running onto the next line
  }
  return items;
}

function findPgnPuzzles(text) {
  const items = [];
  const games = text.split(/(?=\[Event\s+")/);
  games.forEach((g, i) => {
    const tag = (name) => (new RegExp(`\\[${name}\\s+"([^"]*)"\\]`).exec(g) || [])[1] || '';
    const fen = tag('FEN');
    if (!fen) return;
    const moves = g.replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ').trim();
    items.push({ label: tag('Event') || `Puzzle ${i + 1}`, fen, solution: moves, last: null, pattern: tag('Weakness') || tag('Theme') });
  });
  return items;
}
