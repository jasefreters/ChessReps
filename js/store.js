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
    ...(d.woodpecker && typeof d.woodpecker === 'object' ? { woodpecker: d.woodpecker } : {}), // Woodpecker cycles: { theme: { ids, cycles, cur } }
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

// ------------------------------------------------------------ combining two devices' data

const RANK = { shown: 0, helped: 1, clean: 2 };
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const practised = (r) => Object.values(r.cards || {}).filter((c) => c && c.state !== 'new').length;

/** Each day's counts from both: the bigger figure, not both added (the same day may be in both). */
function maxCounts(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (typeof v === 'number') out[k] = Math.max(Number(out[k]) || 0, v);
    else if (out[k] === undefined) out[k] = v;
  }
  return out;
}

/** One repertoire that's on both devices: the more practised one, with each move's more recent review from the other. */
function mergeRep(a, b) {
  const [base, other] = practised(a) >= practised(b) ? [a, b] : [b, a];
  const r = { ...base, cards: { ...base.cards }, nodes: { ...other.nodes, ...base.nodes } };
  for (const [k, c] of Object.entries(other.cards || {})) {
    const mine = r.cards[k];
    if (!mine || (c && (c.last || 0) > (mine.last || 0))) r.cards[k] = c;
  }
  if (base.notes || other.notes) r.notes = { ...(other.notes || {}), ...(base.notes || {}) };
  return r;
}

/**
 * Everything on this device plus everything in a backup from another device, with nothing on
 * this device lost. Both are already normalised. Settings stay this device's.
 */
export function mergeData(here, there) {
  const out = { ...here };
  // Repertoires: the same one (same id, the same My Coach opening, or the same name, side and start) is combined; the rest are added.
  const reps = here.repertoires.map((r) => ({ ...r }));
  for (const r of there.repertoires) {
    const i = reps.findIndex((x) => x.id === r.id || (x.presetId && x.presetId === r.presetId) || (x.name === r.name && x.color === r.color && x.root === r.root));
    if (i >= 0) reps[i] = mergeRep(reps[i], r);
    else reps.push(r);
  }
  out.repertoires = reps;
  // Puzzles you added, and how far you got with each puzzle.
  const ids = new Set(here.myPuzzles.map((p) => p.id));
  out.myPuzzles = [...here.myPuzzles, ...there.myPuzzles.filter((p) => !ids.has(p.id))];
  out.puzzleProgress = { ...here.puzzleProgress };
  for (const [id, p] of Object.entries(there.puzzleProgress || {})) {
    const mine = out.puzzleProgress[id];
    if (!mine || (RANK[p.result] || 0) > (RANK[mine.result] || 0)) out.puzzleProgress[id] = p;
  }
  if (here.puzzleReview || there.puzzleReview) out.puzzleReview = { ...(there.puzzleReview || {}), ...(here.puzzleReview || {}) };
  if (here.puzzleTargets || there.puzzleTargets) out.puzzleTargets = { ...(there.puzzleTargets || {}), ...(here.puzzleTargets || {}) };
  // Woodpecker: per theme, keep whichever copy has got further.
  if (here.woodpecker || there.woodpecker) {
    const far = (w) => (w && Array.isArray(w.cycles) ? w.cycles.length * 1000 : 0) + (w && w.cur && w.cur.done ? Object.keys(w.cur.done).length : 0);
    out.woodpecker = { ...(there.woodpecker || {}) };
    for (const [k, w] of Object.entries(here.woodpecker || {})) if (far(w) >= far(out.woodpecker[k])) out.woodpecker[k] = w;
  }
  // Days: what was done, and the yearly summary.
  if (here.activity || there.activity) {
    out.activity = { ...(here.activity || {}) };
    for (const [d, v] of Object.entries(there.activity || {})) out.activity[d] = maxCounts(out.activity[d], v);
  }
  if (here.history || there.history) {
    out.history = { ...(here.history || {}) };
    for (const [d, v] of Object.entries(there.history || {})) {
      const mine = out.history[d];
      if (!mine) { out.history[d] = v; continue; }
      const h = maxCounts(mine, v);
      if (mine.w || v.w) {
        h.w = { ...(mine.w || {}) };
        for (const [k, pair] of Object.entries(v.w || {})) if (!h.w[k] || pair[1] > h.w[k][1]) h.w[k] = pair;
      }
      out.history[d] = h;
    }
  }
  // Drills: each game's record from whichever device played it more; daily challenge days from both.
  if (here.drills || there.drills) {
    out.drills = { ...(here.drills || {}) };
    for (const [k, v] of Object.entries(there.drills || {})) {
      const mine = out.drills[k];
      const pick = !mine || ((v && v.tried) || 0) > ((mine && mine.tried) || 0) ? v : mine;
      out.drills[k] = isObj(mine) && isObj(v) && (mine.days || v.days) ? { ...pick, days: { ...(v.days || {}), ...(mine.days || {}) } } : pick;
    }
  }
  // Milestones: the first day earned. Personal bests: the better value.
  if (here.milestones || there.milestones) {
    out.milestones = { ...(there.milestones || {}), ...(here.milestones || {}) };
    for (const [k, d] of Object.entries(there.milestones || {})) if (here.milestones && here.milestones[k] && d < here.milestones[k]) out.milestones[k] = d;
  }
  if (here.bests || there.bests) {
    out.bests = { ...(here.bests || {}) };
    for (const [k, v] of Object.entries(there.bests || {})) if (!out.bests[k] || (Array.isArray(v) && v[0] > out.bests[k][0])) out.bests[k] = v;
  }
  if (here.league || there.league) {
    const a = here.league || {};
    const b = there.league || {};
    out.league = { ...b, ...a, name: a.name || b.name || '', friends: { ...(b.friends || {}), ...(a.friends || {}) } };
  }
  // My Coach: the newer plan, keeping ticks, added games and positions from both.
  if (here.coach || there.coach) {
    const when = (c) => (c ? Math.max((c.report && c.report.at) || 0, (c.manual && c.manual.at) || 0) : -1);
    const [base, other] = when(here.coach) >= when(there.coach) ? [here.coach, there.coach] : [there.coach, here.coach];
    const c = { ...(other || {}), ...base };
    if (other) {
      c.done = { ...(other.done || {}) };
      for (const [wk, t] of Object.entries(base.done || {})) c.done[wk] = { ...(c.done[wk] || {}), ...t };
      const byId = (a = [], b = []) => [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))];
      if (base.played || other.played) c.played = byId(base.played, other.played).sort((x, y) => y.at - x.at).slice(0, 30);
      if (base.winPositions || other.winPositions) c.winPositions = [...(base.winPositions || []), ...(other.winPositions || []).filter((w) => !(base.winPositions || []).some((x) => x.fen === w.fen))].slice(0, 40);
      if (base.autoBuilt || other.autoBuilt) c.autoBuilt = [...new Set([...(base.autoBuilt || []), ...(other.autoBuilt || [])])];
      if (base.goal || other.goal) c.goal = base.goal || other.goal;
    }
    out.coach = c;
  }
  return normalize(out);
}
