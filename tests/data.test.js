// The parts that decide what you're taught and when: scheduling, saving, importing, and the puzzles themselves.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { Chess } from '../js/chesslib.js';
import { schedule, introduce, isDue, DAY, MINUTE, startOfDay } from '../js/srs.js';
import { loadData, saveData, normalize, defaultData } from '../js/store.js';
import * as R from '../js/repertoire.js';
import { importPgn, exportPgn } from '../js/pgn.js';
import { SAMPLES } from '../js/samples.js';

const now = new Date(2026, 5, 1, 9).getTime(), mid = () => 0.5; // mid = no random spread

test('a move learned right comes back after 1 day, 3 days, then longer; a miss comes back in a minute', () => {
  let c = introduce(null, now);
  assert.strictEqual(c.due, now + MINUTE);
  const gaps = [];
  let t = now;
  for (let i = 0; i < 4; i++) { c = schedule(c, 'good', t, mid); gaps.push(c.interval); t = c.due; }
  assert.deepStrictEqual(gaps, [1, 3, 8, 20]);
  c = schedule(c, 'again', t, mid);
  assert.strictEqual(c.due, t + MINUTE);
  assert.strictEqual(c.state, 'learning');
  assert.ok(c.ease < 2.5 && c.ease >= 1.3);
  assert.ok(!isDue({ state: 'new', due: 0 }, t));
});

test('intervals are whole calendar days across a daylight-saving change', () => {
  const t = new Date(2026, 9, 3, 22).getTime(); // the night NSW clocks go forward
  const c = schedule(introduce(null, t), 'good', t, mid);
  assert.strictEqual(new Date(c.due).getDate(), 4);
  assert.strictEqual(c.due, startOfDay(c.due));
  assert.ok(c.due - t < DAY);
});

test('saved data comes back the same, and data that cannot be read is kept, not lost', () => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  const d = defaultData();
  d.repertoires.push(R.createRepertoire({ name: 'Test', color: 'w' }));
  assert.ok(saveData(d));
  assert.deepStrictEqual(loadData(), d);
  m.set('book-moves:v1', '{"repertoires": [');
  assert.strictEqual(loadData(), null);
  assert.strictEqual(m.get('book-moves:v1:unreadable'), '{"repertoires": [');
  assert.throws(() => normalize({ hello: 1 }), /isn't a Book Moves backup/);
});

test('PGN with variations survives an export and import', () => {
  const rep = R.createRepertoire({ name: 'T', color: 'b' });
  const res = importPgn(rep, '1. e4 c6 2. d4 (2. Nc3 d5 3. Nf3) d5 3. e5 (3. exd5 cxd5) Bf5 *');
  assert.deepStrictEqual(res.errors, []);
  const again = R.createRepertoire({ name: 'T', color: 'b' });
  importPgn(again, exportPgn(rep));
  assert.deepStrictEqual(again.nodes, rep.nodes);
  assert.strictEqual(R.lines(rep).length, 3);
});

test('the sample repertoires import with no illegal moves', () => {
  for (const s of SAMPLES) assert.deepStrictEqual(importPgn(R.createRepertoire(s), s.pgn).errors, [], s.name);
});

test('every built-in puzzle is a legal position with a legal solution', () => {
  const bad = [];
  let n = 0;
  for (const cat of JSON.parse(readFileSync(new URL('../data/puzzles.json', import.meta.url))).categories) for (const p of cat.puzzles) {
    n++;
    try {
      const g = new Chess(p.fen);
      for (const m of p.moves.split(' ')) g.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
    } catch (e) { bad.push(p.id + ': ' + e.message); }
  }
  assert.deepStrictEqual(bad, []);
  assert.strictEqual(n, 484);
});

test('a missed puzzle comes back 1, 3 then 7 days later; a miss starts it again', async () => {
  const { noteResult, dueIds } = await import('../js/review.js');
  const { dayKey } = await import('../js/srs.js');
  const real = Date.now;
  let t = new Date(2026, 5, 1, 9).getTime();
  Date.now = () => t;
  try {
    const d = {};
    const days = (n) => { t += n * 864e5; };
    noteResult(d, 'p1', 'helped');
    assert.deepStrictEqual(dueIds(d), []); // not today
    days(1); assert.deepStrictEqual(dueIds(d), ['p1']);
    noteResult(d, 'p1', 'clean'); assert.strictEqual(d.puzzleReview.p1.due, dayKey(t + 3 * 864e5));
    days(3); noteResult(d, 'p1', 'shown'); assert.deepStrictEqual(d.puzzleReview.p1, { due: dayKey(t + 864e5), step: 0 });
    for (const gap of [1, 3, 7]) { days(gap); noteResult(d, 'p1', 'clean'); }
    assert.deepStrictEqual(d.puzzleReview, {}); // learned: off the list
    noteResult(d, 'p2', 'clean'); assert.deepStrictEqual(d.puzzleReview, {}); // first-try solves are never added
  } finally { Date.now = real; }
});

