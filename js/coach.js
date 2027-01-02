import { tabbed, reveal } from './tabs.js';
// My Coach: a training program built from a player's own games.
// Games come from chess.com's public API (just a username, no sign-in) or an
// uploaded PGN file. Everything is worked out in the browser; only a summary
// and the plan's ticks are saved, in this browser.

import { unsolvedOwn } from './ownpuzzles.js';
import { lookHref } from './look.js';
import { Chess } from './chesslib.js';
import * as R from './repertoire.js';
import { loadOpenings } from './library.js';
import { buildPreset, mergeInto } from './presets.js';
import { analyse, stop as stopEngine } from './engine.js';
import { activityOn, logActivity } from './activity.js';
import { dueIds, enrolMistakes } from './review.js';
import { progressSummaryHtml, weakest } from './progress.js';
import { dayKey } from './srs.js';
import { dailyDone, THINK } from './think.js';

const API = 'https://api.chess.com/pub/player/';
const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);
const LEVELS = [
  { id: 'l1', name: 'Beginner', hi: 799 }, { id: 'l2', name: 'Improving', hi: 1099 }, { id: 'l3', name: 'Club', hi: 1399 },
  { id: 'l4', name: 'Strong club', hi: 1699 }, { id: 'l5', name: 'Advanced', hi: 9999 },
];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function createCoach(ctx) {
  const { app, getData, persist, toast, esc, plural, go, backupCard = () => '' } = ctx;
  let games = null; // this visit's loaded games (not saved)
  let busy = false;
  let stopRequested = false;

  const coach = () => {
    const d = getData();
    if (!d.coach) d.coach = { username: '', history: [], done: {}, report: null, mistakesSet: null };
    return d.coach;
  };

  // ------------------------------------------------------------ loading games

  async function fetchJson(url) {
    const r = await fetch(url);
    if (r.status === 404) throw new Error('No chess.com player with that username.');
    if (!r.ok) throw new Error(`chess.com didn't answer (error ${r.status}). Try again in a minute.`);
    return r.json();
  }

  async function loadChessCom(username, progress) {
    const u = encodeURIComponent(username.trim().toLowerCase());
    progress('Fetching your profile and ratings…');
    const [profile, stats, archives] = await Promise.all([
      fetchJson(`${API}${u}`), fetchJson(`${API}${u}/stats`), fetchJson(`${API}${u}/games/archives`),
    ]);
    const months = (archives.archives || []).slice().reverse();
    const list = [];
    for (let i = 0; i < months.length && i < 12 && list.length < 300; i++) {
      progress(`Fetching games… ${list.length} so far`);
      const m = await fetchJson(months[i]);
      // Games from a set-up position ("play from position", lessons) don't start from move 1: skip them, as uploads do.
      for (const g of (m.games || []).reverse()) if (g.rules === 'chess' && g.pgn && !/\[(SetUp|FEN)\s/.test(g.pgn)) list.push(g);
      // Enough once there are 30 games and they reach back past 30 days.
      const oldest = list.length ? list[list.length - 1].end_time * 1000 : Date.now();
      if (list.length >= 30 && oldest <= Date.now() - 30 * 864e5) break;
    }
    const me = profile.username.toLowerCase();
    return { profile, stats, games: list.slice(0, 300).map((g) => fromChessCom(g, me)).filter(Boolean) };
  }

  function fromChessCom(g, me) {
    const color = g.white.username.toLowerCase() === me ? 'w' : g.black.username.toLowerCase() === me ? 'b' : null;
    if (!color) return null;
    const mine = color === 'w' ? g.white : g.black;
    const theirs = color === 'w' ? g.black : g.white;
    return {
      url: g.url, pgn: g.pgn, color, end: g.end_time * 1000, timeClass: g.time_class, timeControl: g.time_control,
      rated: g.rated, myRating: mine.rating, oppRating: theirs.rating, opponent: theirs.username,
      result: mine.result === 'win' ? 'W' : DRAWS.has(mine.result) ? 'D' : 'L', how: mine.result === 'win' ? theirs.result : mine.result,
      accuracy: g.accuracies ? g.accuracies[color === 'w' ? 'white' : 'black'] : null,
    };
  }

  /** Games from an uploaded PGN file: the username says which side is yours. */
  function fromPgnFile(text, username) {
    const me = username.trim().toLowerCase();
    const out = [];
    for (const chunk of text.split(/(?=\[Event\s)/)) {
      const tag = (n) => (new RegExp(`\\[${n}\\s+"([^"]*)"\\]`).exec(chunk) || [])[1] || '';
      const white = tag('White').toLowerCase();
      const black = tag('Black').toLowerCase();
      const color = white === me ? 'w' : black === me ? 'b' : null;
      if (!color || /\[(SetUp|FEN)\s/.test(chunk)) continue;
      const res = tag('Result');
      const result = res === '1/2-1/2' ? 'D' : res === '1-0' || res === '0-1' ? ((res === '1-0') === (color === 'w') ? 'W' : 'L') : null; // unfinished games are skipped
      if (!result) continue;
      const tc = tag('TimeControl');
      const base = Number(tc.split('+')[0]) || 0;
      const date = (tag('UTCDate') || tag('Date')).replace(/\./g, '-');
      const time = tag('UTCTime') || '12:00:00';
      const end = Date.parse(`${date}T${time}Z`) || Date.now();
      out.push({
        url: tag('Link') || tag('Site'), pgn: chunk, color, end, timeControl: tc, rated: true,
        timeClass: !base ? 'unknown' : base < 180 ? 'bullet' : base < 600 ? 'blitz' : base < 3600 ? 'rapid' : 'daily',
        myRating: Number(tag(color === 'w' ? 'WhiteElo' : 'BlackElo')) || null,
        oppRating: Number(tag(color === 'w' ? 'BlackElo' : 'WhiteElo')) || null,
        opponent: color === 'w' ? tag('Black') : tag('White'), result,
        how: /time/i.test(tag('Termination')) ? 'timeout' : /checkmate/i.test(tag('Termination')) ? 'checkmated' : 'resigned',
        accuracy: null,
      });
    }
    return out.sort((a, b) => b.end - a.end);
  }

  // ------------------------------------------------------------ analysis

  async function openingIndex() {
    const rows = await loadOpenings();
    const map = new Map();
    for (const o of rows) if (!map.has(o.moves)) map.set(o.moves, o.name);
    return map;
  }

  function parseGame(g) {
    if (g.moves) return;
    const c = new Chess();
    // A game from a set-up position can't be replayed from the normal start, so it counts as having no moves.
    if (/\[(SetUp|FEN)\s/.test(g.pgn || '')) { g.moves = []; return; }
    try { c.loadPgn(g.pgn); } catch { g.moves = []; return; }
    g.moves = c.history();
    g.clocks = [...g.pgn.matchAll(/\[%clk (\d+):(\d+):([\d.]+)\]/g)].map((m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
  }

  /** Recent form only: the last 30 days or the last 30 games, whichever holds more games. */
  function recentWindow(all) {
    const cutoff = Date.now() - 30 * 864e5;
    const recent = all.filter((g) => g.end >= cutoff);
    if (recent.length >= 30) return { list: recent, label: 'the last 30 days', recent: true };
    const n = Math.min(all.length, 30);
    return { list: all.slice(0, n), label: `your last ${n} games`, recent: false };
  }

  /** A short id for a game, so a game added by hand and fetched from chess.com counts once. */
  const gameId = (color, moves) => { let h = 5381; const t = `${color}:${moves.join(' ').slice(0, 400)}`; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };

  async function analyseGames(all) {
    const idx = await openingIndex();
    // chess.com records ratings after each game. Work out the ratings going into it:
    // yours from your previous game at the same time control, theirs by undoing the same change.
    const byClassTime = {};
    for (const g of all.slice().sort((a, b) => a.end - b.end)) {
      const prev = byClassTime[g.timeClass];
      if (prev && prev.myRating && g.myRating) {
        g.myBefore = prev.myRating;
        g.oppBefore = g.oppRating ? g.oppRating + (g.myRating - prev.myRating) : null;
      }
      byClassTime[g.timeClass] = g;
    }
    const win = recentWindow(all);
    const list = win.list;
    for (const g of all) {
      parseGame(g);
      let name = null;
      let key = '';
      for (let i = 0; i < Math.min(g.moves.length, 24); i++) {
        key = key ? `${key} ${g.moves[i]}` : g.moves[i];
        if (idx.has(key)) name = idx.get(key);
      }
      g.opening = name || 'Unknown opening';
      g.family = g.opening.split(':')[0];
      g.fullMoves = Math.ceil(g.moves.length / 2);
    }
    const score = (arr) => (arr.length ? (arr.filter((g) => g.result === 'W').length + 0.5 * arr.filter((g) => g.result === 'D').length) / arr.length : 0);
    const wdl = (arr) => ({ n: arr.length, w: arr.filter((g) => g.result === 'W').length, d: arr.filter((g) => g.result === 'D').length, l: arr.filter((g) => g.result === 'L').length, score: score(arr) });

    // Openings by colour and family
    const openings = { w: [], b: [] };
    for (const col of ['w', 'b']) {
      const fam = new Map();
      for (const g of list.filter((x) => x.color === col)) {
        if (!fam.has(g.family)) fam.set(g.family, []);
        fam.get(g.family).push(g);
      }
      for (const [family, arr] of fam) {
        const lines = new Map();
        for (const g of arr) lines.set(g.opening, (lines.get(g.opening) || 0) + 1);
        const firstMoves = arr[0].moves.slice(0, 2).join(' ');
        openings[col].push({ family, ...wdl(arr), main: [...lines].sort((a, b) => b[1] - a[1])[0][0], firstMoves });
      }
      openings[col].sort((a, b) => b.n - a.n);
    }

    // Habits
    const losses = list.filter((g) => g.result === 'L');
    const timeLosses = losses.filter((g) => g.how === 'timeout');
    const phase = (g) => (g.fullMoves <= 20 ? 'opening' : g.fullMoves <= 40 ? 'middlegame' : 'endgame');
    const lossPhase = { opening: 0, middlegame: 0, endgame: 0 };
    for (const g of losses) lossPhase[phase(g)]++;
    const byEnd = list.slice().sort((a, b) => a.end - b.end);
    const afterLoss = [];
    const afterWin = [];
    for (let i = 1; i < byEnd.length; i++) {
      if (byEnd[i].end - byEnd[i - 1].end > 3 * 3600 * 1000) continue; // only the same session
      if (byEnd[i - 1].result === 'L') afterLoss.push(byEnd[i]);
      if (byEnd[i - 1].result === 'W') afterWin.push(byEnd[i]);
    }
    const slot = (g) => { const h = new Date(g.end).getHours(); return h < 6 ? 'Night (12–6am)' : h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening'; };
    const classesFirst = {};
    for (const g of list) (classesFirst[g.timeClass] ||= []).push(g);
    const mainName = Object.entries(classesFirst).sort((a, b) => b[1].length - a[1].length)[0]?.[0];
    const mainGames = list.filter((g) => g.timeClass === mainName);
    const slots = {};
    for (const g of mainGames) (slots[slot(g)] ||= []).push(g);
    const label = (tc) => {
      const [base, inc] = String(tc).split('+').map(Number);
      if (!base) return String(tc);
      const m = base % 60 === 0 ? `${base / 60}` : `${(base / 60).toFixed(1)}`;
      return inc ? `${m}+${inc}` : `${m} min`;
    };
    const controls = {};
    for (const g of mainGames) (controls[label(g.timeControl)] ||= []).push(g);
    const timeTrouble = losses.filter((g) => {
      const base = Number(String(g.timeControl).split('+')[0]) || 0;
      const mine = (g.clocks || []).filter((_, i) => (i % 2 === 0) === (g.color === 'w'));
      return base && mine.length && mine[mine.length - 1] < Math.max(10, base * 0.05);
    });
    const acc = list.filter((g) => typeof g.accuracy === 'number');
    const classes = {};
    for (const g of list) (classes[g.timeClass] ||= []).push(g);
    const main = Object.entries(classes).sort((a, b) => b[1].length - a[1].length)[0];

    // Losing with time to spare (live games with a clock): a sign of moving too fast at critical moments.
    const lossClock = losses.map((g) => {
      const base = Number(String(g.timeControl).split('+')[0]) || 0;
      const mine = (g.clocks || []).filter((_, i) => (i % 2 === 0) === (g.color === 'w'));
      return base && mine.length ? mine[mine.length - 1] / base : null;
    }).filter((x) => x !== null).sort((a, b) => a - b);
    const rated = list.filter((g) => g.myBefore && g.oppBefore);
    const higher = rated.filter((g) => g.oppBefore > g.myBefore + 50);
    const similar = rated.filter((g) => Math.abs(g.oppBefore - g.myBefore) <= 50);
    return {
      window: win.label, recentWindow: win.recent, allGames: all.length,
      // Each window game's opening and result, for weighing against the games you add (see planOpenings).
      played: list.filter((g) => g.moves.length).map((g) => ({ id: gameId(g.color, g.moves), color: g.color, family: g.family, result: g.result })),
      games: list.length,
      from: Math.min(...list.map((g) => g.end)),
      to: Math.max(...list.map((g) => g.end)),
      overall: wdl(list), white: wdl(list.filter((g) => g.color === 'w')), black: wdl(list.filter((g) => g.color === 'b')),
      byClass: Object.fromEntries(Object.entries(classes).map(([k, v]) => [k, wdl(v)])),
      mainClass: main ? main[0] : null,
      trend: list.filter((g) => main && g.timeClass === main[0] && g.myRating).sort((a, b) => a.end - b.end).map((g) => g.myRating),
      openings,
      habits: {
        losses: losses.length, timeLosses: timeLosses.length, timeTrouble: timeTrouble.length, lossPhase,
        afterLoss: wdl(afterLoss), afterWin: wdl(afterWin),
        slots: Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, wdl(v)])),
        accuracy: acc.length ? acc.reduce((a, g) => a + g.accuracy, 0) / acc.length : null, accuracyGames: acc.length,
        shortLosses: losses.filter((g) => g.fullMoves <= 15).length,
        lossClockShare: lossClock.length >= 8 ? lossClock[lossClock.length >> 1] : null,
        vsHigher: wdl(higher), vsSimilar: wdl(similar),
        controls: Object.fromEntries(Object.entries(controls).map(([k, v]) => [k, wdl(v)])),
        mainScore: wdl(mainGames).score,
      },
    };
  }

  function ratingsFrom(stats) {
    const r = {};
    for (const [k, label] of [['chess_rapid', 'Rapid'], ['chess_blitz', 'Blitz'], ['chess_bullet', 'Bullet'], ['chess_daily', 'Daily']]) {
      if (stats && stats[k] && stats[k].last) r[label] = stats[k].last.rating;
    }
    if (stats && stats.tactics && stats.tactics.highest) r.Puzzles = stats.tactics.highest.rating;
    return r;
  }

  // ------------------------------------------------------------ the plan

  function puzzleLevel(report) {
    const rating = report.ratings.Rapid || report.ratings.Blitz || report.ratings.Bullet || report.ratings.Daily || 1000;
    return LEVELS.find((l) => rating <= l.hi) || LEVELS[4];
  }

  /** A time control (8+ games) that scores clearly better than your average at your main one. */
  /** Time controls are written 10+5 (saved setups and scans from before may say 10|5). */
  const tcText = (t) => String(t).replace(/^\s*(\d+(?:\.\d+)?)\s*\|\s*(\d+)\s*$/, '$1+$2');

  function bestControl(a) {
    const h = a.habits;
    if (!h.controls) return null;
    const best = Object.entries(h.controls).filter(([, v]) => v.n >= 8).sort((x, y) => y[1].score - x[1].score)[0];
    return best && best[1].score >= h.mainScore + 0.1 ? { name: tcText(best[0]), ...best[1] } : null;
  }

  /**
   * The plan's openings: one as White and one as Black, then an optional weakest opening.
   * Each opening's score is the chess.com window's games and your last 10 added games, each
   * counting for half (either alone if the other has none). A game both added and fetched
   * counts once, with the added games. An opening needs 3 games; the one furthest below 50%
   * (by points over all its games) is the focus. With none below 50%, the focus is the one
   * you play most ("keep it sharp"). The optional one is the lowest score not already used.
   */
  function planOpenings(report, picks = []) {
    const added = recentPlayed().filter((g) => g.family && g.family !== 'Unknown opening');
    const addedIds = new Set(added.map((g) => g.gid).filter(Boolean));
    const rows = new Map();
    const row = (color, family) => {
      const k = `${color}:${family}`;
      if (!rows.has(k)) rows.set(k, { color, family, c: [0, 0], a: [0, 0] });
      return rows.get(k);
    };
    const pts = (r) => (r === 'W' ? 1 : r === 'D' ? 0.5 : 0);
    const fetched = report && report.analysis ? report.analysis.played : null;
    if (fetched) {
      for (const g of fetched) if (g.family !== 'Unknown opening' && !addedIds.has(g.id)) { const r = row(g.color, g.family); r.c[0]++; r.c[1] += pts(g.result); }
    } else if (report && report.analysis) {
      // A report saved before games were listed: its opening totals.
      for (const col of ['w', 'b']) for (const o of report.analysis.openings[col] || []) if (o.family !== 'Unknown opening') { const r = row(col, o.family); r.c[0] += o.n; r.c[1] += o.n * o.score; }
    }
    for (const g of added) { const r = row(g.color, g.family); r.a[0]++; r.a[1] += pts(g.result); }
    const all = [...rows.values()].map((r) => {
      const sc = r.c[0] ? r.c[1] / r.c[0] : null;
      const sa = r.a[0] ? r.a[1] / r.a[0] : null;
      const score = sc != null && sa != null ? (sc + sa) / 2 : sc != null ? sc : sa;
      const n = r.c[0] + r.a[0];
      return { color: r.color, family: r.family, n, score, addedN: r.a[0], below: (0.5 - score) * n };
    });
    const out = [];
    for (const col of ['w', 'b']) {
      const pick = picks.find((o) => o.color === col && o.family);
      if (pick) { out.push({ ...(all.find((o) => o.color === col && o.family === pick.family) || {}), ...pick, why: 'picked' }); continue; }
      const mine = all.filter((o) => o.color === col);
      const ok = mine.filter((o) => o.n >= 3);
      const weak = ok.filter((o) => o.score < 0.5).sort((x, y) => y.below - x.below || x.score - y.score)[0];
      const main = (ok.length ? ok : mine).slice().sort((x, y) => y.n - x.n || x.score - y.score)[0];
      if (weak) out.push({ ...weak, why: 'weak' });
      else if (main) out.push({ ...main, why: 'main' });
    }
    const used = (o) => out.some((x) => x.color === o.color && x.family === o.family);
    const opt = all.filter((o) => o.n >= 3 && !used(o)).sort((x, y) => x.score - y.score || y.n - x.n)[0];
    if (opt) out.push({ ...opt, why: 'optional' });
    // Weak ones first: Monday's task goes to the opening that needs it most.
    return out.sort((x, y) => (x.why === 'optional') - (y.why === 'optional') || (y.why === 'weak') - (x.why === 'weak'));
  }

  /** Weaknesses you can pick in a manual plan (ids match the puzzle themes). */
  const THEMES = {
    line: { name: 'Pins, skewers and discovered attacks', short: 'pin and skewer', drill: 'lines', focus: 'Before every move, check for checks, captures and pieces lined up on a file, rank or diagonal: that is where pins and discoveries hide' },
    fork: { name: 'Forks and double attacks', short: 'fork', drill: 'forks', focus: 'Before every move, look for any square where one piece could attack two of yours (or two of theirs)' },
    hanging: { name: 'Unprotected pieces', short: 'loose-piece', focus: 'Before every move, ask "what does this leave undefended?" and check every capture your opponent will have' },
    king: { name: 'King safety', short: 'king-attack', focus: 'Before you attack, count the defenders around both kings' },
    trapped: { name: 'Trapped pieces', short: 'trapped-piece', focus: 'Before a piece goes deep into enemy ground, check it has a way back' },
    overload: { name: 'Overworked defenders', short: 'overloaded-defender', focus: 'Look for enemy pieces doing two jobs, and make sure yours are not' },
    guard: { name: 'Removing the guard', short: 'remove-the-guard', focus: 'When a target is defended once, ask what removes or chases away its defender' },
  };
  const HABITS = {
    rushing: { name: 'I move too fast in sharp positions', focus: 'In sharp positions, take 30 seconds to check every check, capture and threat for both sides' },
    clock: { name: 'I run short of time', focus: 'In every game, keep at least a third of your clock by move 20' },
    tilt: { name: 'I keep playing after losses and lose more', focus: 'After a loss, take a 10-minute break before the next game' },
    convert: { name: 'I let winning positions slip', focus: "When you're winning, trade pieces, keep everything protected and stop looking for brilliancies" },
    quick: { name: 'I lose quickly in the opening', focus: 'In the first 15 moves, check that nothing of yours is undefended before each move' },
  };

  /**
   * Which thinking games suit the week, from the kinds of mistakes in your games (a chess.com scan)
   * or the weaknesses and habits picked in a manual plan. Returns the two best fits, and whether
   * a weekly Blindfold boards session is worth it (lots of mistakes).
   */
  function thinkingFor(kinds, picked, total) {
    const n = (re) => Object.entries(kinds).filter(([k]) => re.test(k)).reduce((a, [, v]) => a + v, 0);
    const has = (...ids) => ids.filter((x) => picked.includes(x)).length * 5;
    const score = {
      // Blunder check: the check before every move, for players who move too fast or leave pieces loose.
      scan: n(/left a piece undefended/) + has('rushing', 'hanging') + (picked.includes('rushing') ? 1 : 0),
      threat: n(/left a piece undefended|opponent's check/) + has('hanging', 'quick'),
      defend: n(/allowed/) + has('king'),
      judge: n(/moved a piece where/) + has('rushing', 'trapped'),
      plan: n(/stronger plan/) + has('overload', 'guard'),
      winning: has('convert'),
    };
    const games = Object.entries(score).sort((a, b) => b[1] - a[1]).filter(([, v]) => v > 0).map(([k]) => k);
    for (const k of ['threat', 'judge']) if (!games.includes(k)) games.push(k);
    return { thinking: games.slice(0, 2), blindfold: total >= 30 || picked.includes('hanging') && picked.includes('rushing') };
  }

  // ------------------------------------------------------------ games you add

  // c.played: the games you add after playing them (newest first, up to 30). Each is
  // { id, at, color, result, family, tc, kinds, total, thrown } or, for a FEN, { id, at, fen: true }.
  const played = () => (coach().played || []).filter((g) => !g.fen);
  const recentPlayed = () => played().slice(0, 10);

  /** Mistake kinds from your scan plus your last 10 added games, which count three times as much. */
  function withRecentKinds(kinds = {}) {
    const out = { ...kinds };
    for (const g of recentPlayed()) for (const [k, n] of Object.entries(g.kinds || {})) out[k] = (out[k] || 0) + 3 * n;
    return out;
  }

  /** An opening you've lost twice or more in your last 10 added games goes to the front. */


  /** What a week is built from, taken from a chess.com report. */
  function reportInputs(report) {
    const c = coach();
    const h = report.analysis.habits;
    const habit = [];
    if (h.losses && h.timeLosses / h.losses >= 0.2) habit.push(HABITS.clock.focus);
    if (h.afterLoss.n >= 5 && h.afterLoss.score < h.afterWin.score - 0.1) habit.push(HABITS.tilt.focus);
    if (h.losses && h.lossPhase.opening / h.losses >= 0.35) habit.push(HABITS.quick.focus);
    const ms0 = c.mistakeStats;
    const ms = ms0 || recentPlayed().length ? { ...(ms0 || { total: 0, winning: 0, thrown: 0 }), kinds: withRecentKinds(ms0 ? ms0.kinds : {}) } : null;
    if (ms) ms.total = Object.values(ms.kinds).reduce((a, b) => a + b, 0);
    // Line tactics (pins, skewers, discoveries) and forks are the most often missed patterns at club level.
    let lineFocus = THEMES.line.focus;
    if (ms && ms.total) {
      const top = Object.entries(ms.kinds).sort((x, y) => y[1] - x[1])[0][0];
      if (/fork/.test(top)) lineFocus = THEMES.fork.focus;
      else if (/piece/.test(top)) lineFocus = 'Before every move, ask "what does this leave undefended?" and check every capture, check and pin your opponent will have';
      else if (/winning material/.test(top)) lineFocus = "Before every move, look for your opponent's loose pieces and pieces lined up for a pin or fork";
    }
    habit.unshift(lineFocus);
    const tc = bestControl(report.analysis);
    return {
      lvl: puzzleLevel(report), openings: planOpenings(report), themes: ['line', 'fork', 'hanging'],
      focus: habit[0], convert: Boolean(ms0 && ms0.winning >= 4 && ms0.thrown / ms0.winning >= 0.2) || recentThrown() >= 2,
      playName: tc ? tc.name : report.analysis.mainClass || 'rapid', mistakes: c.mistakesSet, manual: false, middlegame: middlegameNeed(),
      ...thinkingFor(ms ? ms.kinds : {}, [], ms ? ms.total : 0),
    };
  }

  /** Mistakes from your games that happened in the middlegame (moves 13 to 30), newest first. */
  function middlegameMistakes() {
    return getData().myPuzzles
      .filter((p) => /^mistakes-/.test(p.setId || '') && p.fen)
      .filter((p) => { const n = Number(p.fen.split(' ')[5]); return n >= 13 && n <= 30; })
      .sort((a, b) => (b.created || 0) - (a.created || 0));
  }

  /**
   * Does the Coach add the Middlegame look? Yes when at least 40% of the mistakes found
   * in your games (5 or more) come in the middlegame.
   */
  function middlegameNeed() {
    const ph = (coach().mistakeStats || {}).phases;
    if (ph) {
      const total = (ph.opening || 0) + (ph.middlegame || 0) + (ph.endgame || 0);
      if (total >= 5) return (ph.middlegame || 0) / total >= 0.4;
    }
    const mine = getData().myPuzzles.filter((p) => /^mistakes-/.test(p.setId || '') && p.fen);
    return mine.length >= 5 && middlegameMistakes().length / mine.length >= 0.4;
  }

  /** Added games where you were winning (+3) and didn't win. */
  const recentThrown = () => recentPlayed().filter((g) => g.thrown).length;

  /** What a week is built from, taken from the manual setup form. */
  function manualInputs(m) {
    const themes = m.themes.length ? m.themes : ['line', 'fork'];
    const focus = m.habits.length ? HABITS[m.habits[0]].focus : THEMES[themes[0]].focus;
    return {
      lvl: LEVELS.find((l) => l.id === m.level) || LEVELS[1], openings: planOpenings(coach().report, m.openings), themes,
      focus, convert: m.habits.includes('convert') || recentThrown() >= 2, playName: tcText(m.playName || 'rapid'), mistakes: coach().mistakesSet, manual: true, middlegame: middlegameNeed(),
      ...thinkingFor(withRecentKinds({}), [...themes, ...m.habits], 0),
    };
  }

  function buildPlan(inp) {
    const { lvl, openings: weak, themes } = inp;
    const plOps = weak.filter((o) => o.why !== 'optional'); // the optional weakest opening gets no day of its own
    const lvlNum = LEVELS.indexOf(lvl) + 1;
    const repFor = (o) => getData().repertoires.find((r) => r.presetId === `coach:${o.color}:${o.family}`);
    const side = (o) => (o.color === 'w' ? 'White' : 'Black');
    const shortName = (o) => o.family.replace(/ (Defense|Opening|Game)$/, '');
    const opTask = (o, spar = false) => {
      if (!o) return { text: 'Review your openings', sub: "whatever is due today", href: '#train-all', track: { key: 'train:any', n: 5 }, mins: 5 };
      const rep = repFor(o);
      // Repertoires are built automatically (see Your opening, under Today); until then the task points there.
      const href = rep ? (spar ? `#drill-spar-${rep.id}` : `#train-${rep.id}`) : '#coach-plan';
      return spar
        ? { text: `Play your ${shortName(o)} against Stockfish`, sub: `as ${side(o)}, one game`, href, track: rep ? { key: 'drill:spar', n: 1 } : null, mins: 10 }
        : { text: `Learn 3 ${shortName(o)} lines`, sub: `as ${side(o)}`, href, track: rep ? { key: `train:${rep.id}`, n: 10 } : null, mins: 8 };
    };
    const puz = (n) => ({ text: `Solve ${n} puzzles`, sub: `Level ${lvlNum} · ${lvl.name}`, href: `#puzzles-${lvl.id}`, track: { key: `puzzles:${lvl.id}`, n }, mins: n });
    const mist = (n) => (inp.mistakes ? { text: `Solve ${n} puzzles from your games`, sub: 'your own mistakes', href: `#puzzles-set-${inp.mistakes}`, track: { key: `puzzles:set-${inp.mistakes}`, n }, mins: n }
      : inp.manual ? puz(n * 2) : { text: 'Scan your games for mistakes', sub: 'turns them into puzzles (in Your games)', href: '#coach-mistakes', mins: 2 });
    // Ticks off once the game is added (PGN or FEN) and Stockfish has checked it.
    const play = () => ({ text: `Play a ${inp.playName} game, then add it`, sub: 'paste the PGN or FEN: Stockfish checks it and your plan adjusts', href: '#coach-lastgame', track: { key: 'coach:game', n: 1 }, mins: 30 });
    const works = { text: 'What works for you: 5 choices', sub: 'practise the decisions you already make well', href: '#drill-strengths', track: { key: 'think:works', n: 5 }, mins: 6 };
    // Middlegame look: only when the middlegame is where your mistakes come (see middlegameNeed).
    const mg = middlegameMistakes()[0];
    const look = { text: 'Middlegame look: study 3 positions', sub: mg ? 'piece strength and Stockfish\'s top 3, starting with one of your own mistakes' : 'paste a middlegame position from one of your games', href: mg ? lookHref(mg.fen) : '#drills', track: { key: 'look:study', n: 3 }, mins: 10 };
    const THINK_TASKS = {
      threat: { text: "What's the threat? 10 positions", sub: 'spot what your opponent wants before you move', n: 10, mins: 6 },
      judge: { text: 'Good move or bad move? One round', sub: 'check a move before you play it', n: 10, mins: 5 },
      plan: { text: 'Plan finder: 5 positions', sub: 'choose the plan in quiet positions', n: 5, mins: 6 },
      winning: { text: "Who's winning? 10 pairs", sub: 'judge a position at a glance', n: 10, mins: 5 },
      scan: { text: 'Blunder check: 10 positions', sub: 'see every capture and check before you move', n: 10, mins: 5 },
      defend: { text: 'Find the defence: 5 positions', sub: 'only one move holds', n: 5, mins: 6 },
      blind: { text: 'Blindfold boards: 5 positions', sub: 'see the board without the pieces', n: 5, mins: 6 },
    };
    const think = (id) => ({ ...THINK_TASKS[id], href: `#drill-${id}`, track: { key: `think:${id}`, n: THINK_TASKS[id].n } });
    const [g1, g2 = 'judge'] = inp.thinking || ['threat', 'judge'];
    // Your own uploaded puzzles on the theme come first, when 5 or more are unsolved; otherwise the site's.
    const theme = (id, n) => (unsolvedOwn(getData(), id) >= 5
      ? { text: `Solve 5 of your own ${THEMES[id].short} puzzles`, sub: `from the puzzles you uploaded · ${THEMES[id].name}`, href: `#puzzles-own-${id}-${lvl.id}`, track: { key: `puzzles:own-${id}-${lvl.id}`, n: 5 }, mins: 5 }
      : { text: `Solve ${n} ${THEMES[id].short} puzzles`, sub: `Level ${lvlNum} · ${THEMES[id].name}`, href: `#puzzles-theme-${id}-${lvl.id}`, track: { key: `puzzles:theme-${id}-${lvl.id}`, n }, mins: n });
    const drillFor = (id) => (THEMES[id].drill === 'lines' ? { text: 'Line spotter: one round', sub: 'spot the pins, against the clock', href: '#drill-lines', track: { key: 'drill:lines', n: 1 }, mins: 4 }
      : THEMES[id].drill === 'forks' ? { text: 'Fork finder: one round', sub: 'spot the forks, against the clock', href: '#drill-forks', track: { key: 'drill:forks', n: 1 }, mins: 4 } : theme(id, 10));
    const [t1, t2 = t1, t3 = t2] = themes;
    const days = [
      [opTask(plOps[0]), theme(t1, 10)],
      [mist(5), drillFor(t1), ...(inp.middlegame ? [look] : [])],
      [opTask(plOps[1] || plOps[0], true), think(g1)],
      [theme(t2, 10), play(), works],
      // Friday: Find the defence in place of plain puzzles (no own-game mistakes yet), unless it's already in the week.
      [!inp.mistakes && ![g1, g2].includes('defend') ? think('defend') : mist(5), opTask(plOps[1] || plOps[0]), inp.blindfold ? think('blind') : drillFor(t2 === t1 ? t3 : t2), ...(inp.middlegame ? [look] : [])],
      [play(), inp.convert ? { text: 'Convert 2 winning positions', sub: 'Win it from here, against Stockfish', href: '#drill-convert', track: { key: 'drill:convert', n: 2 }, mins: 10 } : think(g2)],
      [opTask(null), { text: 'Rest day', sub: 'optional: one game of Guess the move', href: '#drill-guess', rest: true }],
    ];
    days.focus = inp.focus || null;
    days.openings = weak.slice(0, 3); // White and Black, then the optional weakest
    return days;
  }

  const repForOpening = (o) => getData().repertoires.find((r) => r.presetId === `coach:${o.color}:${o.family}`);
  let autoBuilding = false;

  /**
   * Build the plan's opening repertoires without being asked (once each: one you delete isn't rebuilt).
   * Re-renders when done.
   */
  async function ensureRepertoires(openings) {
    const c = coach();
    const tried = (c.autoBuilt ||= []);
    const todo = openings.filter((o) => !repForOpening(o) && !tried.includes(`${o.color}:${o.family}`));
    if (!todo.length || autoBuilding) return;
    autoBuilding = true;
    for (const o of todo) {
      tried.push(`${o.color}:${o.family}`);
      try { await buildRepertoire(o.color, o.family); } catch { /* shown as not available */ }
    }
    persist();
    autoBuilding = false;
    if (location.hash.replace('#', '').startsWith('coach')) render();
  }

  /**
   * Today first: one card with today's tasks and a single Start button. Then your opening(s),
   * then the whole week folded away. Tasks on this site tick themselves when finished that day;
   * a chess.com game has a Mark done button.
   */
  /** Who's done what today, shared by the plan and the goal ring in the top bar. Adds due reviews to today. */
  function dayState(plan, manual) {
    const c = coach();
    const today = (new Date().getDay() + 6) % 7;
    const wk = weekStart() + (manual ? ':m' : '');
    const ticked = (c.done[wk] ||= {});
    const monday = new Date();
    monday.setHours(12, 0, 0, 0);
    monday.setDate(monday.getDate() - today);
    const dateOf = (i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return dayKey(d.getTime()); };
    const count = (i, t) => (t.track ? activityOn(getData(), dateOf(i))[t.track.key] || 0 : 0);
    const isDone = (i, j) => { const t = plan[i][j]; return Boolean(t.rest || ticked[`${i}-${j}`] || (t.track && count(i, t) >= t.track.n)); };
    // Missed puzzles due again today join today's list (at the end, so ticks on other tasks keep their place).
    const reviewDone = activityOn(getData(), dateOf(today))['puzzles:review'] || 0;
    const reviewN = Math.min(10, dueIds(getData()).length + reviewDone);
    if (reviewN && !plan[today].some((t) => t.href === '#puzzles-review')) {
      plan[today] = [...plan[today], { text: `Review ${plural(reviewN, 'missed puzzle')}`, sub: 'puzzles you got wrong, back for another go', href: '#puzzles-review', track: { key: 'puzzles:review', n: reviewN }, mins: reviewN }];
    }
    return { c, today, wk, dateOf, count, isDone };
  }

  /** Today's tasks that aren't rest, each { key, text, href, done }, or null with no plan yet. */
  function todayTasks() {
    const c = coach();
    let plan;
    let manual = false;
    if (c.mode === 'manual' && c.manual) { plan = buildPlan(manualInputs(c.manual)); manual = true; } else if (c.report) plan = buildPlan(reportInputs(c.report));
    else return null;
    const st = dayState(plan, manual);
    return plan[st.today].map((t, j) => ({ key: `${st.dateOf(st.today)}:${t.track ? t.track.key : j}`, text: t.text, href: t.href || '#coach', done: st.isDone(st.today, j), rest: t.rest }))
      .filter((x) => !x.rest);
  }

  /** Today's plan: { done, total } of the tasks that aren't rest, or null with no plan yet. */
  function todayProgress() {
    const c = coach();
    let plan;
    let manual = false;
    if (c.mode === 'manual' && c.manual) { plan = buildPlan(manualInputs(c.manual)); manual = true; } else if (c.report) plan = buildPlan(reportInputs(c.report));
    else return null;
    const st = dayState(plan, manual);
    const tasks = plan[st.today].map((t, j) => ({ t, d: st.isDone(st.today, j) })).filter((x) => !x.t.rest);
    return { done: tasks.filter((x) => x.d).length, total: tasks.length };
  }

  function planHtml(plan, manual) {
    const { c, today, wk, dateOf, count, isDone } = dayState(plan, manual);
    let streak = 0;
    for (let i = today; i >= 0; i--) { if (plan[i].every((_, t) => isDone(i, t))) streak++; else if (i !== today) break; }
    const ops = plan.openings || [];
    const pending = ops.some((o) => !repForOpening(o) && !(c.autoBuilt || []).includes(`${o.color}:${o.family}`));
    if (pending) setTimeout(() => ensureRepertoires(ops), 0);
    const ext = (href) => (String(href).startsWith('http') ? 'target="_blank" rel="noopener"' : '');

    const row = (i, j, compact = false) => {
      const t = plan[i][j];
      const d = isDone(i, j);
      const n = count(i, t);
      const frac = t.track ? Math.min(1, n / t.track.n) : 0;
      const ring = d && !t.rest ? '<span class="ring done" aria-hidden="true">✓</span>'
        : t.rest ? '<span class="ring rest" aria-hidden="true"></span>'
        : `<span class="ring" style="--p:${(frac * 100).toFixed(0)}%" aria-hidden="true"></span>`;
      const state = t.rest ? '' : d ? 'Done. ' : t.track && n ? `${n} of ${t.track.n} done. ` : '';
      const countText = !d && t.track && n ? `<span class="task-count">${n}/${t.track.n}</span>` : '';
      const mark = !d && !t.track && !t.rest ? `<button class="btn small" type="button" data-coach="mark-done" data-wk="${esc(wk)}" data-key="${i}-${j}">Mark done</button>` : '';
      return `<li class="task ${d && !t.rest ? 'done' : ''} ${t.rest ? 'rest' : ''}">
        <a class="task-link" href="${esc(t.href || '#coach')}" ${ext(t.href)}><span class="visually-hidden">${state}</span>${ring}
          <span class="task-body"><span class="task-text">${esc(t.text)}</span>${!compact && t.sub ? `<span class="task-sub">${esc(t.sub)}</span>` : ''}</span>${countText}</a>${mark}</li>`;
    };

    const tasks = plan[today];
    const goals = Object.fromEntries(tasks.filter((t) => t.track && t.track.key.startsWith('puzzles:')).map((t) => [t.track.key, t.track.n]));
    const goalDay = dateOf(today);
    if (!c.todayGoals || c.todayGoals.date !== goalDay || JSON.stringify(c.todayGoals.goals) !== JSON.stringify(goals)) { c.todayGoals = { date: goalDay, goals }; persist(); }
    const next = tasks.findIndex((t, j) => !t.rest && !isDone(today, j));
    const started = tasks.some((t, j) => !t.rest && isDone(today, j));
    const real = tasks.filter((t) => !t.rest);
    const mins = real.reduce((m, t) => m + (t.mins || 0), 0);
    const startBtn = next < 0
      ? `<p class="today-done">${real.length ? 'Done for today ✓ See you tomorrow.' : 'Rest day. See you tomorrow.'}</p>`
      : `<a class="btn primary start-btn" href="${esc(tasks[next].href || '#coach')}" ${ext(tasks[next].href)}>${started ? `Next: ${esc(tasks[next].text)} →` : "Start today's training →"}</a>`;

    // One card per plan opening: what it is, why it's in the plan, how much is learned, and buttons.
    const owner = (fam) => (/Defen[cs]e/.test(fam) ? 'b' : 'w');
    const dayList = (names) => (names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
    const opLine = ops.length ? `<div class="op-cards">${ops.map((o, k) => {
      const r = repForOpening(o);
      const short = o.family.replace(/ (Defense|Defence|Opening|Game)$/, '');
      const title = owner(o.family) === o.color ? `The ${esc(short)}` : `Against the ${esc(short)}`;
      const side = o.color === 'w' ? 'White' : 'Black';
      const days = r ? DAY_NAMES.filter((_, i) => plan[i].some((t) => String(t.href || '').endsWith(r.id))) : [];
      const mainWord = owner(o.family) === 'b' && o.color === 'b' ? 'defence' : 'opening';
      const stat = o.score != null && o.n
        ? (o.addedN && o.addedN === o.n ? `${Math.round(o.score * 100)}% from the ${plural(o.n, 'game')} you added`
          : `${Math.round(o.score * 100)}% from ${plural(o.n, 'recent game')}${o.addedN ? `, with the ${plural(o.addedN, 'game')} you added counting for half` : ''}`)
        : '';
      const why = [
        o.why === 'weak' ? `Your weakest as ${side}: ${stat}.`
          : o.why === 'main' ? `Your main ${mainWord} as ${side}${stat ? `: ${stat}` : ''}. Nothing is losing lately, so keep it sharp.`
          : o.why === 'optional' ? `Optional, when you have time: ${stat}. It has no day of its own.`
          : o.why === 'picked' || !stat ? 'You picked it in your setup.' : `${stat}.`,
        days.length ? `It's in ${dayList(days.map((d) => `${d}'s`))} plan.` : '',
      ].filter(Boolean).join(' ');
      let body;
      if (r) {
        const st = R.stats(r);
        const learned = st.positions - st.fresh;
        const pc = st.positions ? Math.round((learned / st.positions) * 100) : 0;
        body = `
          <div class="op-prog"><div class="op-bar" role="img" aria-label="${pc}% learned"><span style="width:${pc}%"></span></div>
            <span>${learned} of ${plural(st.positions, 'move')} learned${st.due ? ` · ${st.due} due today` : ''}</span></div>
          <div class="op-btns"><a class="btn primary" href="#train-${r.id}">Learn the moves</a><a class="btn" href="#drill-spar-${r.id}">Play it against Stockfish</a><a class="btn ghost" href="#lines-${r.id}">See all lines</a></div>`;
      } else if (pending) body = '<p class="hint">Setting up the moves…</p>';
      else body = `<div class="op-btns"><button class="btn" type="button" data-coach="build-rep" data-color="${o.color}" data-family="${esc(o.family)}">Set it up again</button></div>`;
      return `<section class="op-card${o.why === 'optional' ? ' op-optional' : ''}" aria-label="${o.why === 'optional' ? 'Optional opening' : 'Your opening'}: ${esc(o.family)}">
          <p class="label">${o.why === 'optional' ? (o.score < 0.5 ? 'Optional: your weakest opening' : 'Optional: your next opening') : `Your ${side} opening this week`}</p>
          <h2 class="op-title">${title} <span class="hint">· you play ${side}</span></h2>
          ${why ? `<p class="op-why">${esc(why)}</p>` : ''}${body}
        </section>`;
    }).join('')}</div>` : '';

    return `
      <section class="today-card" id="coach-plan" aria-labelledby="today-title">
        <div class="today-top">
          <h2 class="section-title" id="today-title">Today's plan <span class="hint">· ${DAY_NAMES[today]}</span></h2>
          ${streak > 1 ? `<span class="streak">🔥 ${plural(streak, 'day')} in a row</span>` : ''}
        </div>
        ${plan.focus ? `<p class="today-focus"><strong>Focus in every game:</strong> ${esc(plan.focus)}.</p>` : ''}
        <ul class="tasks">${tasks.map((_, j) => row(today, j)).join('')}</ul>
        ${startBtn}
        ${real.length ? `<p class="hint today-meta">${plural(real.length, 'task')} · about ${mins} minutes · boxes fill in by themselves as you finish</p>` : ''}
      </section>
      ${opLine}
      <details class="week">
        <summary>See the whole week</summary>
        <ol class="week-grid">${[...Array(7).keys()].map((i) => `
          <li class="week-day ${i === today ? 'today' : ''} ${i < today ? 'past' : ''}">
            <p class="plan-name">${DAY_NAMES[i]}${i === today ? ' · today' : ''}${plan[i].every((_, j) => isDone(i, j)) && plan[i].some((t) => !t.rest) ? ' ✓' : ''}</p>
            <ul class="tasks">${plan[i].map((_, j) => row(i, j, true)).join('')}</ul>
          </li>`).join('')}</ol>
        <p class="hint">Missed a day? Just carry on from today. A new week starts on Monday.</p>
      </details>`;
  }

  // ------------------------------------------------------------ extra for you today, and about this plan

  const WHY = {
    scan: 'You move fast or leave pieces loose: see every capture and check first',
    threat: "Leaving pieces loose: spot what your opponent wants",
    defend: 'Your games show attacks you let through',
    judge: 'Slow down: tell a good move from a blunder',
    plan: 'Find a stronger plan when nothing is happening',
    winning: 'Practise judging who is better',
    blind: 'See the board in your head',
  };

  /** Optional extras picked from your plan's inputs: never untailored drills (those live on the Drills tab). */
  function extrasHtml(plan, inp) {
    const { today } = dayState(plan, inp.manual);
    const tasks = plan[today];
    const inToday = (href) => tasks.some((t) => String(t.href || '') === href);
    const items = [];
    const games = [...new Set([...(inp.thinking || []), 'scan', 'threat'])].filter((k) => THINK[k] && WHY[k] && !inToday(`#drill-${k}`));
    for (const k of games.slice(0, 2)) items.push({ href: `#drill-${k}`, text: THINK[k].name, why: WHY[k] });
    const w = weakest(getData());
    if (w && THEMES[w] && !tasks.some((t) => String(t.href || '').includes(w))) items.push({ href: `#puzzles-theme-${w}`, text: `Puzzles: ${THEMES[w].name}`, why: 'Your weakest spot so far' });
    const plays = tasks.some((t) => t.track && t.track.key === 'coach:game');
    items.push(plays ? { href: '#warmup', text: 'Warm up before your game', why: '3 minutes: easy puzzles and your main line' } : { href: '#quick', text: 'Only got 5 minutes?', why: 'Due openings, your weakest puzzles and a thinking game' });
    if (inp.middlegame && !tasks.some((t) => t.track && t.track.key === 'look:study')) {
      const mg = middlegameMistakes()[0];
      items.push({ href: mg ? lookHref(mg.fen) : '#drills', text: 'Middlegame look', why: 'Most of your mistakes come in the middlegame: see why the best moves work' });
    }
    const opt = (plan.openings || []).find((o) => o.why === 'optional');
    if (opt) {
      const r = repForOpening(opt);
      items.push({ href: r ? `#train-${r.id}` : '#coach-plan', text: `${opt.score < 0.5 ? 'Weakest opening' : 'Another opening'}: ${opt.family} as ${opt.color === 'w' ? 'White' : 'Black'}`, why: `${Math.round(opt.score * 100)}% from ${plural(opt.n, 'recent game')}. Learn a few lines when you have time` });
    }
    if (!inToday('#drill-strengths')) items.push({ href: '#drill-strengths', text: 'What works for you', why: 'Practise the choices you already make well' });
    items.push({ href: '#daily', text: `Daily challenge${dailyDone(getData()) ? ' ✓' : ''}`, why: 'One puzzle, the same for everyone. Share it with your mates' });
    return `
      <section class="card extras" aria-labelledby="extras-title">
        <h2 class="section-title" id="extras-title">Extra for you today <span class="hint">· optional</span></h2>
        <p class="hint">Picked from your stats. Do any of these once today's plan is done, or skip them.</p>
        <ul class="extras-list">${items.map((x) => `<li><a class="extra" href="${esc(x.href)}"><strong>${esc(x.text)}</strong><span>${esc(x.why)}</span></a></li>`).join('')}</ul>
      </section>`;
  }

  function aboutHtml(inp, manual, extra = '') {
    const c = coach();
    const ops = (inp.openings || []).map((o) => `${o.family} (${o.color === 'w' ? 'White' : 'Black'})`);
    const games = (inp.thinking || []).filter((k) => THINK[k]).map((k) => THINK[k].name);
    return `
      <details class="about-plan">
        <summary>About this plan</summary>
        <p>${manual ? 'Built from the stats you entered.' : `Built from your chess.com games.`} It changes each week as your stats change.</p>
        <ul class="about-list">
          <li><strong>Working on:</strong> ${esc(inp.themes.map((t) => THEMES[t].name).join(', '))}</li>
          ${ops.length ? `<li><strong>Openings:</strong> ${esc(ops.join(', '))}</li>` : ''}
          ${games.length ? `<li><strong>Thinking games:</strong> ${esc(games.join(', '))}</li>` : ''}
          ${inp.focus ? `<li><strong>Focus in every game:</strong> ${esc(inp.focus)}</li>` : ''}
          ${played().length ? `<li><strong>Games you've added:</strong> ${plural(played().length, 'game')}. Your last ${Math.min(10, played().length)} count most when picking thinking games and openings.</li>` : ''}
        </ul>
        <p class="hint">Today's plan is the part to do each day. Extra for you today is optional. Everything else is on the <a href="#drills">Drills</a> tab.</p>
        ${manual && c.manual && c.manual.note ? `<p class="hint">${esc(c.manual.note)}</p>` : ''}
        ${extra}
      </details>`;
  }

  // ------------------------------------------------------------ building repertoires for weak openings

  async function buildRepertoire(color, family, firstMoves) {
    const rows = await loadOpenings();
    const base = rows.filter((o) => o.name.split(':')[0] === family).sort((a, b) => a.plies - b.plies)[0];
    if (!base) throw new Error(`No Lichess lines found for ${family}.`);
    const preset = { id: `coach-${color}-${family}`, name: `${family} (${color === 'w' ? 'White' : 'Black'})`, color, family: new RegExp(`^${family.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(:|$)`), starts: base.moves };
    const built = buildPreset(preset, rows);
    const rep = R.createRepertoire({ name: preset.name, color });
    rep.presetId = `coach:${color}:${family}`;
    rep.trimmed = true;
    rep.rankedV = 2;
    mergeInto(rep, built.rep);
    getData().repertoires.push(rep);
    persist();
    return rep;
  }

  // ------------------------------------------------------------ puzzles from your own mistakes

  const val = (r) => (r.mate !== null && r.mate !== undefined ? (r.mate > 0 ? 1500 : -1500) : Math.max(-1500, Math.min(1500, r.cp || 0)));

  /** What kind of mistake: the opponent's best reply and your missed best move tell most of the story. */
  function classifyMistake(fenBefore, fenAfter, played, evBefore, evAfter) {
    const mv = (fen, u) => { try { return new Chess(fen).move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { return null; } };
    const reply = evAfter && evAfter.pv && evAfter.pv[0] ? mv(fenAfter, evAfter.pv[0]) : null;
    const best = evBefore && evBefore.pv && evBefore.pv[0] ? mv(fenBefore, evBefore.pv[0]) : null;
    if (evAfter && evAfter.mate > 0) return 'allowed a mating attack';
    if (evBefore && evBefore.mate > 0) return 'missed a mate';
    const forks = (fen, move) => {
      // Does the piece that just moved attack two or more valuable enemy pieces (or the king and one more)?
      if (!move) return false;
      const b = new Chess(fen);
      try { b.move(move); } catch { return false; }
      const enemy = move.color === 'w' ? 'b' : 'w';
      let hits = 0;
      for (const row of b.board()) for (const x of row) {
        if (!x || x.color !== enemy || x.type === 'p') continue;
        if (b.attackers(x.square, move.color).includes(move.to)) hits++;
      }
      return hits >= 2;
    };
    if (reply && !reply.captured && forks(fenAfter, reply)) return 'allowed a fork';
    if (best && forks(fenBefore, best)) return 'missed a fork';
    if (reply && reply.captured && reply.to === played.slice(2, 4)) return 'moved a piece where it could be taken';
    if (reply && reply.captured) return 'left a piece undefended';
    if (best && best.captured && 'nbrq'.includes(best.captured)) return 'missed winning material';
    if (reply && reply.san.includes('+')) return "missed the opponent's check or attack";
    return 'missed a stronger plan';
  }

  // Games Stockfish has already checked for mistakes (ids, newest last), so a scan only looks at new ones.
  // Before this list was kept: a game that ended before your newest mistake puzzle was made counts as checked.
  /** The mistake summary with a new scan's counts added (scans only cover games not checked before). */
  function addStats(keep, add) {
    if (!keep) return add;
    const out = { ...keep, kinds: { ...(keep.kinds || {}) }, phases: { ...(keep.phases || {}) } };
    for (const k of ['total', 'games', 'winning', 'thrown']) out[k] = (out[k] || 0) + (add[k] || 0);
    for (const part of ['kinds', 'phases']) for (const [k, v] of Object.entries(add[part] || {})) out[part][k] = (out[part][k] || 0) + v;
    return out;
  }
  function markScanned(g) {
    const c = coach();
    if (c.scannedBefore === undefined) c.scannedBefore = oldCutoff(); // keep the old rule for older games
    const id = gameId(g.color, g.moves);
    c.scanned = [...(c.scanned || []).filter((x) => x !== id), id].slice(-400);
  }
  function isScanned(g) {
    const c = coach();
    if ((c.scanned || []).includes(gameId(g.color, g.moves))) return true;
    if ((c.played || []).some((x) => x.gid === gameId(g.color, g.moves))) return true; // added by hand
    const cut = c.scannedBefore !== undefined ? c.scannedBefore : oldCutoff();
    return cut > 0 && g.end <= cut;
  }
  /** When your newest mistake puzzle was made (0 if none): games before it were checked by an older scan. */
  function oldCutoff() {
    const c = coach();
    const made = getData().myPuzzles.filter((p) => c.mistakesSet && p.setId === c.mistakesSet).map((p) => p.created || 0);
    return made.length ? Math.max(...made) : 0;
  }

  async function scanMistakes(list, progress) {
    const c = coach();
    const found = [];
    const stats = { kinds: {}, phases: {}, total: 0, games: list.length, winning: 0, thrown: 0 };
    for (let gi = 0; gi < list.length; gi++) {
      const g = list[gi];
      parseGame(g);
      const board = new Chess();
      const evals = []; // side-to-move score at each ply, from ply 8
      const fens = [];
      const ucis = [];
      let readable = true;
      for (const san of g.moves.slice(0, 120)) {
        fens.push(board.fen());
        let mv;
        try { mv = board.move(san); } catch { readable = false; break; }
        ucis.push(mv.from + mv.to + (mv.promotion || ''));
      }
      if (!readable) continue; // one unreadable game never stops the scan
      fens.push(board.fen());
      const start = Math.min(8, fens.length);
      for (let i = start; i < fens.length; i++) {
        if (stopRequested) break;
        progress(`Checking game ${gi + 1} of ${list.length} · move ${Math.ceil(i / 2)}`, (gi + (i / fens.length)) / list.length);
        if (new Chess(fens[i]).isGameOver()) { evals[i] = null; continue; }
        evals[i] = await analyse(fens[i], { depth: 12, movetime: 120 });
      }
      if (stopRequested) { stats.games = gi; break; }
      markScanned(g);
      let best = -Infinity;
      for (let i = start; i < fens.length; i++) if (evals[i] && (i % 2 === 0) === (g.color === 'w')) best = Math.max(best, val(evals[i]));
      if (best >= 300) { stats.winning++; if (g.result !== 'W') stats.thrown++; }
      // The first clearly winning position you reached (+3 to +12), for the Win it from here drill.
      for (let i = start; i < fens.length; i++) {
        if (!evals[i] || (i % 2 === 0) !== (g.color === 'w')) continue;
        const v = val(evals[i]);
        if (v >= 300 && v <= 1200 && evals[i].mate == null) {
          const wins = (c.winPositions ||= []);
          if (!wins.some((w) => w.fen === fens[i])) wins.unshift({ fen: fens[i], me: g.color, result: g.result });
          c.winPositions = wins.slice(0, 40);
          break;
        }
      }
      for (let i = start; i < fens.length - 1; i++) {
        const myTurn = (i % 2 === 0) === (g.color === 'w');
        if (!myTurn || !evals[i]) continue;
        const before = val(evals[i]);
        const after = evals[i + 1] ? -val(evals[i + 1]) : (new Chess(fens[i + 1]).isCheckmate() ? 1500 : 0);
        if (before - after < 200 || before < -200 || after >= 300) continue;
        const bestMove = evals[i].pv && evals[i].pv[0];
        if (!bestMove || bestMove === ucis[i]) continue;
        // The solution: the engine's best move, or the whole mating line when there is one (up to 7 plies).
        let line = [bestMove];
        if (evals[i].mate > 0) line = evals[i].pv.slice(0, Math.min(7, evals[i].mate * 2 - 1));
        const test = new Chess(fens[i]);
        try { for (const u of line) test.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { continue; }
        const kind = classifyMistake(fens[i], fens[i + 1], ucis[i], evals[i], evals[i + 1]);
        stats.kinds[kind] = (stats.kinds[kind] || 0) + 1;
        const phase = i < 24 ? 'opening' : i < 60 ? 'middlegame' : 'endgame';
        stats.phases[phase] = (stats.phases[phase] || 0) + 1;
        stats.total++;
        const playedSan = g.moves[i];
        const bestSan = new Chess(fens[i]).move({ from: bestMove.slice(0, 2), to: bestMove.slice(2, 4), promotion: bestMove[4] }).san;
        const fmt = (v) => (Math.abs(v) >= 1500 ? (v > 0 ? 'winning' : 'losing') : `${v > 0 ? '+' : ''}${(v / 100).toFixed(1)}`);
        const item = {
          id: `my-${Math.random().toString(36).slice(2, 10)}`,
          title: `vs ${g.opponent} · move ${Math.floor(i / 2) + 1}`,
          fen: fens[i], line, last: i > 0 ? ucis[i - 1] : null,
          pattern: `In the game you played ${playedSan} (${fmt(after)}); ${bestSan} keeps ${fmt(before)}`,
          elo: g.myRating ? String(g.myRating) : undefined,
          set: `My mistakes · ${c.username}`, setId: `mistakes-${c.username.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          created: Date.now(), source: g.url, ...(g.end ? { played: g.end } : {}), gameLine: g.moves.slice(i, i + 40),
        };
        Object.defineProperty(item, 'drop', { value: before - after }); // how much it cost; not saved
        found.push(item);
      }
    }
    c.mistakeStats = stats;
    return found;
  }

  // ------------------------------------------------------------ monthly rating goal

  // c.goal = { cls: 'Rapid', start, target, set: ms, due: ms, latest: { rating, at } | null, reached: ms | null }
  // The current rating is the newer of the last scan (or stats file) and one typed in by hand.
  const CLASSES = ['Rapid', 'Blitz', 'Bullet', 'Daily'];
  let goalEditing = false;
  function knownRatings() {
    const c = coach();
    const src = c.mode === 'manual' && c.manual ? { r: c.manual.ratings || {}, at: c.manual.at || 0 } : c.report ? { r: c.report.ratings || {}, at: c.report.at || 0 } : { r: {}, at: 0 };
    return src;
  }
  function currentRating(goal) {
    const src = knownRatings();
    const fromScan = src.r[goal.cls] ? { rating: src.r[goal.cls], at: src.at } : null;
    const l = goal.latest;
    if (l && (!fromScan || l.at >= fromScan.at)) return l.rating;
    return fromScan ? fromScan.rating : goal.start;
  }

  function goalHtml() {
    const c = coach();
    const g = c.goal;
    const src = knownRatings();
    if (!g || goalEditing) {
      const cls = (g && g.cls) || CLASSES.find((k) => src.r[k]) || 'Rapid';
      const now = src.r[cls] || '';
      return `
      <section class="card goal" id="coach-goal" aria-labelledby="goal-title">
        <h2 class="label" id="goal-title">My rating goal for this month</h2>
        <form id="goal-form" class="goal-form">
          <label>Time control<select name="cls">${CLASSES.map((k) => `<option ${k === cls ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
          <label>Rating now<input name="now" type="number" min="100" max="3500" required value="${esc(String(now))}"></label>
          <label>Goal<input name="target" type="number" min="100" max="3500" required value="${now ? Number(now) + 50 : ''}"></label>
          <button class="btn primary" type="submit">Set goal</button>
          ${g ? '<button class="btn ghost" type="button" data-coach="goal-cancel">Cancel</button>' : ''}
        </form>
        <p class="hint">A month is long enough for about 50 points with steady training.</p>
      </section>`;
    }
    const cur = currentRating(g);
    const span = Math.max(1, g.target - g.start);
    const frac = Math.max(0, Math.min(1, (cur - g.start) / span));
    const days = Math.ceil((g.due - Date.now()) / 864e5);
    const done = cur >= g.target;
    if (done && !g.reached) { g.reached = Date.now(); setTimeout(() => toast(`🎯 Goal reached: ${g.cls} ${cur}`), 600); persist(); }
    return `
    <section class="card goal" id="coach-goal" aria-labelledby="goal-title">
      <div class="goal-head"><h2 class="label" id="goal-title">My rating goal: ${esc(g.cls)} ${g.target}</h2>
        <button class="btn small ghost" type="button" data-coach="goal-edit">Change</button></div>
      <p class="goal-now"><strong>${cur}</strong> <span class="hint">${cur >= g.start ? '+' : '−'}${Math.abs(cur - g.start)} since ${new Date(g.set).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · ${done ? 'goal reached 🎉' : `${g.target - cur} to go`}</span></p>
      <div class="goal-bar" role="img" aria-label="${cur} of ${g.target}, started at ${g.start}"><span style="width:${(frac * 100).toFixed(0)}%"></span></div>
      <p class="goal-ends hint"><span>${g.start}</span><span>${days > 0 ? `${days} day${days === 1 ? '' : 's'} left` : 'Month over: set a new goal?'}</span><span>${g.target}</span></p>
      <form id="goal-update" class="row goal-update">
        <label class="visually-hidden" for="goal-latest">Your ${esc(g.cls)} rating now</label>
        <input id="goal-latest" name="rating" type="number" min="100" max="3500" placeholder="Rating now" required>
        <button class="btn small" type="submit">Update</button>
      </form>
      <p class="hint">Updates by itself each time you press Update from my recent games at the top, or type your rating in.</p>
    </section>`;
  }

  // ------------------------------------------------------------ where you left your openings

  /**
   * Compare this visit's scanned games with your Coach repertoires: where you played something else
   * ('you'), or your opponent played a move your repertoire has no answer to ('them'). Saved as
   * c.bookLeaks = { at, reps, items: [...] }, the most common first.
   */
  function findLeaks(list) {
    const c = coach();
    const reps = getData().repertoires.filter((r) => String(r.presetId || '').startsWith('coach:'));
    const sig = reps.map((r) => `${r.id}:${Object.keys(r.nodes).length}`).join(',');
    if (!reps.length || (c.bookLeaks && c.bookLeaks.sig === sig && c.bookLeaks.at >= ((c.report || {}).at || 0))) return;
    const found = new Map();
    for (const g of list) {
      parseGame(g);
      let best = null;
      for (const rep of reps.filter((r) => r.color === g.color)) {
        const b = new Chess();
        let key = R.posKey(b.fen());
        let leak = null;
        let i = 0;
        for (; i < Math.min(g.moves.length, 30); i++) {
          const edges = R.edges(rep, key);
          if (!edges.length) break; // the line ends here: that's fine
          const mine = R.sideToMove(key) === rep.color;
          const san = g.moves[i];
          const hit = edges.find(([s]) => s === san);
          if (!hit) {
            if (i >= 2 && mine) leak = { kind: 'you', key, fen: b.fen(), played: san, book: edges.map(([s]) => s) };
            else if (i >= 2 && g.moves[i + 1]) {
              const pkey = key;
              const pfen = b.fen();
              try { b.move(san); } catch { break; }
              leak = { kind: 'them', pkey, pfen, key: R.posKey(b.fen()), fen: b.fen(), after: san, played: g.moves[i + 1] };
            }
            break;
          }
          try { b.move(san); } catch { break; }
          key = hit[1].to;
        }
        if (leak && (!best || i > best.ply)) best = { ...leak, ply: i, repId: rep.id, url: g.url };
      }
      if (!best) continue;
      const id = `${best.repId}|${best.key}|${best.kind}|${best.kind === 'you' ? best.played : ''}`;
      const x = found.get(id) || { ...best, n: 0 };
      x.n++;
      found.set(id, x);
    }
    c.bookLeaks = { at: Date.now(), sig, items: [...found.values()].sort((a, b) => b.n - a.n || a.ply - b.ply).slice(0, 6) };
    persist();
  }

  function leaksHtml() {
    const c = coach();
    const L = c.bookLeaks;
    if (!L) return '';
    const data = getData();
    const items = L.items.filter((x) => data.repertoires.some((r) => r.id === x.repId));
    const moveNo = (x) => `move ${Math.floor(x.ply / 2) + 1}`;
    return `
    <section class="card leaks" id="coach-leaks" aria-labelledby="lk-title">
      <h2 class="label" id="lk-title">Where you left your openings</h2>
      ${items.length ? `<ul class="leak-list">${items.map((x, i) => {
        const rep = data.repertoires.find((r) => r.id === x.repId);
        const where = `${esc(rep.name)}, ${moveNo(x)} · ${x.n} game${x.n === 1 ? '' : 's'}`;
        return x.kind === 'you'
          ? `<li><p class="leak-where">${where}</p><p>You played <strong>${esc(x.played)}</strong>; your repertoire has <strong>${esc(x.book.join(' or '))}</strong>.</p>
              <div class="row"><button class="btn small" type="button" data-coach="leak-practise" data-i="${i}">Practise this position</button></div></li>`
          : `<li><p class="leak-where">${where}</p><p>After <strong>${esc(x.after)}</strong> your repertoire has no answer. You played <strong>${esc(x.played)}</strong>.</p>
              <div class="row"><button class="btn small" type="button" data-coach="leak-add" data-i="${i}">Add Stockfish's move</button><button class="btn small ghost" type="button" data-coach="leak-mine" data-i="${i}">Add my move (${esc(x.played)})</button></div></li>`;
      }).join('')}</ul>` : '<p class="hint">In your scanned games you stayed in your repertoire until it ran out. Nicely done.</p>'}
      <p class="hint">From the games in your last scan, compared with your Coach openings.</p>
    </section>`;
  }

  async function fixLeak(i, how) {
    const c = coach();
    const x = (c.bookLeaks || {}).items && c.bookLeaks.items[i];
    const rep = x && getData().repertoires.find((r) => r.id === x.repId);
    if (!rep) return;
    if (how === 'practise') {
      const card = rep.cards[x.key];
      if (card && card.state !== 'new') card.due = Date.now();
      persist();
      location.hash = `#train-${rep.id}`;
      return;
    }
    let san = x.played;
    if (how === 'add') {
      toast('Stockfish is choosing a move…');
      const a = await analyse(x.fen, { depth: 14, movetime: 1500 });
      if (!a.best) return;
      san = new Chess(x.fen).move({ from: a.best.slice(0, 2), to: a.best.slice(2, 4), promotion: a.best[4] }).san;
    }
    if (x.kind === 'them') R.addMove(rep, x.pkey, new Chess(x.pfen).move(x.after)); // their move, so your answer is reachable
    const b = new Chess(x.fen);
    const mv = b.move(san);
    R.addMove(rep, x.key, mv);
    c.bookLeaks.items.splice(i, 1);
    persist();
    toast(`Added ${san} to ${rep.name}. It's in your next training.`);
    render('coach-leaks');
  }

  // ------------------------------------------------------------ analyse my last game

  // The chess.com name for this card is kept on this device only (not in backups), so a shared
  // backup or a family computer doesn't mix up whose games are checked.
  const DEVICE_USER = 'book-moves:device:chesscom-user';
  const deviceUser = () => { try { return localStorage.getItem(DEVICE_USER) || ''; } catch { return ''; } };
  let lastGame = null; // { busy, msg, error, result }

  async function latestGame(username) {
    const u = encodeURIComponent(username.trim().toLowerCase());
    const archives = await fetchJson(`${API}${u}/games/archives`);
    const months = (archives.archives || []).slice().reverse();
    for (const url of months.slice(0, 3)) {
      const m = await fetchJson(url);
      const g = (m.games || []).reverse().find((x) => x.rules === 'chess' && x.pgn);
      if (g) return fromChessCom(g, username.trim().toLowerCase());
    }
    return null;
  }

  const setLG = (x) => { lastGame = { ...lastGame, ...x }; const el = document.getElementById('lastgame-body'); if (el) el.innerHTML = lastGameBody(); };

  async function analyseLastGame(username) {
    setLG({ busy: true, error: '', result: null, msg: 'Fetching your latest game from chess.com…' });
    try { localStorage.setItem(DEVICE_USER, username); } catch { /* not saved */ }
    try {
      const g = await latestGame(username);
      if (!g) throw new Error('No standard chess games found for that username in the last three months.');
      await analyseGame(g, username);
    } catch (err) {
      setLG({ busy: false, msg: '', error: err.message || 'Something went wrong. Try again.' });
    }
  }

  /** A pasted PGN as a game, or null when it isn't one. `side` is 'w', 'b' or '' (work it out from your username). */
  /** The game's date from its PGN headers (UTCDate, else Date), or null. */
  function pgnDate(h) {
    const d = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(h.UTCDate || h.Date || '');
    return d ? Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), 12) : null;
  }

  function fromPaste(text, side) {
    const c = new Chess();
    try { c.loadPgn(text); } catch { return null; }
    if (!c.history().length) return null;
    const h = c.getHeaders ? c.getHeaders() : c.header();
    const me = (deviceUser() || coach().username || '').trim().toLowerCase();
    const color = side || (me && (h.White || '').toLowerCase() === me ? 'w' : me && (h.Black || '').toLowerCase() === me ? 'b' : null);
    if (!color) return { needSide: true };
    if (h.SetUp === '1' || h.FEN) return { fromPosition: true };
    const res = h.Result || '*';
    const result = res === '1/2-1/2' ? 'D' : res === '1-0' || res === '0-1' ? ((res === '1-0') === (color === 'w') ? 'W' : 'L') : null;
    const opp = color === 'w' ? h.Black : h.White;
    return { pgn: text, color, result, opponent: opp && opp !== '?' ? opp : 'your opponent', timeControl: h.TimeControl || '', url: /^https?:/.test(h.Link || h.Site || '') ? h.Link || h.Site : '', end: pgnDate(h) || Date.now() };
  }

  async function analysePaste(text, side) {
    text = text.trim();
    if (!text) return;
    setLG({ busy: true, error: '', result: null, msg: 'Reading the game…' });
    try {
      let fen = null;
      try { if (text.split(/\s+/).length >= 4 && !/\d\.\s*\S/.test(text)) fen = new Chess(text).fen(); } catch { fen = null; }
      if (fen) return await analyseFen(fen, side);
      const g = fromPaste(text, side);
      if (!g) throw new Error("That isn't a PGN or FEN that can be read. On chess.com, open the game, tap Share, then copy the PGN.");
      if (g.needSide) { setLG({ busy: false, msg: '', needSide: true, error: 'Which side were you? Choose White or Black, then press Analyse again.' }); return; }
      if (g.fromPosition) throw new Error('That game starts from a set position. Paste a game from the start, or just the FEN.');
      await analyseGame(g, deviceUser() || coach().username || 'my games');
    } catch (err) {
      setLG({ busy: false, msg: '', error: err.message || 'Something went wrong. Try again.' });
    }
  }

  /** A FEN only: Stockfish's view of that one position. It ticks the task, but there are no moves to learn from. */
  async function analyseFen(fen, side = '') {
    setLG({ msg: 'Stockfish is checking the position…' });
    const r = await analyse(fen, { depth: 16, movetime: 2500 });
    const c = coach();
    const id = `fen:${fen}`;
    const list = (c.played ||= []);
    if (!list.some((x) => x.id === id)) list.unshift({ id, at: Date.now(), fen: true });
    c.played = list.slice(0, 30);
    logActivity(getData(), 'coach:game');
    persist();
    let best = null;
    try { best = r.best ? new Chess(fen).move({ from: r.best.slice(0, 2), to: r.best.slice(2, 4), promotion: r.best[4] }).san : null; } catch { best = null; }
    lastGame = { ...lastGame, busy: false, msg: '', needSide: false, result: { fen, v: val(r), mate: r.mate, best, turn: fen.split(' ')[1], me: side || fen.split(' ')[1] } };
    refreshAfterAdd();
  }

  /** Redraw the page so today's plan shows the tick, keeping the card where it was on screen. */
  function refreshAfterAdd() {
    const el = document.getElementById('coach-lastgame');
    const y = el ? el.getBoundingClientRect().top : null;
    render();
    const now = document.getElementById('coach-lastgame');
    if (now && y !== null) window.scrollBy(0, now.getBoundingClientRect().top - y);
    const t = todayProgress();
    toast(t && t.total ? `Game added. Today's plan: ${t.done} of ${t.total} done.` : 'Game added.');
  }

  /** Material in plain words, from White's side: "Black is ahead by 10 points (a queen and a pawn)". */
  function materialWords(fen) {
    const V = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
    const NAME = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
    const count = { w: {}, b: {} };
    for (const row of new Chess(fen).board()) for (const x of row) if (x) count[x.color][x.type] = (count[x.color][x.type] || 0) + 1;
    let d = 0;
    const extra = [];
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      const k = (count.w[t] || 0) - (count.b[t] || 0);
      d += k * V[t];
      if (k) extra.push([k > 0 ? 'w' : 'b', Math.abs(k), t]);
    }
    if (!d) return 'Material is level.';
    const lead = d > 0 ? 'w' : 'b';
    const what = extra.filter((x) => x[0] === lead).map(([, n, t]) => `${n === 1 ? 'a' : n} ${NAME[t]}${n > 1 ? 's' : ''}`);
    return `${lead === 'w' ? 'White' : 'Black'} is ahead by ${plural(Math.abs(d), 'point')} of material${what.length ? ` (${what.join(' and ')} more)` : ''}.`;
  }

  async function analyseGame(g, name) {
    parseGame(g);
    if (!g.moves.length) throw new Error('That game has no moves to check.');
    const idx = await openingIndex();
    let key = '';
    let opening = null;
    for (let i = 0; i < Math.min(g.moves.length, 24); i++) { key = key ? `${key} ${g.moves[i]}` : g.moves[i]; if (idx.has(key)) opening = idx.get(key); }
    const family = (opening || 'Unknown opening').split(':')[0];
    const c = coach();
    const before = planInputs();
    const keepStats = c.mistakeStats;
    stopRequested = false;
    setLG({ busy: true, msg: 'Stockfish is checking your moves…' });
    const found = await scanMistakes([g], (t, frac) => setLG({ msg: `Stockfish is checking your moves… ${Math.round(frac * 100)}%` }));
    const gs = c.mistakeStats;
    c.mistakeStats = keepStats;
    const id = `${g.color}:${g.moves.join(' ').slice(0, 400)}`;
    const list = (c.played ||= []).filter((x) => x.id !== id);
    list.unshift({ id, gid: gameId(g.color, g.moves), at: Date.now(), color: g.color, result: g.result, family, tc: g.timeControl || '', kinds: gs.kinds, total: gs.total, thrown: gs.winning > 0 && g.result !== 'W' });
    c.played = list.slice(0, 30);
    const top = found.sort((a, b) => b.drop - a.drop).slice(0, 3);
    const data = getData();
    const setId = `mistakes-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const have = new Map(data.myPuzzles.filter((p) => p.setId === setId).map((p) => [`${p.fen}|${p.line[0]}`, p]));
    const q = (data.puzzleReview ||= {});
    const today = dayKey(Date.now());
    const ids = [];
    for (const p of top) {
      const old = have.get(`${p.fen}|${p.line[0]}`);
      if (old && p.played && !old.played) old.played = p.played; // dates for puzzles saved before they were kept
      if (old && p.gameLine && !old.gameLine) old.gameLine = p.gameLine;
      const keep = old || Object.assign(p, { set: `My mistakes · ${name}`, setId, inReview: true });
      if (!old) data.myPuzzles.push(keep);
      keep.inReview = true;
      q[keep.id] = { due: today, step: 0 };
      ids.push(keep.id);
    }
    logActivity(data, 'coach:lastgame', 'coach:game');
    persist();
    lastGame = { ...lastGame, busy: false, msg: '', needSide: false, error: '', result: { g, opening, kinds: gs.kinds, items: top.map((p, i) => ({ ...p, id: ids[i] })), changes: planChanges(before, planInputs()) } };
    refreshAfterAdd();
  }

  /** The week's inputs now, or null with no plan set up. */
  function planInputs() {
    const c = coach();
    if (c.mode === 'manual' && c.manual) return manualInputs(c.manual);
    return c.report ? reportInputs(c.report) : null;
  }

  /** What a new game changed in the plan, in plain words. */
  function planChanges(a, b) {
    if (!b) return ['Set up your plan above (from chess.com or by hand) and every game you add will tailor it.'];
    const out = [];
    const name = (k) => (THINK[k] ? THINK[k].name : k);
    const newGames = (b.thinking || []).filter((k) => !(a && a.thinking || []).includes(k));
    if (newGames.length) out.push(`${newGames.map(name).join(' and ')} ${newGames.length === 1 ? 'is' : 'are'} now in your week.`);
    const newOps = (b.openings || []).filter((o) => !(a && a.openings || []).some((x) => x.color === o.color && x.family === o.family));
    for (const o of newOps) out.push(`The ${o.family} as ${o.color === 'w' ? 'White' : 'Black'} is now ${o.why === 'optional' ? 'your optional weakest opening' : `your ${o.color === 'w' ? 'White' : 'Black'} opening this week`}${o.score != null ? ` (${Math.round(o.score * 100)}% from ${plural(o.n, 'game')})` : ''}.`);
    if (b.convert && !(a && a.convert)) out.push('Win it from here is in your week: you let winning positions slip.');
    if (b.focus !== (a && a.focus)) out.push(`New focus in every game: ${b.focus}.`);
    if (!out.length) out.push('Your plan stays the same. This game matches what it already works on.');
    return out;
  }

  /** "Game added", and whether that ticked a task in today's plan. */
  function addedLine() {
    const inp = planInputs();
    let ticks = false;
    if (inp) { const plan = buildPlan(inp); ticks = plan[(new Date().getDay() + 6) % 7].some((t) => t.track && t.track.key === 'coach:game'); }
    return `<p class="lg-added">✓ Game added${ticks ? ': "Play a game" in today\'s plan is ticked off' : ''}</p>`;
  }

  function lastGameBody() {
    const s = lastGame || {};
    if (s.busy) return `<p class="lg-msg" role="status"><span class="spinner" aria-hidden="true"></span> ${esc(s.msg || '')}</p>`;
    const r = s.result;
    let out = s.error ? `<p class="form-msg error" role="alert">${esc(s.error)}</p>` : '';
    if (r && r.fen) {
      const turn = r.turn === 'w' ? 'White' : 'Black';
      const you = r.me === 'w' ? 'White' : 'Black';
      const forYou = r.turn === r.me ? r.v : -r.v; // Stockfish scores for the side to move
      const mateForYou = r.mate == null ? null : (r.turn === r.me ? r.mate : -r.mate);
      const verdict = mateForYou != null ? (mateForYou > 0 ? 'you can force checkmate' : 'your opponent can force checkmate')
        : Math.abs(forYou) < 50 ? 'it is about level' : Math.abs(forYou) < 150 ? `you are ${forYou > 0 ? 'a little better' : 'a little worse'}`
        : Math.abs(forYou) < 400 ? `you are ${forYou > 0 ? 'better' : 'worse'}` : `you are ${forYou > 0 ? 'winning' : 'losing'}`;
      const sc = mateForYou != null ? `mate in ${Math.abs(mateForYou)}` : `${forYou > 0 ? '+' : forYou < 0 ? '−' : ''}${(Math.abs(forYou) / 100).toFixed(1)}`;
      out += `<div class="lg-summary">
        ${addedLine()}
        <p><strong>Stockfish's view</strong> (you're ${you}, ${turn} to move): ${esc(verdict)} (${esc(sc)} for you).</p>
        <p>${esc(materialWords(r.fen))}</p>
        ${r.best ? `<p>Best move here: <strong>${esc(r.best)}</strong>.</p>` : ''}
        <p><a class="btn small" href="${lookHref(r.fen)}">Piece strength and the top 3 moves →</a></p>
      </div>
      <p class="hint">A FEN is one position, so the coach can't see your mistakes or tailor your plan from it. Next time paste the PGN (chess.com: Share, then PGN) and every move is checked.</p>`;
    } else if (r) {
      const res = { W: 'won', L: 'lost', D: 'drew' }[r.g.result] || 'played';
      const kinds = Object.entries(r.kinds || {}).sort((x, y) => y[1] - x[1]);
      out += `${addedLine()}<p>You ${res} against ${esc(r.g.opponent)} as ${r.g.color === 'w' ? 'White' : 'Black'}${r.opening ? ` · ${esc(r.opening)}` : ''}${r.g.url ? ` · <a href="${esc(r.g.url)}" target="_blank" rel="noopener">see the game</a>` : ''}.</p>`;
      if (kinds.length) out += `<p>Mistakes: ${esc(kinds.map(([k, n]) => `${k}${n > 1 ? ` (${n})` : ''}`).join(', '))}.</p>`;
      out += r.items.length
        ? `<ol class="lg-list">${r.items.map((p) => `<li><strong>${esc(p.title.replace(/^vs .*? · m/, 'M'))}</strong>: ${esc(p.pattern.replace(/^In the game y/, 'Y'))}. <a class="lg-look" href="${lookHref(p.fen)}">Look at this position →</a></li>`).join('')}</ol>
           <p class="hint">${r.items.length === 1 ? "It's now a puzzle" : `These ${r.items.length} are now puzzles`} in your review: due today, then back in 1, 3 and 7 days.</p>
           <p><a class="btn primary" href="#puzzles-review">Solve ${r.items.length === 1 ? 'it' : `these ${r.items.length}`} now →</a></p>`
        : '<p>No big mistakes in that game. Nicely played.</p>';
      if (r.changes && r.changes.length) out += `<div class="lg-changes"><p class="label">Your plan</p><ul>${r.changes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
    }
    return out;
  }

  function lastGameHtml() {
    const name = deviceUser() || coach().username || '';
    const s = lastGame || {};
    const n = played().length;
    return `
    <section class="card lastgame" id="coach-lastgame" aria-labelledby="lg-title">
      <h2 class="label" id="lg-title">Add your game</h2>
      <p class="hint">Played a game? Add it here. Stockfish checks every move, your three worst moments become puzzles, and your plan adjusts to what it finds.${n ? ` ${plural(n, 'game')} added so far.` : ''}</p>
      <form id="paste-game-form" class="lg-paste">
        <label for="lg-pgn">Paste the PGN or FEN</label>
        <textarea id="lg-pgn" name="pgn" rows="4" placeholder="[Event &quot;Live Chess&quot;] … 1. e4 c6 2. d4 d5 …" spellcheck="false"></textarea>
        <div class="row lg-paste-row">
          <label class="lg-side">I was <select name="side"><option value="">${name ? `${esc(name)} (find me)` : 'choose'}</option><option value="w">White</option><option value="b">Black</option></select></label>
          <button class="btn primary" type="submit" ${s.busy ? 'disabled' : ''}>Analyse</button>
        </div>
        <p class="hint">On chess.com: open the game, tap Share (or ⋯), then Copy PGN.</p>
      </form>
      <details class="lg-fetch">
        <summary>Or fetch my latest chess.com game</summary>
        <form id="lastgame-form" class="row lg-form">
          <label class="visually-hidden" for="lg-user">chess.com username</label>
          <input id="lg-user" name="user" required maxlength="40" autocomplete="username" value="${esc(name)}" placeholder="chess.com username">
          <button class="btn" type="submit" ${s.busy ? 'disabled' : ''}>Fetch and analyse</button>
        </form>
        <p class="hint lg-device">Your username is remembered on this device only.</p>
      </details>
      <div id="lastgame-body">${lastGameBody()}</div>
      <p class="hint"><a href="https://www.chess.com/play/online" target="_blank" rel="noopener">Play on chess.com ↗</a></p>
    </section>`;
  }

  // ------------------------------------------------------------ page

  /** Monday of this week, in local time (YYYY-MM-DD): the plan's ticks reset each week. */
  function weekStart() {
    const d = new Date();
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function pct(x) { return `${Math.round(x * 100)}%`; }
  function wdlText(o) { return `${o.w}W ${o.d}D ${o.l}L`; }

  function sparkline(values) {
    if (values.length < 3) return '';
    const w = 280;
    const h = 56;
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const span = hi - lo || 1;
    const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 4 - ((v - lo) / span) * (h - 8)).toFixed(1)}`).join(' ');
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="Rating from ${values[0]} to ${values[values.length - 1]}"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="${w}" cy="${pts.split(' ').pop().split(',')[1]}" r="3.5" fill="currentColor"/></svg>
      <p class="hint">${values[0]} → ${values[values.length - 1]} over the last ${values.length} games · low ${lo} · high ${hi}</p>`;
  }

  function render(hash = '') {
    const c = coach();
    if (c.mode === 'manual' && c.manual) renderManual();
    else if (c.report) renderReport();
    else return renderStart();
    // Links from the plan ("#coach-openings") jump to that part of the page.
    if (hash.startsWith('coach-')) setTimeout(() => reveal(hash), 60);
  }

  function renderStart(error = '') {
    const c = coach();
    app.innerHTML = `
    <section class="home coach">
      <div class="today coach-hero">
        <div class="today-text">
          <p class="eyebrow">My Coach</p>
          <h1>A training plan built from your own games</h1>
          <p class="sub">Enter a chess.com username. My Coach reads that player's public games and ratings, finds the openings and habits that cost points, turns their mistakes into puzzles, and builds a weekly plan. No sign-in needed.</p>
        </div>
      </div>
      <form id="coach-form" class="card form coach-form" autocomplete="off">
        <div class="field">
          <label for="coach-user">chess.com username</label>
          <input id="coach-user" name="user" required maxlength="40" value="${esc(c.username || '')}" placeholder="e.g. your chess.com username">
        </div>
        <div class="row"><button class="btn primary" type="submit" ${busy ? 'disabled' : ''}>Build my plan</button></div>
        <p class="hint">Not on chess.com, or rather use a file? Upload one of these instead.</p>
        <div class="upload-options">
          <div class="upload-option">
            <p><strong>Your games (PGN file)</strong></p>
            <p class="hint">Download from Lichess (Profile, Export games) or chess.com (Archive, Download), or type in games from club or school with the template. Put your name in the box above first, so My Coach knows which side was you.</p>
            <div class="row"><label class="btn file-btn">Upload games<input type="file" id="coach-pgn" accept=".pgn,.txt" hidden></label>
              <button class="btn ghost" type="button" data-coach="tpl-pgn">Download game template</button></div>
          </div>
          <div class="upload-option">
            <p><strong>Your stats (spreadsheet)</strong></p>
            <p class="hint">Fill in your rating, results with each opening, and the weaknesses and habits that fit you. It opens in Excel or Google Sheets; save it as CSV and upload it.</p>
            <div class="row"><label class="btn file-btn">Upload stats<input type="file" id="coach-csv" accept=".csv,.txt" hidden></label>
              <button class="btn ghost" type="button" data-coach="tpl-csv">Download stats template</button></div>
          </div>
        </div>
        <p class="form-msg" id="coach-msg" role="status">${esc(error)}</p>
      </form>
      ${claudeHtml(c.username)}
      <div class="card coach-manual-cta">
        <h2 class="section-title">Set up my plan myself</h2>
        <p class="hint">Already know what to work on, or asked Claude? Choose your level, weaknesses, openings and habits, and My Coach builds the same weekly plan. No account needed.</p>
        <div class="row"><button class="btn ${c.manual ? '' : 'primary'}" type="button" data-coach="manual-form" data-edit="1">${c.manual ? 'Change my choices' : 'Set up my plan myself'}</button>
        ${c.manual ? '<button class="btn primary" type="button" data-coach="manual-form">Open my plan</button>' : ''}</div>
      </div>
    </section>`;
  }

  function claudePrompt(username) {
    return `I've attached my chess games as a PGN file. I play as ${username || '[your username]'}. Analyse my last two months of games, and use older games only where a pattern needs more data (tell me when you do). Work out:
