// Everything is saved in this browser's localStorage.

const KEY = 'book-moves:v1';

export function defaultData() {
  return {
    version: 1,
    settings: { newPerDay: 10 },
    repertoires: [],
    daily: { date: '', newSeen: 0 },
    myPuzzles: [],
    puzzleProgress: {},
  };
}

/** Validate and fill in defaults. Throws if `d` isn't usable. */
export function normalize(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.repertoires)) {
    throw new Error("This file isn't a Book Moves backup.");
  }
  const base = defaultData();
  const repertoires = d.repertoires.filter(
    (r) => r && typeof r.id === 'string' && typeof r.name === 'string' && (r.color === 'w' || r.color === 'b') &&
      typeof r.root === 'string' && r.nodes && typeof r.nodes === 'object',
  ).map((r) => ({ ...r, cards: r.cards && typeof r.cards === 'object' ? r.cards : {} }));
  return {
    ...base,
    settings: { ...base.settings, ...(d.settings || {}) },
    daily: { ...base.daily, ...(d.daily || {}) },
    myPuzzles: Array.isArray(d.myPuzzles)
      ? d.myPuzzles.filter((p) => p && typeof p.id === 'string' && typeof p.fen === 'string' && Array.isArray(p.line))
      : [],
    puzzleProgress: d.puzzleProgress && typeof d.puzzleProgress === 'object' ? d.puzzleProgress : {},
    ...(d.coach && typeof d.coach === 'object' ? { coach: d.coach } : {}), // My Coach summary and plan ticks
    ...(d.drills && typeof d.drills === 'object' ? { drills: d.drills } : {}), // drill best scores
    ...(d.activity && typeof d.activity === 'object' ? { activity: d.activity } : {}), // what was finished each day (two weeks)
    ...(d.puzzleReview && typeof d.puzzleReview === 'object' ? { puzzleReview: d.puzzleReview } : {}), // missed puzzles and when they come back
    ...(d.puzzleTargets && typeof d.puzzleTargets === 'object' ? { puzzleTargets: d.puzzleTargets } : {}), // puzzle rating you're working at, per set
    ...(d.history && typeof d.history === 'object' ? { history: d.history } : {}), // a small daily summary for Your progress (a year)
    ...(d.milestones && typeof d.milestones === 'object' ? { milestones: d.milestones } : {}), // milestones earned, with the day
    ...(d.league && typeof d.league === 'object' ? { league: d.league } : {}), // mates league: your nickname and your mates' codes
    ...(d.bests && typeof d.bests === 'object' ? { bests: d.bests } : {}), // personal bests: { id: [value, day first beaten] }
    repertoires,
  };
}

export function loadData() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return normalize(JSON.parse(raw));
  } catch {
    // The page starts fresh and will save over KEY, so keep what couldn't be read: it may be repairable.
    try { if (raw) localStorage.setItem(`${KEY}:unreadable`, raw); } catch { /* storage full or blocked */ }
    return null;
  }
}

const BACKUP_KEY = `${KEY}:backup-asked`;
const BACKUP_EVERY = 7 * 86400000;
const BACKUP_PUZZLES = 50;

const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/**
 * Why to remind about a backup now, or null: a week since the last backup (or "Not now"),
 * or 50 puzzles solved since then. Only once there is something worth saving.
 */
export function backupReason(data, now = Date.now()) {
  let since = 0;
  try { since = Number(localStorage.getItem(BACKUP_KEY)) || 0; } catch { return null; }
  const prog = Object.values(data.puzzleProgress || {});
  const practised = data.repertoires.some((r) => r.cards && Object.keys(r.cards).length);
  if (!practised && !prog.length && !(data.myPuzzles || []).length && !data.coach) return null;
  const never = !since;
  if (!since) since = Math.min(...data.repertoires.map((r) => r.created || now), ...prog.map((p) => (p && p.at) || now), now);
  const from = dayOf(since);
  let base = 0; // puzzles already solved that day before the backup
  try { base = Number(localStorage.getItem(`${BACKUP_KEY}:base`)) || 0; } catch { /* ignore */ }
  const solved = Object.entries(data.activity || {}).filter(([d]) => d >= from).reduce((n, [, a]) => n + ((a && a['puzzles:any']) || 0), 0) - (never ? 0 : base);
  if (solved >= BACKUP_PUZZLES) return { kind: 'puzzles', solved, never };
  if (now - since >= BACKUP_EVERY) return { kind: 'week', never };
  return null;
}

export function backupDue(data, now = Date.now()) {
  return Boolean(backupReason(data, now));
}

export function backupAsked(now = Date.now()) {
  try {
    localStorage.setItem(BACKUP_KEY, String(now));
    const act = (JSON.parse(localStorage.getItem(KEY) || '{}').activity || {})[dayOf(now)] || {};
    localStorage.setItem(`${BACKUP_KEY}:base`, String(act['puzzles:any'] || 0));
  } catch { /* storage full or blocked */ }
}

export function saveData(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
