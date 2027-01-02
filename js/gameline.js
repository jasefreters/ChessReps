// How your game went on: the moves actually played after a puzzle from your own games.
// New puzzles save them when Find my mistakes makes them (p.gameLine, SAN, starting with your move).
// Older ones are filled in here from chess.com's public archives, once, matched by the game's link.

import { Chess } from './chesslib.js';

const API = 'https://api.chess.com/pub/player/';
export const LINE_PLIES = 40;

const same = (a, b) => a.split(' ').slice(0, 3).join(' ') === b.split(' ').slice(0, 3).join(' ');

/** The moves played from this position on, in a game's PGN (SAN list), or null if it isn't there. */
export function lineFromPgn(pgn, fen) {
  const g = new Chess();
  try { g.loadPgn(pgn); } catch { return null; }
  const moves = g.history();
  const c = new Chess();
  for (let i = 0; i <= moves.length; i++) {
    if (same(c.fen(), fen)) return moves.slice(i, i + LINE_PLIES);
    if (i < moves.length) c.move(moves[i]);
  }
  return null;
}

/**
 * Fill gameLine (and the date) for the puzzles in a set that lack it, from the player's chess.com
 * archives, newest month first, up to 12 months. Puzzles whose game isn't there get gameMissing.
 * Returns how many puzzles changed.
 */
export async function fillGameLines(puzzles, username) {
  const want = new Map();
  for (const p of puzzles) if (!p.gameLine && !p.gameMissing && /chess\.com\/game/.test(p.source || '')) want.set(p.source.replace(/\/+$/, ''), [...(want.get(p.source.replace(/\/+$/, '')) || []), p]);
  if (!want.size || !username) return 0;
  const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
  const months = ((await get(`${API}${encodeURIComponent(username.toLowerCase())}/games/archives`)).archives || []).slice(-12).reverse();
  let filled = 0;
  for (const m of months) {
    if (!want.size) break;
    let games = [];
    try { ({ games = [] } = await get(m)); } catch { continue; } // skip a month that won't load
    for (const g of games) {
      const list = want.get(String(g.url || '').replace(/\/+$/, ''));
      if (!list || !g.pgn) continue;
      for (const p of list) {
        const line = lineFromPgn(g.pgn, p.fen);
        if (line) { p.gameLine = line; if (!p.played && g.end_time) p.played = g.end_time * 1000; filled++; }
      }
      want.delete(String(g.url).replace(/\/+$/, ''));
    }
  }
  // Games not in the last 12 months: note it, so they aren't looked for every time.
  for (const list of want.values()) for (const p of list) p.gameMissing = true;
  return filled + [...want.values()].flat().length;
}

/** "18... Bxg5 19. hxg5 Qxg5+" for moves (SAN) starting from fen. */
export function numbered(fen, moves, from = 0) {
  const f = fen.split(' ');
  let n = Number(f[5]) || 1;
  let white = f[1] === 'w';
  const out = [];
  moves.forEach((m, i) => {
    if (i >= from) out.push(white ? `${n}. ${m}` : i === from ? `${n}... ${m}` : m);
    if (!white) n++;
    white = !white;
  });
  return out.join(' ');
}
