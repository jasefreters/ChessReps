// Your uploaded puzzles (data.myPuzzles, not the ones made from your own games), matched to
// a plan theme: by the weakness saved with the puzzle, else by words in its description.
// Used by the Coach plan (a task appears only when 5+ unsolved ones match) and by the
// puzzle page #puzzles-own-<theme>-<level>.

const WORDS = {
  line: /\b(pin|pinned|pins|skewer|discover|discovery|discovered|x-ray)/i,
  fork: /\b(fork|double attack|double-attack|two targets)/i,
  hanging: /\b(hanging|undefended|unprotected|loose piece|en prise|free piece)/i,
  king: /\b(mate|checkmate|king safety|king attack|exposed king|back rank|back-rank)/i,
  trapped: /\btrap(ped)? piece|\btrapped\b/i,
  overload: /\b(overload|overloaded|overworked|deflect|deflection|decoy)/i,
  guard: /\b(remove the guard|removing the guard|remove-the-guard|removal of the defender|undermin)/i,
};

const isUploaded = (p) => p && p.fen && !/^mistakes-/.test(p.setId || '');

/** The plan theme a puzzle fits, or null. */
export function themeOf(p) {
  if (p.weakness && WORDS[p.weakness]) return p.weakness;
  const text = `${p.pattern || ''} ${p.set || ''} ${p.title || ''}`;
  for (const [id, re] of Object.entries(WORDS)) if (re.test(text)) return id;
  return null;
}

/**
 * Uploaded puzzles on one theme: unsolved first (solved ones after), then those rated within
 * the level (lo–hi), then easiest first. level is { lo, hi } or null.
 */
export function ownPuzzles(data, theme, level = null) {
  const prog = data.puzzleProgress || {};
  const elo = (p) => Number(p.elo) || null;
  const inLevel = (p) => Boolean(level && elo(p) && elo(p) >= level.lo && elo(p) <= level.hi);
  return (data.myPuzzles || [])
    .filter((p) => isUploaded(p) && themeOf(p) === theme)
    .map((p, i) => ({ p, i }))
    .sort((a, b) => Boolean(prog[a.p.id]) - Boolean(prog[b.p.id]) || inLevel(b.p) - inLevel(a.p) || (elo(a.p) || 9999) - (elo(b.p) || 9999) || a.i - b.i)
    .map((x) => x.p);
}

/** How many uploaded puzzles on this theme are still unsolved. */
export const unsolvedOwn = (data, theme) => ownPuzzles(data, theme).filter((p) => !(data.puzzleProgress || {})[p.id]).length;
