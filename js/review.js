// Missed puzzles come back for another go: 1 day later, then 3, then 7.
// A miss (a hint, a wrong move or the solution shown) starts again from 1 day.
// Saved as data.puzzleReview = { puzzleId: { due: 'YYYY-MM-DD', step } } in this browser only.

import { dayKey } from './srs.js';

const STEPS = [1, 3, 7];
const inDays = (n) => dayKey(Date.now() + n * 864e5);

export function noteResult(data, id, result) {
  const q = (data.puzzleReview ||= {});
  const r = q[id];
  if (result !== 'clean') { q[id] = { due: inDays(1), step: 0 }; return; }
  if (!r || r.due > dayKey(Date.now())) return; // solved before it was due: leave the schedule alone
  const step = r.step + 1;
  if (step >= STEPS.length) delete q[id];
  else q[id] = { due: inDays(STEPS[step]), step };
}

/** Puzzle ids due today or earlier, oldest first. */
export function dueIds(data) {
  const today = dayKey(Date.now());
  return Object.entries(data.puzzleReview || {})
    .filter(([, r]) => r && r.due <= today)
    .sort((a, b) => (a[1].due < b[1].due ? -1 : a[1].due > b[1].due ? 1 : 0))
    .map(([id]) => id);
}

export function laterCount(data) {
  const today = dayKey(Date.now());
  return Object.values(data.puzzleReview || {}).filter((r) => r && r.due > today).length;
}

/**
 * Puzzles made from your own games' mistakes join the review: you got them wrong once already, in a real game.
 * Five a day, so a big scan doesn't flood today's list. Each is marked so it is only added once.
 */
export function enrolMistakes(data, perDay = 5) {
  const q = (data.puzzleReview ||= {});
  let k = 0;
  for (const p of data.myPuzzles || []) {
    if (!p || p.inReview || !String(p.setId || '').startsWith('mistakes-')) continue;
    p.inReview = true;
    if (!q[p.id]) q[p.id] = { due: inDays(Math.floor(k / perDay)), step: 0 };
    k++;
  }
  return k;
}
