// What players at your level actually reply, from Lichess games (data/replies.json, built once
// from the Lichess open database, CC0). Used to put the replies you'll really meet first.
// Optional: if the file can't be loaded, repertoires keep their old order.

import { setReplyWeights } from './repertoire.js';

export const BANDS = [
  { id: 0, name: 'under 1200' }, { id: 1, name: '1200 to 1500' }, { id: 2, name: '1500 to 1800' },
  { id: 3, name: '1800 to 2100' }, { id: 4, name: '2100 and up' },
];
let data = null; // { games, bands, pos: { posKey: { san: [5 counts] } } }

/** Load the statistics (same site, cached for offline use). Resolves whether or not it worked. */
export function loadReplies() {
  return fetch(new URL('../data/replies.json', import.meta.url))
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d || !d.pos) return;
      const pos = {};
      for (const [k, v] of Object.entries(d.pos)) {
        pos[k] = {};
        for (const part of v.split(';')) { const [san, c] = part.split(':'); pos[k][san] = c.split(',').map(Number); }
      }
      data = { games: d.games, pos };
    })
    .catch(() => {});
}

export const repliesLoaded = () => Boolean(data);

/** A chess.com rating in roughly Lichess terms (Lichess ratings run higher at club level). */
export const lichessFromChessCom = (r) => Math.round(0.85 * r + 500);

/** The band to use: the saved choice, or one worked out from your chess.com rating (or 1200 to 1500). */
export function bandFor(d) {
  const set = d.settings && d.settings.replyBand;
  if (set === 'off') return null;
  if (set !== undefined && set !== 'auto' && BANDS[Number(set)]) return Number(set);
  const r = myRating(d);
  if (!r) return 1;
  const l = lichessFromChessCom(r);
  return [1200, 1500, 1800, 2100].filter((b) => l >= b).length;
}

/** Your chess.com rating from My Coach (rapid first), if there is one. */
export function myRating(d) {
  const c = d.coach || {};
  const r = (c.mode === 'manual' && c.manual ? c.manual.ratings : c.report && c.report.ratings) || {};
  return Number(r.Rapid || r.Blitz || r.Daily || r.Bullet) || 0;
}

/** Tell the repertoire code which band to weight replies by (null: the old order). */
export function applyBand(band) {
  if (!data || band === null || band === undefined) { setReplyWeights(null); return; }
  const tot = (p) => Object.values(p).reduce((a, c) => a + c[band], 0);
  setReplyWeights({
    weight: (key, san) => {
      const p = data.pos[key];
      if (!p) return undefined; // no statistics here: the repertoire's own weights
      const c = p[san];
      return c ? c[band] + 1 : 1; // a reply rarely played at this level still counts a little
    },
    share: (key, san) => {
      const p = data.pos[key];
      if (!p) return undefined;
      const t = tot(p);
      return t ? (p[san] ? p[san][band] : 0) / t : undefined;
    },
  });
}

/** How often players in this band reply each way here: [{ san, share }], most played first. */
export function repliesAt(key, band) {
  const p = data && data.pos[key];
  if (!p || band === null) return [];
  const tot = Object.values(p).reduce((a, c) => a + c[band], 0);
  if (!tot) return [];
  return Object.entries(p).map(([san, c]) => ({ san, share: c[band] / tot })).filter((x) => x.share > 0).sort((a, b) => b.share - a.share);
}
