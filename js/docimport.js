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

const LAST_LABEL = /\b(?:last|previous|prior)\b[^:]*\bmove\b/i;
const FIELD_ONLY = /^(FEN|Solution|Pattern|Theme|Weakness|(?:last|previous|prior)\b.*\bmove\b(?:\s*\(.*\))?)\s*:?\s*$/i;

/**
 * The previous move from text such as "h1 → f1", "h1-f1", "Rh1-f1", "h1f1",
 * "h1 to f1" or plain SAN like "Rf1" / "...Qxf7+". Returns "h1f1", or
 * "-f1" when only the destination square is known.
 */
export function parseLastMove(text) {
  const t = text.replace(/\(.*?\)/g, (m) => m); // keep brackets: "(h1f1; White rook)" is useful
  let m = /([a-h][1-8])\s*(?:→|->|–|—|-|x|to|\s)?\s*([a-h][1-8])/i.exec(t);
  if (m) return (m[1] + m[2]).toLowerCase();
  m = /(?:^|[\s.…])(?:[KQRBN][a-h]?[1-8]?x?|[a-h]x)?([a-h][1-8])(?:=?[QRBN])?[+#]?(?=$|[\s,;.)])/.exec(t);
  if (m) return `-${m[1]}`;
  if (/O-O-O|0-0-0/.test(t)) return 'O-O-O';
  if (/O-O|0-0/.test(t)) return 'O-O';
  return null;
}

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
  let pending = null; // a field label on its own line (e.g. a table cell); its value is on the next line
  const lastFrom = (line) => {
    const i = line.search(LAST_LABEL);
    const rest = line.slice(i).replace(LAST_LABEL, '').replace(/^[^:]*:/, '');
    return parseLastMove(rest || line);
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const head = /^Puzzle\s+(\d+)\b/i.exec(line);
    if (head) {
      cur = { label: `Puzzle ${head[1]}`, fen: '', solution: '', last: null, pattern: '', elo: '' };
      items.push(cur);
      pending = null;
      const elo = /(\d{3,4}(?:\s*[-–]\s*\d{3,4})?)\s*Elo/i.exec(line);
      if (elo) cur.elo = elo[1].replace(/\s*[-–]\s*/, '–');
      if (LAST_LABEL.test(line)) cur.last = lastFrom(line); // "Puzzle 12 · Last move: Qh5"
      continue;
    }
    if (!cur) continue;
    if (pending) {
      const field = pending;
      pending = null;
      if (/^FEN$/i.test(field)) { cur.fen = line; continue; }
      if (/^Solution$/i.test(field)) { cur.solution = line; continue; }
      if (/^(Pattern|Theme|Weakness)$/i.test(field)) { cur.pattern = line; continue; }
      cur.last = parseLastMove(line);
      continue;
    }
    let m;
    if ((m = FIELD_ONLY.exec(line))) { pending = m[1]; continue; }
    if ((m = /^FEN\s*:?\s+(.+)$/i.exec(line)) && /\//.test(m[1])) cur.fen = m[1].trim();
    else if ((m = /^Solution\s*:\s*(.+)$/i.exec(line))) cur.solution = m[1].trim();
    else if ((m = /^(?:Pattern|Theme|Weakness)\s*:\s*(.+)$/i.exec(line))) cur.pattern = m[1].trim();
    else if ((m = /^(?:Elo|Rating)\s*:\s*(\d{3,4}(?:\s*[-–]\s*\d{3,4})?)/i.exec(line))) cur.elo = m[1].replace(/\s*[-–]\s*/, '–');
    else if (LAST_LABEL.test(line)) cur.last = lastFrom(line);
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
    items.push({ label: tag('Event') || `Puzzle ${i + 1}`, fen, solution: moves, last: null, pattern: tag('Weakness') || tag('Theme'), elo: tag('Elo') || tag('Rating') });
  });
  return items;
}