test('every built-in puzzle gets a plain explanation of its key move', async () => {
  const { explainPuzzle } = await import('../js/explain.js');
  for (const cat of JSON.parse(readFileSync(new URL('../data/puzzles.json', import.meta.url))).categories) for (const p of cat.puzzles) {
    const m = p.moves.split(' ');
    const why = explainPuzzle({ fen: p.fen, lead: m[0], line: m.slice(1) });
    assert.match(why, /^\S+ .+\.$/, p.id);
  }
});

test('Your progress keeps a daily summary for a year, and milestones are only announced when newly earned', async () => {
  const { logActivity, logAttempt, logRating, seedHistory } = await import('../js/activity.js');
  const { dayKey } = await import('../js/srs.js');
  const real = Date.now;
  let t = new Date(2026, 5, 1, 9).getTime();
  Date.now = () => t;
  try {
    const d = { activity: { [dayKey(t - 864e5)]: { 'puzzles:any': 4, 'drill:lines': 1 } } };
    assert.strictEqual(seedHistory(d), true);
    assert.deepStrictEqual(d.history[dayKey(t - 864e5)], { p: 4, d: 1 });
    assert.strictEqual(seedHistory(d), false); // only once
    logActivity(d, 'puzzles:l2', 'puzzles:any');
    logAttempt(d, 'fork', true); logAttempt(d, 'fork', false); logRating(d, 912.4);
    assert.deepStrictEqual(d.history[dayKey(t)], { p: 1, w: { fork: [1, 2] }, r: 912 });
    t += 30 * 864e5; logActivity(d, 'train:any');
    assert.ok(d.history[dayKey(t - 30 * 864e5)], 'a month later the summary is still there');
    assert.ok(!d.activity[dayKey(t - 30 * 864e5)], 'the detailed log keeps two weeks');
  } finally { Date.now = real; }
});

test('Thinking games data: every position, move and game is legal', async () => {
  const fs = await import('node:fs');
  const { Chess } = await import('../js/chesslib.js');
  const T = JSON.parse(fs.readFileSync(new URL('../data/think.json', import.meta.url)));
  const ok = (fen, u) => { try { new Chess(fen).move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); return true; } catch { return false; } };
  const pass = (fen) => { const p = fen.split(' '); p[1] = p[1] === 'w' ? 'b' : 'w'; p[3] = '-'; return p.join(' '); };
  assert.ok(T.pos.length >= 500 && T.plans.length >= 100 && T.games.length >= 40);
  for (const [fen, best, , alt, , thr] of T.pos) {
    assert.ok(ok(fen, best), `best ${best} in ${fen}`);
    if (alt) assert.ok(ok(fen, alt), `alt ${alt} in ${fen}`);
    if (thr) assert.ok(ok(pass(fen), thr), `threat ${thr} in ${fen}`);
  }
  for (const p of T.plans) {
    assert.strictEqual(p.opts.length, 3);
    for (const [u] of p.opts) assert.ok(ok(p.fen, u), `plan ${u} in ${p.fen}`);
    assert.ok(p.opts.slice(1).every((o) => o[2] < p.opts[0][2]), 'the first plan is the best');
  }
  for (const g of T.games) { const c = new Chess(); for (const m of g.m.split(' ')) c.move(m); assert.ok(['1-0', '0-1'].includes(g.r)); }
  // Find the defence: the defending move is legal and holds far better than the next best.
  assert.ok(T.defend.length >= 100);
  for (const [fen, best, sc, second] of T.defend) {
    assert.ok(ok(fen, best), `defence ${best} in ${fen}`);
    assert.ok(sc - second >= 150, `defence gap in ${fen}`);
  }
});

test('Move notes: every written note is a legal line, and reasons work for every library line', async () => {
  const { Chess } = await import('../js/chesslib.js');
  const { noteLines, explainMove } = await import('../js/why.js');
  assert.ok(noteLines().length >= 60);
  for (const line of noteLines()) {
    const c = new Chess();
    for (const m of line.split(' ')) assert.doesNotThrow(() => c.move(m), `note line ${line}`);
  }
  const c = new Chess();
  let prev = null;
  for (const san of 'e4 c6 d4 d5 exd5 cxd5 c4 Nc6 Nc3 Nf6 Bg5 dxc4 d5 Na5'.split(' ')) {
    const text = explainMove(c.fen(), san, { prev });
    assert.ok(text && text.length > 10 && text.endsWith('.'), `reason for ${san}`);
    prev = c.move(san);
  }
});

