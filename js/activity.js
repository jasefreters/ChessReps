// A small daily log of what you finish (puzzles solved, drill rounds, opening moves practised),
// so My Coach's plan can tick tasks off by itself. Kept for two weeks, in this browser only.
//
// Alongside it, a slimmer daily summary kept for a year, for Your progress:
//   data.history = { 'YYYY-MM-DD': { p: puzzles solved, t: opening moves, d: drill rounds,
//                                    r: puzzle rating you're working at, w: { weakness: [firstTry, tries] } } }

import { dayKey } from './srs.js';

const KEEP_DAYS = 400;

function today(data) {
  const h = (data.history ||= {});
  const k = dayKey(Date.now());
  if (!h[k]) {
    h[k] = {};
    const oldest = dayKey(Date.now() - KEEP_DAYS * 864e5);
    for (const d of Object.keys(h)) if (d < oldest) delete h[d];
  }
  return h[k];
}

export function logActivity(data, ...keys) {
  const log = (data.activity ||= {});
  const day = (log[dayKey(Date.now())] ||= {});
  for (const k of keys) day[k] = (day[k] || 0) + 1;
  const oldest = dayKey(Date.now() - 14 * 864e5);
  for (const d of Object.keys(log)) if (d < oldest) delete log[d];
  const h = today(data);
  for (const k of keys) {
    if (k === 'puzzles:any') h.p = (h.p || 0) + 1;
    else if (k === 'train:any') h.t = (h.t || 0) + 1;
    else if (k.startsWith('drill:')) h.d = (h.d || 0) + 1;
  }
}

/** A puzzle's first attempt this visit: was it solved first try? Grouped by the weakness it tests. */
export function logAttempt(data, weakness, firstTry) {
  if (!weakness) return;
  const w = (today(data).w ||= {});
  const a = (w[weakness] ||= [0, 0]);
  if (firstTry) a[0]++;
  a[1]++;
}

export function logRating(data, rating) {
  if (Number(rating)) today(data).r = Math.round(rating);
}

/** For people who trained before the yearly summary existed: start it from the two-week log. */
export function seedHistory(data) {
  if (data.history) return false;
  data.history = {};
  for (const [d, a] of Object.entries(data.activity || {})) {
    const drills = Object.entries(a).filter(([k]) => k.startsWith('drill:')).reduce((n, [, v]) => n + v, 0);
    data.history[d] = { ...(a['puzzles:any'] ? { p: a['puzzles:any'] } : {}), ...(a['train:any'] ? { t: a['train:any'] } : {}), ...(drills ? { d: drills } : {}) };
  }
  return true;
}

export function activityOn(data, day) {
  return (data.activity || {})[day] || {};
}