1. My results by time control, by colour, and against players rated above, near and below me, using ratings before each game.
2. My best and worst openings as White and as Black (3+ games each).
3. How and when I lose: on time or not, which phase of the game, clock left, and losses after being clearly winning.
4. My most common tactical mistakes (hanging pieces, pins, forks, discovered attacks, missed checks) with 2–3 example moves from my games.
5. Habits: results after a loss, time of day, quick losses.

Give me the 3 things that would gain me the most rating points. Then tell me exactly what to choose in Book Moves' "Set up my plan myself" form:
- my level (1–5): ${LEVELS.map((l, i) => `Level ${i + 1} up to ${l.hi < 9000 ? l.hi : 'any rating'}`).join(', ')}
- up to 3 weaknesses from: ${Object.values(THEMES).map((t) => t.name).join('; ')}
- up to 3 openings with colour, using the opening family name (e.g. "Caro-Kann Defense, as White")
- any habits from: ${Object.values(HABITS).map((h) => h.name).join('; ')}
- the time control I should play most.
Keep it in plain words and only use figures from my games.`;
  }

  function claudeHtml(username) {
    return `
      <details class="card coach-claude">
        <summary><strong>Have Claude analyse your games</strong> <span class="hint">· a deeper written report, for games from any site</span></summary>
        <ol class="steps">
          <li><strong>Download your games.</strong> On chess.com, open your game Archive in a web browser, select your games from the last 2–3 months and choose Download. On Lichess, open your profile and choose Export games.</li>
          <li><strong>Open <a href="https://claude.ai" target="_blank" rel="noopener">claude.ai</a></strong> and start a new chat.</li>
          <li><strong>Attach the PGN file</strong>, then copy the prompt below and paste it in.${username ? '' : ' Replace [your username] with the name you play under.'}</li>
          <li><strong>Bring the answer back:</strong> tap Set up my plan myself and choose what Claude suggests.</li>
        </ol>
        <label class="label" for="claude-prompt">Prompt for Claude</label>
        <textarea id="claude-prompt" class="claude-prompt" rows="10" readonly>${esc(claudePrompt(username))}</textarea>
        <div class="row"><button class="btn primary" type="button" data-coach="copy-prompt">Copy prompt</button></div>
        <p class="hint">Your games go to Claude, not to this site. Book Moves doesn't see or keep them.</p>
      </details>`;
  }

  // ------------------------------------------------------------ fill-in templates

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function gameTemplate() {
    return `{ Book Moves game template.
  Copy one game block (from [Event to the result at the end) for each game you played.
  - Put YOUR NAME exactly as you type it on the Coach page in White or Black.
  - Result: 1-0 if White won, 0-1 if Black won, 1/2-1/2 for a draw.
  - TimeControl is in seconds: 600 = 10 minutes, 600+5 = 10 minutes plus 5 seconds a move. Leave "-" if it had no clock.
  - Elo is optional: the players' ratings, if they have them.
  - Moves: 1. e4 c5 2. Nf3 ... in normal chess notation, ending with the result again.
  - The two games below are examples: change them to your own games or delete them.
  Save the file (keep the .pgn ending) and upload it on the Coach page. }

[Event "Club night"]
[Date "2026.12.01"]
[White "YourName"]
[Black "Opponent"]
[Result "1-0"]
[TimeControl "600+5"]
[WhiteElo "900"]
[BlackElo "950"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O 7. Re1 a6 8. Bb3 Ba7 9. h3 h6 10. Nbd2 Re8 1-0

[Event "Club night"]
[Date "2026.12.08"]
[White "Opponent"]
[Black "YourName"]
[Result "0-1"]
[TimeControl "600+5"]

1. d4 d5 2. c4 c6 3. Nf3 Nf6 4. Nc3 dxc4 5. a4 Bf5 6. e3 e6 7. Bxc4 Bb4 8. O-O O-O 0-1
`;
  }

  const csvCell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

  function statsTemplate() {
    const rows = [
      ['type', 'name', 'colour', 'wins', 'draws', 'losses', 'answer'],
      ['note', 'Fill in the blank cells. Leave anything you do not know blank. Save as CSV and upload it on the Coach page.', '', '', '', '', ''],
      ['player', 'Your name', '', '', '', '', ''],
      ['note', 'Ratings: from your chess.com or Lichess profile. Put the number in the answer column.', '', '', '', '', ''],
      ...['Rapid', 'Blitz', 'Bullet', 'Daily', 'Puzzles'].map((k) => ['rating', k, '', '', '', '', '']),
      ['time control', 'The one you play most (e.g. 10+5)', '', '', '', '', ''],
      ['note', 'Openings: chess.com Stats, Openings (or Lichess Insights). One opening per row: its name, White or Black, and your wins, draws and losses. Example: Caro-Kann Defense | White | 3 | 0 | 5', '', '', '', '', ''],
      ...Array.from({ length: 8 }, () => ['opening', '', '', '', '', '', '']),
      ['note', 'Weaknesses: put yes in the answer column for up to 3 that fit you.', '', '', '', '', ''],
      ...Object.values(THEMES).map((t) => ['weakness', t.name, '', '', '', '', '']),
      ['note', 'Habits: put yes for any that fit you.', '', '', '', '', ''],
      ...Object.values(HABITS).map((h) => ['habit', h.name, '', '', '', '', '']),
    ];
    return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    const src = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quoted) {
        if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.map((r) => r.map((c) => c.trim()));
  }

  /** Turn a filled-in stats template into a manual plan: level from rating, the weakest openings, ticked weaknesses and habits. */
  async function fromStatsFile(text) {
    const rows = parseCsv(text);
    const head = rows.findIndex((r) => r[0] && r[0].toLowerCase() === 'type');
    if (head < 0) throw new Error("That doesn't look like the stats template. Download the template, fill it in and save it as CSV.");
    const col = Object.fromEntries(rows[head].map((h, i) => [h.toLowerCase(), i]));
    const get = (r, k) => (col[k] !== undefined ? r[col[k]] || '' : '');
    const yes = (v) => /^(y|yes|x|✓|✔|1|true|tick)$/i.test(v);
    const num = (v) => Number(String(v).replace(/[^0-9.]/g, '')) || 0;
    let families = [];
    try { families = [...new Set((await loadOpenings()).map((o) => o.name.split(':')[0]))]; } catch { /* matched as typed */ }
    // Ignore case, apostrophes, hyphens and spaces: "kings gambit" finds "King's Gambit".
    const plain = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
    const matchFamily = (typed) => {
      const t = plain(typed);
      if (!t) return null;
      return families.find((f) => plain(f) === t) || families.find((f) => plain(f).startsWith(t)) || families.find((f) => plain(f).includes(t)) || (families.length ? null : typed);
    };
    const ratings = {};
    const openings = [];
    const unknown = [];
    const themes = [];
    const habits = [];
    let player = '';
    let playName = '';
    for (const r of rows.slice(head + 1)) {
      const type = get(r, 'type').toLowerCase();
      const name = get(r, 'name');
      const answer = get(r, 'answer');
      if (type === 'player' && name && name !== 'Your name') player = name;
      else if (type === 'rating' && num(answer)) ratings[name] = num(answer);
      else if (type === 'time control' && answer) playName = answer;
      else if (type === 'opening' && name) {
        const w = num(get(r, 'wins')); const d = num(get(r, 'draws')); const l = num(get(r, 'losses'));
        const family = matchFamily(name);
        if (!family) { unknown.push(name); continue; }
        if (w + d + l) openings.push({ family, color: /^b/i.test(get(r, 'colour')) ? 'b' : 'w', n: w + d + l, score: (w + d / 2) / (w + d + l) });
      } else if (type === 'weakness' && yes(answer)) {
        const id = Object.keys(THEMES).find((k) => THEMES[k].name.toLowerCase() === name.toLowerCase());
        if (id && themes.length < 3) themes.push(id);
      } else if (type === 'habit' && yes(answer)) {
        const id = Object.keys(HABITS).find((k) => HABITS[k].name.toLowerCase() === name.toLowerCase());
        if (id) habits.push(id);
      }
    }
    const rating = ratings.Rapid || ratings.Blitz || ratings.Daily || ratings.Bullet || 0;
    const weak = openings.filter((o) => o.n >= 3 && o.score < 0.5).sort((a, b) => a.score - b.score || b.n - a.n).slice(0, 3);
    const notes = [];
    notes.push(rating ? `Level from your rating of ${rating}` : 'No rating found, so Level 2 for now');
    notes.push(weak.length ? `weakest openings: ${weak.map((o) => `${o.family} as ${o.color === 'w' ? 'White' : 'Black'} (${Math.round(o.score * 100)}% from ${o.n} games)`).join(', ')}` : openings.length ? 'no opening below 50% with 3 or more games' : 'no opening results filled in');
    if (unknown.length) notes.push(`not in the opening library: ${unknown.join(', ')}`);
    return {
      player,
      manual: {
        level: rating ? (LEVELS.find((l) => rating <= l.hi) || LEVELS[4]).id : 'l2',
        themes, openings: weak.map(({ family, color }) => ({ family, color })), habits,
        playName: playName || 'rapid', at: Date.now(), source: 'stats', ratings,
        note: `From your stats file: ${notes.join('; ')}.`,
      },
    };
  }

  // ------------------------------------------------------------ manual plan

  async function renderManualForm() {
    const c = coach();
    const m = c.manual || { level: 'l2', themes: [], openings: [], habits: [], playName: 'rapid' };
    app.innerHTML = '<p class="loading">Loading…</p>';
    let families = [];
    try { families = [...new Set((await loadOpenings()).map((o) => o.name.split(':')[0]))].sort(); } catch { /* typed names still work */ }
    const opRow = (i) => {
      const o = m.openings[i] || { color: 'w', family: '' };
      return `<div class="row manual-op">
        <select name="op-color-${i}" aria-label="Colour for opening ${i + 1}"><option value="w" ${o.color === 'w' ? 'selected' : ''}>As White</option><option value="b" ${o.color === 'b' ? 'selected' : ''}>As Black</option></select>
        <input name="op-family-${i}" list="op-families" value="${esc(o.family)}" placeholder="e.g. Caro-Kann Defense" aria-label="Opening ${i + 1}">
      </div>`;
    };
    app.innerHTML = `
    <section class="home coach">
      <button class="back linklike" type="button" data-coach="manual-cancel">← My Coach</button>
      <div class="section-head"><h2 class="section-title">Set up my plan myself</h2>
        <p class="hint">Choose what you want to work on. You can change it any time.</p></div>
      ${claudeHtml(c.username)}
      <form id="manual-form" class="card form" autocomplete="off">
        <div class="field">
          <label for="m-level">Level</label>
          <select id="m-level" name="level">${LEVELS.map((l, i) => `<option value="${l.id}" ${m.level === l.id ? 'selected' : ''}>Level ${i + 1} · ${l.name} (rated ${i ? LEVELS[i - 1].hi + 1 : 400}${l.hi < 9000 ? `–${l.hi}` : '+'})</option>`).join('')}</select>
          <p class="hint">Pick the one nearest your rapid rating.</p>
        </div>
        <fieldset class="field"><legend>Weaknesses (up to 3)</legend>
          ${Object.entries(THEMES).map(([id, t]) => `<label class="check-line"><input type="checkbox" name="theme" value="${id}" ${m.themes.includes(id) ? 'checked' : ''}> ${esc(t.name)}</label>`).join('')}
        </fieldset>
        <fieldset class="field"><legend>Openings to work on (up to 3)</legend>
          ${[0, 1, 2].map(opRow).join('')}
          <datalist id="op-families">${families.map((f) => `<option value="${esc(f)}">`).join('')}</datalist>
          <p class="hint">Start typing and pick from the list. Each one gets a Build repertoire button on your plan.</p>
        </fieldset>
        <fieldset class="field"><legend>Habits</legend>
          ${Object.entries(HABITS).map(([id, h]) => `<label class="check-line"><input type="checkbox" name="habit" value="${id}" ${m.habits.includes(id) ? 'checked' : ''}> ${esc(h.name)}</label>`).join('')}
        </fieldset>
        <div class="field">
          <label for="m-play">Time control you play most</label>
          <input id="m-play" name="play" maxlength="20" value="${esc(tcText(m.playName || 'rapid'))}" placeholder="e.g. 10+5">
        </div>
        <div class="row"><button class="btn primary" type="submit">Make my plan</button></div>
        <p class="form-msg" id="manual-msg" role="status"></p>
      </form>
    </section>`;
  }

  function renderManual() {
    const c = coach();
    const m = c.manual;
    const inp = manualInputs(m);
    const plan = buildPlan(inp);
    app.innerHTML = `
    <section class="home coach">
      <div class="coach-head"><div>
        <p class="eyebrow">My Coach · my own plan</p>
        <h1 class="panel-title">${esc(c.username || 'My plan')}</h1>
        <p class="meta"><span>Level ${LEVELS.indexOf(inp.lvl) + 1} · ${inp.lvl.name}</span><button class="linklike" type="button" data-coach="manual-form" data-edit="1">Edit plan</button></p>
      </div></div>
      ${aboutHtml(inp, true, `<div class="row">
          <button class="btn small" type="button" data-coach="manual-form" data-edit="1">Edit plan</button>
          ${c.report ? '<button class="btn small ghost" type="button" data-coach="use-report">Switch to my chess.com plan</button>' : '<button class="btn small ghost" type="button" data-coach="change">Use a chess.com username instead</button>'}
        </div>`)}
      ${tabbed('coach', [
        { id: 'today', label: 'Today', html: `${planHtml(plan, true)}${extrasHtml(plan, inp)}` },
        { id: 'add', label: 'Add a game', html: `${lastGameHtml()}${goalHtml()}` },
        { id: 'progress', label: 'Progress', html: `${progressSummaryHtml(getData())}${backupCard()}<p class="more-drills"><a class="btn" href="#drills">More drills and thinking games →</a></p>` },
        { id: 'games', label: 'Your games', html: `${leaksHtml()}${claudeHtml(c.username)}<p class="hint">Saved in this browser only.</p>` },
      ])}
    </section>`;
  }

  // ------------------------------------------------------------ update from recent games
  // One button at the top: fetch your chess.com games, redo the plan, and check only the games it
  // hasn't seen (newer than the last update, not already added by hand) for mistakes.
  const UPDATE_MAX = 10; // games checked per update, newest first (about 20 to 40 seconds each)
  let update = null; // this visit's result, shown at the top: { busy, msg, frac, result, error }

  function updateHtml() {
    const c = coach();
    const u = update || {};
    if (u.busy) return `<div class="card coach-update" id="coach-update"><p class="status-title">Updating from your recent games</p>
      <p class="hint" role="status">${esc(u.msg || '')}</p><progress max="1" value="${u.frac || 0}"></progress>
      <p class="row"><button class="btn small ghost" type="button" data-coach="stop-update">Stop and keep what's done</button></p></div>`;
    const r = u.result;
    return `<div class="card coach-update" id="coach-update">
      ${r ? `<div class="status tone-${r.n ? 'good' : 'ask'}"><p class="status-title">${esc(r.title)}</p>${r.lines.map((t) => `<p class="status-text">${esc(t)}</p>`).join('')}
        ${r.added ? `<p><a class="btn small" href="#puzzles-set-${esc(c.mistakesSet)}">Practise the new puzzles</a></p>` : ''}</div>` : ''}
      ${u.error ? `<p class="form-msg">${esc(u.error)}</p>` : ''}
      <div class="row"><button class="btn ${r ? '' : 'primary'}" type="button" data-coach="update">Update from my recent games</button>
      <span class="hint">Checks your chess.com games not analysed yet, makes puzzles from your mistakes and adjusts your plan.</span></div>
    </div>`;
  }
  function showUpdate() {
    const el = document.getElementById('coach-update');
    if (el) el.outerHTML = updateHtml(); else renderReport();
  }

  async function updateFromRecent() {
    if (busy) return;
    const c = coach();
    const before = planInputs();
    const ratingsBefore = { ...((c.report && c.report.ratings) || {}) };
    update = { busy: true, msg: 'Fetching your games from chess.com…', frac: 0 };
    showUpdate();
    try {
      await runAnalysis({ username: c.username, quiet: true });
      const fresh = recentWindow(games || []).list.filter((g) => g.moves && g.moves.length && !isScanned(g));
      const pick = fresh.slice(0, UPDATE_MAX);
      let found = [];
      let added = 0;
      if (pick.length) {
        const keep = c.mistakeStats;
        stopRequested = false;
        busy = true;
        found = await scanMistakes(pick, (t, frac) => { update.msg = t.replace('Checking game', 'Checking new game'); update.frac = frac; const el = document.getElementById('coach-update'); if (el) { const m = el.querySelector('[role=status]'); if (m) m.textContent = update.msg; const b = el.querySelector('progress'); if (b) b.value = frac; } });
        busy = false;
        c.mistakeStats = addStats(keep, c.mistakeStats); // add this update's counts, rather than replacing them
        const data = getData();
        const setId = `mistakes-${c.username.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        const have = new Map(data.myPuzzles.filter((p) => p.setId === setId).map((p) => [`${p.fen}|${p.line[0]}`, p]));
        for (const p of found) if (!have.has(`${p.fen}|${p.line[0]}`)) { data.myPuzzles.push(p); added++; }
        if (added) { c.mistakesSet = setId; enrolMistakes(data); }
        persist();
      }
      const w = pick.filter((g) => g.result === 'W').length;
      const l = pick.filter((g) => g.result === 'L').length;
      const d = pick.length - w - l;
      const lines = [];
      if (pick.length) {
        const res = [w && plural(w, 'win'), l && `${l} ${l === 1 ? 'loss' : 'losses'}`, d && plural(d, 'draw')].filter(Boolean).join(', ');
        lines.push(`${res}. ${found.length ? `Stockfish found ${plural(found.length, 'mistake')}${added ? `: ${plural(added, 'new puzzle')} added to your review` : ''}` : 'Stockfish found no big mistakes'}.`);
        if (fresh.length > pick.length) lines.push(`Checked the ${pick.length} newest; press again for the other ${fresh.length - pick.length}.`);
      }
      const now = coach().report.ratings || {};
      const moved = Object.entries(now).filter(([k, v]) => ratingsBefore[k] && ratingsBefore[k] !== v).map(([k, v]) => `${k} ${ratingsBefore[k]} → ${v}`);
      if (moved.length) lines.push(`Ratings: ${moved.join(', ')}.${c.goal ? ' Your rating goal is updated.' : ''}`);
      lines.push(...planChanges(before, planInputs()).map((t) => t.replace('This game matches', 'Your recent games match')));
      update = { result: { n: pick.length, added, lines, title: pick.length ? `${plural(pick.length, 'new game')} checked${stopRequested ? ' (stopped early)' : ''}` : 'No new games since your last update' } };
    } catch (err) {
      busy = false;
      update = { error: err.message || "Couldn't reach chess.com. Your plan is unchanged; try again later." };
    }
    renderReport();
  }

  async function runAnalysis({ username, file, auto = false, quiet = false }) {
    if (busy) return false;
    busy = true;
    const msg = (t) => { const el = document.getElementById('coach-msg'); if (el) el.textContent = t; };
    try {
      let profile = null;
      let stats = null;
      let list;
      if (file) {
        msg('Reading your PGN file…');
        list = fromPgnFile(await file.text(), username);
        if (!list.length) throw new Error(`No games found where "${username}" played White or Black. Check the username matches the name in the file.`);
      } else {
        ({ profile, stats, games: list } = await loadChessCom(username, msg));
        if (!list.length) throw new Error('That player has no standard chess games on chess.com yet.');
      }
      msg(`Analysing ${plural(list.length, 'game')}…`);
      games = list;
      const analysis = await analyseGames(list);
      const c = coach();
      const prev = c.report;
      const ratings = file
        ? Object.fromEntries(Object.entries(analysis.byClass).map(([k]) => [k[0].toUpperCase() + k.slice(1), (list.find((g) => g.timeClass === k) || {}).myRating]).filter(([, v]) => v))
        : ratingsFrom(stats);
      if (c.username && c.username.toLowerCase() !== username.toLowerCase()) {
        c.history = [];
        c.done = {};
        c.mistakesSet = null;
      }
      c.username = profile ? profile.username : username;
      c.report = {
        at: Date.now(), source: file ? 'pgn' : 'chess.com', avatar: profile && profile.avatar, title: profile && profile.title,
        ratings, analysis, prevRatings: prev && prev.username === c.username ? prev.ratings : (c.history[c.history.length - 1] || {}).ratings || null,
        username: c.username,
      };
      c.history.push({ at: Date.now(), ratings });
      c.history = c.history.slice(-26);
      persist();
      busy = false;
      if (quiet) return true;
      renderReport();
    } catch (err) {
      busy = false;
      if (quiet) throw err;
      if (auto) { toast("Couldn't reach chess.com. Your plan is unchanged; press Refresh with new games later."); return; }
      renderStart(err.message || 'Something went wrong. Try again.');
    }
  }

  let autoRefreshed = false;

  function renderReport() {
    const c = coach();
    if (games) findLeaks(games);
    const rep = c.report;
    const a = rep.analysis;
    // A chess.com plan saved before the recent-games rules (no game list): redo it once, by itself.
    if (rep.source === 'chess.com' && !a.played && !autoRefreshed && c.username && navigator.onLine !== false) {
      autoRefreshed = true;
      toast('Updating your plan from your recent chess.com games…');
      setTimeout(() => runAnalysis({ username: c.username, auto: true }), 0);
    }
    const inp = reportInputs(rep);
    const plan = buildPlan(inp);
    const deltas = (k) => (rep.prevRatings && rep.prevRatings[k] && rep.ratings[k] !== rep.prevRatings[k] ? ` <span class="delta ${rep.ratings[k] > rep.prevRatings[k] ? 'up' : 'down'}">${rep.ratings[k] > rep.prevRatings[k] ? '+' : ''}${rep.ratings[k] - rep.prevRatings[k]}</span>` : '');
    const weak = (inp.openings || []).filter((o) => o.why === 'weak' || o.why === 'optional'); // highlighted in Your games
    const h = a.habits;
    const lvl = puzzleLevel(rep);
    const findings = [];
    if (h.losses) {
      const tl = h.timeLosses / h.losses;
      if (tl >= 0.15) findings.push({ tone: 'bad', title: `${pct(tl)} of your losses are on time`, text: 'Play with an increment (e.g. 10+5 or 15+10), and keep at least a third of your clock by move 20.' });
      if (h.timeTrouble && h.timeTrouble / h.losses >= 0.25) findings.push({ tone: 'bad', title: `You were short of time in ${pct(h.timeTrouble / h.losses)} of losses`, text: 'Spend less time on the opening moves you know; save it for the critical middlegame moments.' });
      const ph = Object.entries(h.lossPhase).sort((x, y) => y[1] - x[1])[0];
      findings.push({ tone: ph[0] === 'opening' ? 'bad' : 'ask', title: `Most losses end in the ${ph[0]} (${pct(ph[1] / h.losses)})`, text: ph[0] === 'opening' ? 'Losing early usually means a missed tactic or an undefended piece: your opening study and Level puzzles target this.' : ph[0] === 'middlegame' ? 'Tactics decide most middlegames: daily puzzles and your own mistakes are the best fix.' : 'Practise converting: use Play on after puzzles to finish positions against Stockfish.' });
      if (h.shortLosses >= 3) findings.push({ tone: 'bad', title: `${h.shortLosses} ${h.shortLosses === 1 ? 'loss' : 'losses'} in 15 moves or fewer`, text: 'Quick losses come from opening traps and hanging pieces. Check every capture and check your opponent has before each move.' });
    }
    if (h.afterLoss.n >= 5 && h.afterWin.n >= 5) {
      const diff = h.afterWin.score - h.afterLoss.score;
      if (diff >= 0.1) findings.push({ tone: 'bad', title: `You score ${pct(h.afterLoss.score)} after a loss, ${pct(h.afterWin.score)} after a win`, text: 'Tilt costs points: after a loss, stop for 10 minutes or switch to puzzles.' });
    }
    const slots = Object.entries(h.slots).filter(([, v]) => v.n >= 5).sort((x, y) => y[1].score - x[1].score);
    if (slots.length >= 2) findings.push({ tone: 'good', title: `Your best time to play ${a.mainClass}: ${slots[0][0]} (${pct(slots[0][1].score)}, ${plural(slots[0][1].n, 'game')})`, text: `Your weakest is ${slots[slots.length - 1][0]} (${pct(slots[slots.length - 1][1].score)}, ${plural(slots[slots.length - 1][1].n, 'game')}). Play rated games when you're at your best.` });
    const tc = bestControl(a);
    if (tc) findings.push({ tone: 'good', title: `You score ${pct(tc.score)} at ${tc.name} (${plural(tc.n, 'game')})`, text: `Against ${pct(h.mainScore)} across all your ${a.mainClass} games. ${tc.n < 20 ? 'That is a small sample, so try more games at ' + tc.name + ' and see if it holds.' : 'Play more of your rated games at ' + tc.name + '.'}` });
    if (a.white.n >= 5 && a.black.n >= 5 && Math.abs(a.white.score - a.black.score) >= 0.1) {
      const worse = a.white.score < a.black.score ? 'White' : 'Black';
      findings.push({ tone: 'ask', title: `You score ${pct(Math.min(a.white.score, a.black.score))} with ${worse}`, text: `Compared with ${pct(Math.max(a.white.score, a.black.score))} with the other colour, so your ${worse} openings are the place to start.` });
    }
    if (h.lossClockShare !== null && h.lossClockShare !== undefined && h.lossClockShare >= 0.2) findings.push({ tone: 'bad', title: `You lose with time to spare: ${pct(h.lossClockShare)} of your clock left in a typical loss`, text: 'The losses are not about time pressure. Slow down when the position gets sharp: before each move, check every check, capture and threat for both sides.' });
    if (h.vsHigher && h.vsHigher.n >= 5 && h.vsSimilar && h.vsSimilar.n >= 10 && h.vsHigher.score < h.vsSimilar.score - 0.15) findings.push({ tone: 'ask', title: `You score ${pct(h.vsHigher.score)} against higher-rated players`, text: `Compared with ${pct(h.vsSimilar.score)} against players near your rating. Stronger players punish loose pieces: your mistakes puzzles are the fastest way to close that gap.` });
    if (c.mistakeStats && c.mistakeStats.total) {
      const ms = c.mistakeStats;
      const top = Object.entries(ms.kinds).sort((x, y) => y[1] - x[1]);
      findings.push({ tone: 'bad', title: `Your most common mistake: ${top[0][0]} (${pct(top[0][1] / ms.total)})`, text: `From ${plural(ms.games, 'game')} scanned: ${top.slice(0, 4).map(([k, n]) => `${k} ${n}`).join(', ')}. Mistakes by phase: opening ${ms.phases.opening || 0}, middlegame ${ms.phases.middlegame || 0}, endgame ${ms.phases.endgame || 0}.` });
    }
    if (c.mistakeStats && c.mistakeStats.winning >= 4 && c.mistakeStats.thrown / c.mistakeStats.winning >= 0.2) findings.push({ tone: 'bad', title: `You let ${c.mistakeStats.thrown} of ${c.mistakeStats.winning} winning positions slip`, text: 'Games where you were clearly winning (+3 or better) but did not win. When ahead: trade pieces, keep everything defended and stop looking for brilliancies. Practise with Play on after puzzles.' });
    const dailyR = rep.ratings.Daily;
    const liveR = rep.ratings.Rapid || rep.ratings.Blitz;
    if (dailyR && liveR && dailyR - liveR >= 150) findings.push({ tone: 'good', title: `You play ${dailyR - liveR} points stronger with time to think (Daily ${dailyR} vs ${rep.ratings.Rapid ? 'Rapid' : 'Blitz'} ${liveR})`, text: 'Your chess is better than your live rating, so the gap is in how you use your time, not what you know. In sharp positions, take 30 seconds to check every check, capture and piece lined up on a file, rank or diagonal.' });
    if (h.accuracy !== null) findings.push({ tone: 'ask', title: `Average accuracy ${h.accuracy.toFixed(1)}%`, text: `From the ${plural(h.accuracyGames, 'game')} chess.com analysed. Raising this is mostly about fewer blunders, which the mistakes scan targets.` });

    const openingTable = (col) => {
      const rows = a.openings[col].filter((o) => o.n >= 2);
      if (!rows.length) return '<p class="empty">Not enough games yet.</p>';
      const item = (o) => {
        const repo = getData().repertoires.find((r) => r.presetId === `coach:${col}:${o.family}`);
        const isWeak = weak.some((x) => x.family === o.family && x.color === col);
        return `<li class="${isWeak ? 'weak' : ''}">
          <div class="op-main"><strong>${esc(o.family)}</strong><span class="hint">${plural(o.n, 'game')} · ${wdlText(o)} · most often ${esc(o.main.replace(`${o.family}: `, '') || o.main)}</span>
            <div class="bar score-bar"><span style="width:${Math.round(o.score * 100)}%"></span></div></div>
          <div class="op-side"><span class="op-score ${o.score < 0.45 ? 'low' : o.score >= 0.55 ? 'high' : ''}">${pct(o.score)}</span>
            ${o.family === 'Unknown opening' ? '' : repo ? `<a class="btn small" href="#lines-${repo.id}">Lines</a>` : `<button class="btn small ${isWeak ? 'primary' : 'ghost'}" type="button" data-coach="build-rep" data-color="${col}" data-family="${esc(o.family)}">Build repertoire</button>`}</div>
        </li>`;
      };
      // The most-played 8 (plus any weak one further down), the rest behind "Show all".
      const top = rows.filter((o, i) => i < 8 || weak.some((x) => x.family === o.family && x.color === col));
      const rest = rows.filter((o) => !top.includes(o));
      return `<ul class="op-report">${top.map(item).join('')}</ul>${rest.length ? `<details class="more-ops"><summary>Show all ${rows.length} openings</summary><ul class="op-report">${rest.map(item).join('')}</ul></details>` : ''}`;
    };

    app.innerHTML = `
    <section class="home coach">
      <div class="coach-head">
        ${rep.avatar ? `<img class="coach-avatar" src="${esc(rep.avatar)}" alt="" width="56" height="56">` : ''}
        <div>
          <p class="eyebrow">My Coach</p>
          <h1 class="panel-title">${rep.title ? `<span class="title-badge">${esc(rep.title)}</span> ` : ''}${esc(c.username)}</h1>
          <p class="meta"><span>Based on ${esc(a.window || 'your recent games')} (${plural(a.games, 'game')})</span><span>${new Date(a.from).toLocaleDateString()} – ${new Date(a.to).toLocaleDateString()}</span><span>Updated ${new Date(rep.at).toLocaleDateString()}</span></p>
        </div>
      </div>
      ${rep.source === 'chess.com' ? updateHtml() : ''}
      ${aboutHtml(inp, false)}
      ${tabbed('coach', [
        { id: 'today', label: 'Today', html: `${planHtml(plan, false)}${extrasHtml(plan, inp)}` },
        { id: 'add', label: 'Add a game', html: `${lastGameHtml()}${goalHtml()}` },
        { id: 'progress', label: 'Progress', html: `${progressSummaryHtml(getData())}${backupCard()}<p class="more-drills"><a class="btn" href="#drills">More drills and thinking games →</a></p>` },
        { id: 'games', label: 'Your games', html: `
      <div class="section-head"><h2 class="section-title">Your games</h2></div>
      <div class="row">
        <button class="btn" type="button" data-coach="refresh" ${rep.source === 'pgn' ? 'disabled' : ''}>Refresh with new games</button>
        <button class="btn ghost" type="button" data-coach="change">Change player</button>
        <button class="btn ghost" type="button" data-coach="manual-form">${c.manual ? 'Switch to my own plan' : 'Set up my plan myself'}</button>
      </div>
      <p class="form-msg" id="coach-msg" role="status"></p>

      <dl class="stats rating-tiles">${Object.entries(rep.ratings).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}${deltas(k)}</dd></div>`).join('')}
        <div><dt>Score</dt><dd>${pct(a.overall.score)}</dd></div></dl>
      ${a.trend.length >= 3 ? `<div class="card trend"><p class="label">${esc(a.mainClass || '')} rating</p>${sparkline(a.trend)}</div>` : ''}


      <div class="section-head" id="coach-openings"><h2 class="section-title">All your openings</h2>
        <p class="hint">Your score with each opening family (wins count 1, draws ½), worst highlighted. Build repertoire creates a training repertoire from the Lichess opening library: one move for you in each position, every reply your opponent might try.</p></div>
      <div class="coach-cols">
        <div><h3 class="label">As White · ${pct(a.white.score)} (${wdlText(a.white)})</h3>${openingTable('w')}</div>
        <div><h3 class="label">As Black · ${pct(a.black.score)} (${wdlText(a.black)})</h3>${openingTable('b')}</div>
      </div>

      <div class="section-head" id="coach-mistakes"><h2 class="section-title">Puzzles from your games</h2>
        <p class="hint">Stockfish replays your recent games and finds the moves that cost the most. Each becomes a puzzle: find the move you missed. Runs on this device; about 20–40 seconds a game.</p></div>
      <div class="card coach-scan">
        <div class="row">
          <label for="scan-n">Games to check</label>
          <select id="scan-n" class="scan-n"><option value="recent" selected>Recent games not checked yet</option><option value="20">The 20 newest not checked yet</option><option value="losses">Recent losses not checked yet</option></select>
          <button class="btn primary" type="button" data-coach="scan">Find my mistakes</button>
          <button class="btn ghost" type="button" data-coach="stop-scan" hidden>Stop and keep results</button>
        </div>
        <p class="hint">Only games Stockfish hasn't checked before (from your last 30 games, or 30 days). A long scan can take 5–10 minutes on a phone; keep this page open (you can stop at any time and keep what's been found).</p>
        <progress id="scan-progress" max="1" value="0" hidden></progress>
        ${c.mistakesSet ? `<p><a class="btn" href="#puzzles-set-${esc(c.mistakesSet)}">Practise my mistakes (${getData().myPuzzles.filter((p) => p.setId === c.mistakesSet).length})</a></p>` : ''}
        <p class="form-msg" id="scan-msg" role="status"></p>
      </div>

      <div class="section-head"><h2 class="section-title">Habits</h2>
        <p class="hint">Patterns across your games, and what to do about them.</p></div>
      <ul class="findings">${findings.map((f) => `<li class="status tone-${f.tone}"><p class="status-title">${esc(f.title)}</p><p class="status-text">${esc(f.text)}</p></li>`).join('') || '<li class="empty">Not enough games to spot patterns yet.</li>'}</ul>

      <div class="section-head"><h2 class="section-title">Results by time control</h2></div>
      <dl class="stats">${Object.entries(a.byClass).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${pct(v.score)}</dd><p class="hint">${plural(v.n, 'game')}</p></div>`).join('')}</dl>
      <p class="hint">Data from chess.com's public API${rep.source === 'pgn' ? ' (here: your uploaded PGN)' : ''}. Saved in this browser only.</p>
          ${leaksHtml()}` },
      ])}
    </section>`;
  }

  // ------------------------------------------------------------ events

  app.addEventListener('submit', async (e) => {
    if (e.target.id === 'goal-form' || e.target.id === 'goal-update') {
      e.preventDefault();
      const f = new FormData(e.target);
      const c = coach();
      if (e.target.id === 'goal-form') {
        const start = Number(f.get('now'));
        const target = Number(f.get('target'));
        if (!(target > start)) { toast('Set a goal above your rating now.'); return; }
        c.goal = { cls: String(f.get('cls')), start, target, set: Date.now(), due: Date.now() + 30 * 864e5, latest: { rating: start, at: Date.now() }, reached: null };
        goalEditing = false;
      } else if (c.goal) c.goal.latest = { rating: Number(f.get('rating')), at: Date.now() };
      persist();
      render('coach-goal');
      return;
    }
    if (e.target.id === 'paste-game-form') {
      e.preventDefault();
      const f = new FormData(e.target);
      if (!(lastGame && lastGame.busy)) analysePaste(String(f.get('pgn') || ''), String(f.get('side') || ''));
      return;
    }
    if (e.target.id === 'lastgame-form') {
      e.preventDefault();
      const u = String(new FormData(e.target).get('user') || '').trim();
      if (u && !(lastGame && lastGame.busy)) analyseLastGame(u);
      return;
    }
    if (e.target.id === 'manual-form') {
      e.preventDefault();
      const f = new FormData(e.target);
      const msg = document.getElementById('manual-msg');
      const themes = f.getAll('theme');
      if (themes.length > 3) { msg.textContent = 'Choose up to 3 weaknesses.'; return; }
      let families = null;
      try { families = [...new Set((await loadOpenings()).map((o) => o.name.split(':')[0]))]; } catch { /* skip the check */ }
      const openings = [];
      for (const i of [0, 1, 2]) {
        const typed = String(f.get(`op-family-${i}`) || '').trim();
        if (!typed) continue;
        const family = families ? families.find((x) => x.toLowerCase() === typed.toLowerCase()) : typed;
        if (!family) { msg.textContent = `"${typed}" isn't in the opening library. Pick a name from the list as you type.`; return; }
        openings.push({ color: f.get(`op-color-${i}`) === 'b' ? 'b' : 'w', family });
      }
      const c = coach();
      c.manual = { level: String(f.get('level')), themes, openings, habits: f.getAll('habit'), playName: String(f.get('play') || '').trim() || 'rapid', at: Date.now(), ratings: (c.manual || {}).ratings };
      c.mode = 'manual';
      persist();
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (e.target.id !== 'coach-form') return;
    e.preventDefault();
    const username = document.getElementById('coach-user').value.trim();
    if (username) runAnalysis({ username });
  });

  app.addEventListener('change', (e) => {
    if (e.target.id === 'coach-csv' && e.target.files && e.target.files[0]) {
      const f = e.target.files[0];
      e.target.value = '';
      f.text().then(fromStatsFile).then(({ player, manual }) => {
        const c = coach();
        if (player) c.username = c.username || player;
        c.manual = manual;
        c.mode = 'manual';
        persist();
        render();
        window.scrollTo(0, 0);
      }).catch((err) => renderStart(err.message || "That file couldn't be read."));
      return;
    }
    if (e.target.id === 'coach-pgn' && e.target.files && e.target.files[0]) {
      const username = (document.getElementById('coach-user').value || '').trim();
      const f = e.target.files[0];
      e.target.value = '';
      if (!username) { renderStart('Type your username first, so My Coach knows which side was you.'); return; }
      runAnalysis({ username, file: f });
    }
    if (e.target.dataset && e.target.dataset.coach === 'tick') {
      const c = coach();
      const done = (c.done[e.target.dataset.wk || weekStart()] ||= {});
      if (e.target.checked) done[e.target.dataset.key] = true; else delete done[e.target.dataset.key];
      persist();
      render();
      const plan = document.getElementById('coach-plan');
      if (plan) plan.scrollIntoView({ block: 'start' });
    }
  });

  app.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-coach]');
    if (!el || el.disabled || el.dataset.coach === 'tick') return;
    const c = coach();
    const act = el.dataset.coach;
    if (act === 'leak-practise' || act === 'leak-add' || act === 'leak-mine') { el.disabled = true; fixLeak(Number(el.dataset.i), act.slice(5)); return; }
    if (act === 'goal-edit') { goalEditing = true; render('coach-goal'); return; }
    if (act === 'goal-cancel') { goalEditing = false; render('coach-goal'); return; }
    if (act === 'change') { c.report = null; c.mode = null; persist(); renderStart(); return; }
    if (act === 'manual-form') { if (c.manual && c.mode !== 'manual' && el.dataset.edit !== '1') { c.mode = 'manual'; persist(); render(); } else renderManualForm(); return; }
    if (act === 'manual-cancel') { render(); return; }
    if (act === 'mark-done') { (c.done[el.dataset.wk] ||= {})[el.dataset.key] = true; persist(); render(); return; }
    if (act === 'tpl-pgn') { download('book-moves-games-template.pgn', gameTemplate(), 'application/x-chess-pgn'); return; }
    if (act === 'tpl-csv') { download('book-moves-stats-template.csv', `\uFEFF${statsTemplate()}`, 'text/csv'); return; }
    if (act === 'use-report') { c.mode = null; persist(); render(); return; }
    if (act === 'copy-prompt') {
      const box = document.getElementById('claude-prompt');
      const done = () => { el.textContent = 'Copied'; setTimeout(() => { el.textContent = 'Copy prompt'; }, 2000); };
      const fallback = () => { box.select(); document.execCommand('copy'); done(); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(box.value).then(done, fallback);
      else fallback();
      return;
    }
    if (act === 'refresh') { runAnalysis({ username: c.username }); return; }
    if (act === 'update') { updateFromRecent(); return; }
    if (act === 'stop-update') { stopRequested = true; return; }
    if (act === 'build-rep') {
      el.disabled = true;
      try {
        const rep = await buildRepertoire(el.dataset.color, el.dataset.family);
        toast(`Added ${rep.name}: ${plural(R.stats(rep).positions, 'move')} to learn`);
        render();
      } catch (err) { toast(err.message); el.disabled = false; }
      return;
    }
    if (act === 'stop-scan') { stopRequested = true; el.disabled = true; return; }
    if (act === 'scan') {
      if (busy) return;
      const msg = document.getElementById('scan-msg');
      try {
        busy = true;
        el.disabled = true;
        if (!games) {
          if (c.report.source === 'pgn') throw new Error('Upload your PGN file again to scan it (games aren\'t kept between visits).');
          msg.textContent = 'Fetching your games…';
          ({ games } = await loadChessCom(c.username, (t) => { msg.textContent = t; }));
        }
        const choice = document.getElementById('scan-n').value;
        const recent = recentWindow(games).list; // the last 30 games or 30 days, whichever is more
        recent.forEach(parseGame);
        const unseen = recent.filter((g) => g.moves && g.moves.length && !isScanned(g));
        const pick = choice === 'losses' ? unseen.filter((g) => g.result === 'L') : choice === 'recent' ? unseen : unseen.slice(0, Number(choice));
        if (!pick.length) {
          busy = false;
          el.disabled = false;
          msg.textContent = `All ${choice === 'losses' ? 'your recent losses' : 'your recent games'} are already checked. Play some more, then come back.`;
          return;
        }
        stopRequested = false;
        const bar = document.getElementById('scan-progress');
        const stopBtn = app.querySelector('[data-coach="stop-scan"]');
        if (bar) bar.hidden = false;
        if (stopBtn) stopBtn.hidden = false;
        const t0 = Date.now();
        const keepStats = c.mistakeStats;
        const found = await scanMistakes(pick, (t, frac) => {
          msg.textContent = t;
          if (bar && frac !== undefined) {
            bar.value = frac;
            const left = frac > 0.02 ? Math.round(((Date.now() - t0) / frac) * (1 - frac) / 60000) : null;
            if (left !== null) msg.textContent = `${t} · about ${left < 1 ? 'less than a minute' : plural(left, 'minute')} left`;
          }
        });
        const scannedNow = c.mistakeStats.games;
        c.mistakeStats = addStats(keepStats, c.mistakeStats);
        const data = getData();
        const setId = `mistakes-${c.username.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        const have = new Map(data.myPuzzles.filter((p) => p.setId === setId).map((p) => [`${p.fen}|${p.line[0]}`, p]));
        let added = 0;
        for (const p of found) {
          const old = have.get(`${p.fen}|${p.line[0]}`);
          if (!old) { data.myPuzzles.push(p); added++; } else { if (p.played && !old.played) old.played = p.played; if (p.gameLine && !old.gameLine) old.gameLine = p.gameLine; } // for older puzzles
        }
        c.mistakesSet = setId;
        enrolMistakes(data);
        persist();
        busy = false;
        renderReport();
        const m2 = document.getElementById('scan-msg');
        if (m2) m2.textContent = `Found ${plural(found.length, 'mistake')} in ${plural(scannedNow, 'new game')}; ${plural(added, 'new puzzle')} added${added ? ', and they join your review, 5 a day' : ''}.${stopRequested ? ' (Stopped early.)' : ''}`;
        reveal('coach-mistakes');
      } catch (err) {
        busy = false;
        el.disabled = false;
        msg.textContent = err.message || "The scan couldn't finish.";
      }
    }
  });

  return { render, todayProgress, todayTasks, cleanup: () => { stopEngine(); } };
}
