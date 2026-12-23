// A small daily log of what you finish (puzzles solved, drill rounds, opening moves practised),
// so My Coach's plan can tick tasks off by itself. Kept for two weeks, in this browser only.

import { dayKey } from './srs.js';

export function logActivity(data, ...keys) {
  const log = (data.activity ||= {});
  const day = (log[dayKey(Date.now())] ||= {});
  for (const k of keys) day[k] = (day[k] || 0) + 1;
  const oldest = dayKey(Date.now() - 14 * 864e5);
  for (const d of Object.keys(log)) if (d < oldest) delete log[d];
}

export function activityOn(data, day) {
  return (data.activity || {})[day] || {};
}