test('Monthly report card: counts the month\'s days, puzzles and rating change, and last month separately', async () => {
  const { monthReport } = await import('../js/progress.js');
  const { dayKey } = await import('../js/srs.js');
  const now = new Date();
  const thisMonth = (d) => dayKey(new Date(now.getFullYear(), now.getMonth(), d, 12).getTime());
  const lastMonth = (d) => dayKey(new Date(now.getFullYear(), now.getMonth() - 1, d, 12).getTime());
  const data = { history: { [lastMonth(10)]: { p: 20, r: 900 }, [thisMonth(1)]: { p: 5, r: 920, w: { fork: [3, 5] } } }, coach: {}, bests: {} };
  if (now.getDate() >= 2) data.history[thisMonth(2)] = { p: 7, t: 10, r: 935, w: { fork: [1, 5] } };
  const m = monthReport(data, 0);
  assert.strictEqual(m.trained, now.getDate() >= 2 ? 2 : 1);
  assert.strictEqual(m.p, now.getDate() >= 2 ? 12 : 5);
  assert.strictEqual(m.puzzle.from, 900);
  const prev = monthReport(data, 1);
  assert.strictEqual(prev.trained, 1);
  assert.strictEqual(prev.p, 20);
  assert.ok(prev.done);
});

test('Combining a backup from another device keeps everything on this one and adds the rest', async () => {
  const { normalize, mergeData } = await import('../js/store.js');
  const rep = (id, cards, extra = {}) => ({ id, name: id, color: 'w', root: 'start', nodes: { start: {} }, cards, ...extra });
  const phone = normalize({
    repertoires: [rep('r1', { a: { state: 'review', last: 5 } })],
    myPuzzles: [{ id: 'p1', fen: 'x', line: ['e2e4'] }],
    puzzleProgress: { lich1: { result: 'clean', at: 1 }, lich2: { result: 'shown', at: 1 } },
    history: { '2026-12-20': { p: 12 }, '2026-12-21': { p: 3, w: { fork: [1, 3] } } },
    activity: { '2026-12-21': { 'puzzles:any': 3 } },
    bests: { day: [12, '2026-12-20'] },
  });
  const computer = normalize({
    repertoires: [rep('r1', { a: { state: 'review', last: 9 }, b: { state: 'review', last: 9 } }), rep('r2', {}, { presetId: 'coach:w:Caro-Kann Defense' })],
    myPuzzles: [{ id: 'p2', fen: 'y', line: ['d2d4'] }],
    puzzleProgress: { lich1: { result: 'shown', at: 2 }, lich2: { result: 'clean', at: 2 }, lich3: { result: 'helped', at: 2 } },
    history: { '2026-12-21': { p: 8, w: { fork: [4, 6] } }, '2026-12-22': { p: 5 } },
    activity: { '2026-12-21': { 'puzzles:any': 8 } },
    bests: { day: [9, '2026-12-22'] },
    coach: { mode: 'manual', manual: { at: 10 }, done: { '2026-12-21:m': { '0-0': true } } },
  });
  const m = mergeData(phone, computer);
  assert.deepStrictEqual(m.repertoires.map((r) => r.id), ['r1', 'r2']);
  assert.deepStrictEqual(Object.keys(m.repertoires[0].cards).sort(), ['a', 'b']);
  assert.strictEqual(m.repertoires[0].cards.a.last, 9); // the more recent review of the same move
  assert.deepStrictEqual(m.myPuzzles.map((p) => p.id), ['p1', 'p2']);
  assert.strictEqual(m.puzzleProgress.lich1.result, 'clean'); // never goes backwards
  assert.strictEqual(m.puzzleProgress.lich2.result, 'clean');
  assert.strictEqual(m.puzzleProgress.lich3.result, 'helped');
  assert.deepStrictEqual(m.history['2026-12-20'], { p: 12 });
  assert.strictEqual(m.history['2026-12-21'].p, 8); // the bigger figure, not both added
  assert.deepStrictEqual(m.history['2026-12-21'].w.fork, [4, 6]);
  assert.strictEqual(m.history['2026-12-22'].p, 5);
  assert.strictEqual(m.activity['2026-12-21']['puzzles:any'], 8);
  assert.strictEqual(m.bests.day[0], 12);
  assert.strictEqual(m.coach.manual.at, 10);
  // Combining the same backup again changes nothing.
  assert.deepStrictEqual(mergeData(m, computer), m);
});

test('Thinking games data: every stored last move fits its position', async () => {
  const { Chess } = await import('../js/chesslib.js');
  const d = JSON.parse(readFileSync(new URL('../data/think.json', import.meta.url)));
  const all = [...d.pos.map((x) => [x[0], x[7]]), ...d.defend.map((x) => [x[0], x[4]]), ...d.plans.map((x) => [x.fen, x.lm])].filter(([, u]) => u);
  assert.ok(all.length > 600);
  for (const [fen, u] of all) {
    const c = new Chess(fen);
    const moved = c.get(u.slice(2, 4));
    assert.ok(moved && moved.color !== c.turn() && !c.get(u.slice(0, 2)), `${fen} ${u}`);
  }
});
