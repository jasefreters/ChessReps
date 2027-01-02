import { tabbed } from './tabs.js';
// Tactical Weaknesses: puzzle sets grouped by the weakness they exploit, a
// puzzle player (hint, solution, retry), and a setup board for adding your
// own puzzles. Your own puzzles stay in this browser; they aren't published.

import { ownPuzzles } from './ownpuzzles.js';
import { lookLink, lookHref, threatsTo } from './look.js';
import { fillGameLines, numbered } from './gameline.js';
import { dailyDone } from './think.js';
import { Chess } from './chesslib.js';
import { Board } from './board.js';
import { PIECES } from './pieces.js';
import { play } from './sound.js';
import { readDocx, findPuzzles } from './docimport.js';
import { analyse, stop as stopEngine, whiteScore } from './engine.js';
import { logActivity, activityOn, logAttempt, logRating } from './activity.js';
import { dayKey } from './srs.js';
import { noteResult, dueIds, laterCount } from './review.js';
import { explainPuzzle } from './explain.js';

let setsPromise = null;
function loadSets() {
  if (!setsPromise) {
    setsPromise = fetch(new URL('../data/puzzles.json', import.meta.url))
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .catch((err) => {
        setsPromise = null;
        throw err;
      });
  }
  return setsPromise;
}

/** The weakness each puzzle exploits, revealed once the puzzle is finished. */
export const WEAKNESSES = {
  hanging: { name: 'Unprotected pieces', text: 'A piece nobody defends can simply be taken, or attacked with tempo.' },
  line: { name: 'Pieces on the same line', text: 'Pieces lined up on a rank, file or diagonal invite pins, skewers and discovered attacks.' },
  king: { name: 'Exposed king', text: 'A king with few defenders or no escape squares is open to checks and mating attacks.' },
  trapped: { name: 'Trapped pieces', text: 'A piece with no safe squares can be attacked and won.' },
  overload: { name: 'Overworked defenders', text: 'A defender with two jobs can be lured away from one of them.' },
  guard: { name: 'Removing the guard', text: 'Capture or chase away the piece that defends your target, then take the target.' },
  fork: { name: 'Double attacks', text: 'One move that attacks two targets at once, such as a fork by a knight, queen or pawn.' },
};

/** Every puzzle in one list, easiest first. Themes stay hidden so each puzzle is a mystery. */
/** Five levels of challenge, by Lichess puzzle rating. */
export const LEVELS = [
  { id: 'l1', name: 'Beginner', lo: 400, hi: 799 },
  { id: 'l2', name: 'Improving', lo: 800, hi: 1099 },
  { id: 'l3', name: 'Club', lo: 1100, hi: 1399 },
  { id: 'l4', name: 'Strong club', lo: 1400, hi: 1699 },
  { id: 'l5', name: 'Advanced', lo: 1700, hi: 2000 },
];

function levelPuzzles(sets, levelId) {
  const lv = LEVELS.find((l) => l.id === levelId);
  const all = mixed(sets);
  return lv ? all.filter((p) => p.rating >= lv.lo && p.rating <= lv.hi) : all;
}

function mixed(sets) {
  const seen = new Set();
  const all = [];
  for (const c of sets.categories) for (const p of c.puzzles) if (!seen.has(p.id)) { seen.add(p.id); all.push({ ...p, weakness: c.id }); }
  return all.sort((a, b) => a.rating - b.rating || (a.id < b.id ? -1 : 1));
}

const uciMove = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const colorName = (c) => (c === 'w' ? 'White' : 'Black');
const RANK = { shown: 0, helped: 1, clean: 2 };
/** Pause before the opponent answers a correct move: just long enough to see your move land. */
const REPLY_DELAY = 150;

function fromLichess(p, i, n) {
  const moves = p.moves.split(' ');
  return {
    id: p.id, title: `Puzzle ${i + 1} of ${n}`, meta: `Rated ${p.rating}`, rating: String(p.rating),
    fen: p.fen, lead: moves[0], line: moves.slice(1), url: `https://lichess.org/training/${p.id}`,
    weakness: p.weakness || null,
  };
}

function fromMine(p, i, n) {
  return {
    id: p.id, title: p.title || `Puzzle ${i + 1}`, fen: p.fen, lead: null, line: p.line,
    weakness: p.weakness || null, pattern: p.pattern || '', last: p.last || null, rating: p.elo || '',
    gameMove: gameMoveOf(p), setId: p.setId || null,
    meta: `${p.played ? `Played ${new Date(p.played).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · ` : ''}${p.elo ? `Rated ${p.elo} · ` : ''}${i + 1} of ${n}`,
  };
}

/** For a puzzle from your own games: the move you played there ({ from, to, san }), from the saved note. */
function gameMoveOf(p) {
  if (!/^mistakes-/.test(p.setId || '')) return null;
  const m = /^In the game you played (\S+) \(([^)]*)\)(?:; (\S+) keeps (.+))?/.exec(p.pattern || '');
  if (!m) return null;
  try {
    const mv = new Chess(p.fen).move(m[1]);
    return { from: mv.from, to: mv.to, san: mv.san, after: m[2], best: m[3] || '', keeps: m[4] || '' };
  } catch { return null; }
}

/** The game's error in words, e.g. "You played Nc3 (+0.3 after it). Qxf7# keeps winning." */
function gameErrorText(g) {
  const words = (v) => (v === 'winning' ? 'winning' : v === 'losing' ? 'losing' : v);
  return `You played ${g.san} (${words(g.after)} after it).${g.best ? ` ${g.best} keeps ${words(g.keeps)}.` : ''}`;
}

/** What to show once solved: the puzzle's own pattern name if it has one, else the weakness. */
function weaknessOf(p) {
  const w = WEAKNESSES[p.weakness];
  if (p.gameMove) return { name: gameErrorText(p.gameMove), text: '', game: true };
  if (p.pattern) return { name: p.pattern, text: w ? w.text : '' };
  return w ? { name: w.name, text: w.text } : null;
}

/** The solution in notation with real move numbers, e.g. "12... Bxd2+ 13. Bxd2 Qxg4". */
function solutionText(p) {
  const c = new Chess(p.fen);
  if (p.lead) c.move(uciMove(p.lead));
  let n = Number(c.fen().split(' ')[5]) || 1;
  const parts = [];
  p.line.forEach((u, i) => {
    const turn = c.turn();
    const mv = c.move(uciMove(u));
    if (turn === 'w') parts.push(`${n}. ${mv.san}`);
    else {
      parts.push(i === 0 ? `${n}... ${mv.san}` : mv.san);
      n++;
    }
  });
  return parts.join(' ');
}

export function createTactics(ctx) {
  const { app, getData, persist, toast, esc, plural, go, backupCard = () => '' } = ctx;
  let board = null;
  let s = null; // player or editor state

  function cleanup() {
    if (s && s.timer) clearTimeout(s.timer);
    if (s && s.evalTimer) clearTimeout(s.evalTimer);
    stopEngine();
    s = null;
    board = null;
  }

  function progressFor(ids) {
    const prog = getData().puzzleProgress;
    let solved = 0;
    let clean = 0;
    for (const id of ids) {
      if (prog[id]) solved++;
      if (prog[id] && prog[id].result === 'clean') clean++;
    }
    return { solved, clean };
  }

  // ------------------------------------------------------------ index

  function reviewHtml() {
    const due = dueIds(getData()).length;
    const later = laterCount(getData());
    if (due) return `<div class="status tone-ask review-due"><p class="status-title">${plural(due, 'missed puzzle')} to review</p>
      <p class="status-text">Puzzles you got wrong, back for another go.</p><p><a class="btn primary" href="#puzzles-review">Review now</a></p></div>`;
    return later ? `<p class="hint">${plural(later, 'missed puzzle')} will come back for review over the next week.</p>` : '';
  }

  async function renderIndex() {
    const mine = getData().myPuzzles;
    const mineProg = progressFor(mine.map((p) => p.id));
    app.innerHTML = `
    <section class="home">
      <div class="today tactics-hero">
        <div class="today-text">
          <p class="eyebrow">Tactical Weaknesses</p>
          <h1>Spot the weakness, then find the forcing move</h1>
          <p class="sub">Choose a level. There's no label telling you what to look for, just like in a real game. Find what's wrong in your opponent's position, then look for checks, captures and threats. Hint shows which piece to move; Solution plays out the answer.</p>
        </div>
      </div>
      ${backupCard()}
      ${reviewHtml()}
      <p class="row"><a class="btn small primary" href="#daily">Daily challenge${dailyDone(getData()) ? ' ✓' : ''}</a><a class="btn small" href="#quick">5-minute session</a><a class="btn small" href="#warmup">Pre-game warm-up</a><a class="btn small ghost" href="#progress">Your progress →</a></p>
      ${tabbed('tactics', [
        { id: 'levels', label: 'Levels', html: '<ul class="rep-list" id="tac-sets"><li class="empty">Loading puzzles…</li></ul><div id="tac-after"></div>' },
        { id: 'themes', label: 'Themes', html: '<div id="tac-themes"><p class="loading">Loading puzzles…</p></div>' },
        { id: 'woodpecker', label: 'Woodpecker', html: '<div id="tac-wp"><p class="loading">Loading puzzles…</p></div>' },
        { id: 'mine', label: `My puzzles${mine.length ? ` (${mine.length})` : ''}`, html: `
      <div class="section-head">
        <p class="hint">Puzzles you add are saved in this browser only and aren't published on the site, so this is the place for puzzles from your own books. They're included in your backup file.</p>
      </div>
      <div class="row">
        ${mine.length ? `<a class="btn primary" href="#puzzles-mine">Solve my puzzles</a>` : ''}
        <a class="btn ${mine.length ? '' : 'primary'}" href="#puzzle-new">Add a puzzle</a>
        <a class="btn" href="#puzzle-paste">Paste puzzles</a>
        <label class="btn file-btn">Import a file<input type="file" id="mp-import" accept=".docx,.txt,.pgn,.json" hidden></label>
        ${mine.length ? `<button class="btn ghost" type="button" data-tac="mp-export">Export</button>` : ''}
      </div>
      <label class="check-line"><input type="checkbox" id="mp-engine" ${engineCheckPref() ? 'checked' : ''}> Check solutions with Stockfish when importing (slower, leaves out solutions that aren't the best move)</label>
      <p class="hint">Import a file: a Word (.docx), text or PGN document with "Puzzle N", "FEN:", "Solution:" and optional "Pattern:" and last-move lines, or a file made with Export. Each document becomes its own set; puzzles whose position or solution can't be checked are left out.</p>
      ${mine.length ? `<p class="hint">${mine.length} added · ${mineProg.solved} solved</p>` : ''}
      <p class="form-msg" id="mp-msg" role="status"></p>
      ${s && s.report ? s.report : ''}
      ${setsHtml(mine)}
      ${mine.some((p) => !p.setId) ? `<ul class="my-puzzles">${mine.filter((p) => !p.setId).map((p) => `
        <li><span>${esc(p.title || 'Untitled puzzle')}</span>
          <button class="btn ghost small" type="button" data-tac="delete" data-id="${esc(p.id)}">${s && s.confirm === p.id ? 'Confirm delete' : 'Delete'}</button></li>`).join('')}
      </ul>` : ''}
` },
      ])}
    </section>`;

    const list = document.getElementById('tac-sets');
    try {
      const sets = await loadSets();
      if (document.getElementById('tac-sets') !== list) return;
      list.innerHTML = LEVELS.map((lv, i) => {
        const ps = levelPuzzles(sets, lv.id);
        if (!ps.length) return '';
        const pr = progressFor(ps.map((p) => p.id));
        const pct = Math.round((pr.solved / ps.length) * 100);
        const label = pr.solved ? (pr.solved < ps.length ? 'Continue' : 'Practise again') : 'Start';
        return `
        <li class="rep level-card">
          <div class="rep-main">
            <p class="level-pips" aria-hidden="true">${'●'.repeat(i + 1)}${'○'.repeat(LEVELS.length - i - 1)}</p>
            <h3><a href="#puzzles-${lv.id}">Level ${i + 1} · ${lv.name}</a></h3>
            <p class="meta"><span>Rated ${lv.lo}–${lv.hi}</span><span>${plural(ps.length, 'puzzle')}</span><span>${pr.solved} solved</span><span>${pr.clean} first try</span></p>
            <div class="bar" role="img" aria-label="${pct}% solved"><span style="width:${pct}%"></span></div>
          </div>
          <div class="rep-actions"><a class="btn ${pr.solved < ps.length ? 'primary' : ''}" href="#puzzles-${lv.id}">${label}</a></div>
        </li>`;
      }).join('');
      const all = mixed(sets);
      document.getElementById('tac-after').innerHTML = `<p class="hint credit">Puzzles from the <a href="https://database.lichess.org/#puzzles" target="_blank" rel="noopener">Lichess puzzle database</a> (public domain).</p>
      <p class="drills-pointer">Spot pins and forks against the clock, finish off winning positions and more: <a href="#drills">drills are on the Drills tab →</a></p>`;
      document.getElementById('tac-themes').innerHTML = `
      <p class="hint">To work on one pattern. These tell you the theme up front; the Levels keep it hidden, like a real game.</p>
      <ul class="theme-grid">${Object.entries(WEAKNESSES).map(([id, w]) => {
        const ps = all.filter((p) => p.weakness === id);
        if (!ps.length) return '';
        const pr = progressFor(ps.map((p) => p.id));
        return `<li><a class="theme-card" href="#puzzles-theme-${id}"><strong>${esc(w.name)}</strong><span class="hint">${plural(ps.length, 'puzzle')} · ${pr.solved} solved</span></a></li>`;
      }).join('')}</ul>`;
      document.getElementById('tac-wp').innerHTML = woodpeckerHtml(all);
    } catch {
      if (document.getElementById('tac-sets') === list) {
        list.innerHTML = "<li class=\"empty\">The puzzles couldn't be loaded. Check your connection and reload the page.</li>";
        const th = document.getElementById('tac-themes');
        if (th) th.innerHTML = "<p class=\"empty\">The puzzles couldn't be loaded. Check your connection and reload the page.</p>";
      }
    }
  }

  // ------------------------------------------------------------ player

  async function renderSet(setId) {
    const hash = location.hash;
    let puzzles;
    let name;
    let blurb = '';
    if (setId === 'review') {
      // Missed puzzles that are due again, from any set.
      const ids = dueIds(getData());
      const mine = new Map(getData().myPuzzles.map((p) => [p.id, p]));
      let lich = new Map();
      if (ids.some((id) => !mine.has(id))) {
        app.innerHTML = '<p class="loading">Loading puzzles…</p>';
        try { lich = new Map(mixed(await loadSets()).map((p) => [p.id, p])); } catch { lich = new Map(); }
        if (location.hash !== hash) return;
      }
      const found = ids.filter((id) => mine.has(id) || lich.has(id));
      puzzles = found.map((id, i) => (mine.has(id) ? fromMine(mine.get(id), i, found.length) : fromLichess(lich.get(id), i, found.length)));
      name = 'Review · puzzles you missed';
      blurb = 'Puzzles you got wrong come back 1, 3 and 7 days later. Solve one first try and it moves to the next gap; miss it and it starts again tomorrow.';
      if (!puzzles.length) { toast('No missed puzzles are due today.'); return go('tactics'); }
    } else if (/^own-[a-z]+(-l\d)?$/.test(setId)) {
      // Your uploaded puzzles on one theme (the Coach plan links here): unsolved first, near your level first.
      const [, th, lvId] = /^own-([a-z]+)(?:-(l\d))?$/.exec(setId);
      const mine = ownPuzzles(getData(), th, LEVELS.find((l) => l.id === lvId) || null);
      puzzles = mine.map((p, i) => fromMine(p, i, mine.length));
      const w = WEAKNESSES[th];
      name = `Your puzzles · ${w ? w.name : th}`;
      blurb = 'From the puzzles you uploaded, unsolved ones first.';
      if (!puzzles.length) { toast("You haven't uploaded any puzzles on this theme."); return go('tactics'); }
    } else if (/^wp-[a-z]+$/.test(setId)) {
      // Woodpecker: the same 20 puzzles on one theme, again and again, faster each cycle.
      app.innerHTML = '<p class="loading">Loading puzzles…</p>';
      let sets;
      try { sets = await loadSets(); } catch { app.innerHTML = "<p class=\"empty\">The puzzles couldn't be loaded. Check your connection and reload the page.</p>"; return; }
      if (location.hash !== hash) return;
      const th = setId.slice(3);
      const wp = woodpeckerSet(th, sets);
      if (!wp) { toast('There are no puzzles on that theme.'); return go('tactics'); }
      const byId = new Map(mixed(sets).map((p) => [p.id, p]));
      const ps = wp.ids.map((id) => byId.get(id)).filter(Boolean);
      puzzles = ps.map((p, i) => fromLichess(p, i, ps.length));
      const w = WEAKNESSES[th];
      name = `Woodpecker · ${w ? w.name : th}`;
      blurb = '';
    } else if (setId === 'mine' || setId.startsWith('set-')) {
      const sid = setId === 'mine' ? null : setId.slice(4);
      const mine = getData().myPuzzles.filter((p) => !sid || p.setId === sid);
      puzzles = mine.map((p, i) => fromMine(p, i, mine.length));
      name = sid ? (mine[0] && mine[0].set) || 'Puzzle set' : 'My puzzles';
    } else {
      app.innerHTML = '<p class="loading">Loading puzzles…</p>';
      let sets;
      try {
        sets = await loadSets();
      } catch {
        app.innerHTML = "<p class=\"empty\">The puzzles couldn't be loaded. Check your connection and reload the page.</p>";
        return;
      }
      if (location.hash !== hash) return;
      const theme = /^theme-([a-z]+)(?:-(l\d))?$/.exec(setId);
      if (theme) {
        // Theme practice: one weakness, easiest first, optionally kept to one level.
        const lv = LEVELS.find((l) => l.id === theme[2]);
        const ps = mixed(sets).filter((p) => p.weakness === theme[1] && (!lv || (p.rating >= lv.lo && p.rating <= lv.hi)));
        puzzles = ps.map((p, i) => fromLichess(p, i, ps.length));
        const w = WEAKNESSES[theme[1]];
        name = `Theme · ${w ? w.name : theme[1]}${lv ? ` · Level ${LEVELS.indexOf(lv) + 1}` : ''}`;
        blurb = w ? w.text : '';
      } else {
        const ps = levelPuzzles(sets, setId);
        puzzles = ps.map((p, i) => fromLichess(p, i, ps.length));
        const li = LEVELS.findIndex((l) => l.id === setId);
        name = li >= 0 ? `Level ${li + 1} · ${LEVELS[li].name}` : 'All levels';
      }
    }
    if (!puzzles.length) return go('tactics');

    app.innerHTML = `
    <section class="workspace">
      <div class="board-col">
        <div class="captures" id="cap-top" aria-label="Captured pieces"></div>
        <div id="board" class="board-host"></div>
        <div class="captures" id="cap-bottom" aria-label="Captured pieces"></div>
        <div id="evalbar" class="evalbar off">
          <div class="evalbar-track" aria-hidden="true"><span class="evalbar-white"></span></div>
          <p class="evalbar-text"><strong id="eval-score">…</strong> <span id="eval-best">Stockfish is thinking</span></p>
        </div>
      </div>
      <aside class="panel" id="pz-panel" aria-live="polite"></aside>
    </section>`;
    board = new Board(document.getElementById('board'), {
      canMove: (c) => Boolean(s && s.awaiting && c === s.userColor && !thinkLocked()),
      onMove: playerMove,
    });
    // The thinking routine's first step is a tap on the board: the piece in danger.
    const tapOrMove = board.onDown.bind(board);
    board.onDown = (e) => {
      if (thinkLocked() && s.think.step === 'threat' && !s.think.answered) {
        const sq = board.squareFromEvent(e);
        const pc = sq && s.chess.get(sq);
        if (pc && pc.color === s.userColor) { e.preventDefault(); routineAnswer(sq); }
        return;
      }
      tapOrMove(e);
    };
    const prog = getData().puzzleProgress;
    const wpTheme = /^wp-([a-z]+)$/.exec(setId);
    const wpCur = wpTheme && getData().woodpecker[wpTheme[1]].cur;
    const firstOpen = wpCur ? Math.max(0, puzzles.findIndex((p) => !wpCur.done[p.id])) : puzzles.findIndex((p) => !prog[p.id]);
    // Level and theme sets adjust to you: a little harder after a first-try solve, easier after a miss.
    const adaptive = /^(l\d|theme-)/.test(setId) && puzzles.every((p) => Number(p.rating));
    const ratings = puzzles.map((p) => Number(p.rating));
    const saved = (getData().puzzleTargets || {})[setId];
    s = {
      kind: 'player', setId, name, blurb, puzzles, i: firstOpen < 0 ? 0 : firstOpen, timer: null, engineUser: false, engineOn: false,
      adaptive, wp: wpTheme ? wpTheme[1] : null, lo: Math.min(...ratings), hi: Math.max(...ratings), history: [],
      sess: { n: 0, clean: 0, run: 0, best: 0, missed: {}, back: 0 },
    };
    if (adaptive) {
      s.target = saved || ratings[s.i];
      if (saved) s.i = closestOpen(-1);
    }
    startPuzzle();
  }

  function startPuzzle() {
    clearTimeout(s.timer);
    const p = s.puzzles[s.i];
    Object.assign(s, {
      p, chess: new Chess(p.fen), idx: 0, mistakes: 0, hinted: false, hintShown: false, gameShown: false, replay: null, shown: false,
      done: false, awaiting: false, played: [], lastMove: null, confirmRemove: false,
      engineOn: s.engineUser, evalFen: null, free: false, thinking: false,
      think: getData().settings.thinkFirst ? newRoutine() : null,
      started: Date.now(),
    });
    showEvalBar();
    s.userColor = p.lead ? (s.chess.turn() === 'w' ? 'b' : 'w') : s.chess.turn();
    board.marks = {};
    board.setArrows([]);
    board.setOrientation(s.userColor);
    board.setGame(s.chess, !p.lead && p.last ? [p.last.slice(0, 2), p.last.slice(2, 4)] : null);
    if (p.lead) {
      setStatus('Watch your opponent\'s move', '', 'wait');
      s.timer = setTimeout(() => {
        const mv = s.chess.move(uciMove(p.lead));
        s.lastMove = [mv.from, mv.to];
        board.setGame(s.chess, s.lastMove);
        s.awaiting = true;
        setStatus(`${colorName(s.userColor)} to move`, `Your opponent played ${mv.san}. Find the best move.`, 'ask');
      }, 700);
    } else {
      s.awaiting = true;
      setStatus(`${colorName(s.userColor)} to move`, 'Find the best move.', 'ask');
    }
    dateSoon();
  }

  function playerMove(m) {
    if (!s || s.kind !== 'player' || !s.awaiting) return false;
    if (s.free) return freeMove(m);
    if (s.gameShown) { s.gameShown = false; board.setArrows([]); }
    const test = new Chess(s.chess.fen());
    let mv;
    try {
      mv = test.move(m);
    } catch {
      return false;
    }
    const uci = mv.from + mv.to + (mv.promotion || '');
    const last = s.idx === s.p.line.length - 1;
    if (uci !== s.p.line[s.idx] && !(last && test.isCheckmate())) {
      s.mistakes++;
      board.mark(mv.to, 'bad', 700);
      const g = s.idx === 0 && s.p.gameMove;
      if (g && g.from === mv.from && g.to === mv.to) setStatus('The same move as in your game', `You played ${g.san} here in your game, and it left you at ${g.after}. There's a better move: try again.`, 'bad');
      else setStatus(`${mv.san} isn't it`, 'Try again, or use Hint or Solution.', 'bad');
      return false;
    }
    s.chess.move(m);
    s.played.push(mv.san);
    s.idx++;
    s.lastMove = [mv.from, mv.to];
    s.awaiting = false;
    board.marks = {};
    board.setGame(s.chess, s.lastMove);
    board.mark(mv.to, 'good', 600);
    if (s.idx >= s.p.line.length) {
      solved();
      return true;
    }
    setStatus('Correct', `${mv.san}. Keep going.`, 'good');
    s.timer = setTimeout(() => {
      if (!s || s.kind !== 'player') return;
      const r = s.chess.move(uciMove(s.p.line[s.idx]));
      s.played.push(r.san);
      s.idx++;
      s.lastMove = [r.from, r.to];
      board.setGame(s.chess, s.lastMove);
      if (s.idx >= s.p.line.length) return solved();
      s.awaiting = true;
      setStatus('Correct', `Your opponent replied ${r.san}. Find the next move.`, 'ask');
    }, REPLY_DELAY);
    return true;
  }

  function record(result) {
    const data = getData();
    const prev = data.puzzleProgress[s.p.id];
    if (!prev || RANK[result] > RANK[prev.result]) data.puzzleProgress[s.p.id] = { result, at: Date.now() };
    if (result !== 'shown') logActivity(data, `puzzles:${s.setId}`, 'puzzles:any');
    const wasDue = Boolean(data.puzzleReview && data.puzzleReview[s.p.id]);
    noteResult(data, s.p.id, result);
    if (result !== 'clean' && !wasDue) s.sess.back++;
    if (!s.again) logAttempt(data, s.p.weakness, result === 'clean');
    if (s.adaptive && !s.again) {
      s.target = Math.max(s.lo, Math.min(s.hi, s.target + { clean: 30, helped: -30, shown: -50 }[result]));
      (data.puzzleTargets ||= {})[s.setId] = s.target;
      if (/^l\d$/.test(s.setId)) logRating(data, s.target);
    }
    persist();
  }

  function solved() {
    s.done = true;
    s.awaiting = false;
    board.setArrows([]);
    const result = s.shown ? 'shown' : s.mistakes || s.hinted ? 'helped' : 'clean';
    record(result);
    if (result !== 'shown') play('success');
    // Turn the analysis bar on once the puzzle is finished.
    if (!s.engineOn) { s.engineOn = true; showEvalBar(); }
    s.why = result === 'clean' ? '' : explainPuzzle(s.p);
    const ss = s.again ? { n: 1, missed: {} } : s.sess; // a retry doesn't count twice
    ss.n++;
    if (result === 'clean') { ss.clean++; ss.run++; ss.best = Math.max(ss.best, ss.run); } else {
      ss.run = 0;
      const w = weaknessOf(s.p);
      if (w) ss.missed[w.name] = (ss.missed[w.name] || 0) + 1;
    }
    const title = { clean: 'Solved first try', helped: 'Solved', shown: 'Solution' }[result];
    setStatus(title, solutionText(s.p), result === 'shown' ? 'done' : 'good');
    if (s.wp) { if (woodpeckerSolved(result)) return; }
    if (ss.n % 10 === 0) { const me = s; setTimeout(() => { if (s === me && s.done) showSummary(); }, 900); }
  }

  /** The position the solver faces: after the opponent's lead-in move, if there is one. */
  function solverFen(p) {
    try {
      const c = new Chess(p.fen);
      if (p.lead) c.move({ from: p.lead.slice(0, 2), to: p.lead.slice(2, 4), promotion: p.lead[4] });
      return c.fen();
    } catch { return p.fen; }
  }

  /** The unattempted puzzle nearest your current target rating (not the one on the board). */
  function closestOpen(skip) {
    const prog = getData().puzzleProgress;
    let best = -1;
    let gap = Infinity;
    s.puzzles.forEach((p, i) => {
      if (i === skip || prog[p.id]) return;
      const g = Math.abs(Number(p.rating) - s.target);
      if (g < gap) { gap = g; best = i; }
    });
    return best < 0 ? (skip + 1) % s.puzzles.length : best;
  }

  function goNext() {
    s.again = false;
    s.history.push(s.i);
    const w = s.wp && getData().woodpecker[s.wp];
    const open = w ? s.puzzles.map((_, k) => (s.i + 1 + k) % s.puzzles.length).find((k) => !w.cur.done[s.puzzles[k].id]) : undefined;
    s.i = open !== undefined ? open : s.adaptive && s.done ? closestOpen(s.i) : (s.i + 1) % s.puzzles.length;
    startPuzzle();
  }

  function goPrev() {
    s.again = false;
    s.i = s.history.length ? s.history.pop() : (s.i - 1 + s.puzzles.length) % s.puzzles.length;
    startPuzzle();
  }

  /** Every 10 puzzles: how it went, then back to the plan or keep going. */
  function showSummary() {
    const ss = s.sess;
    const g = planGoal();
    const met = g && g.have >= g.need;
    const missed = Object.entries(ss.missed).sort((a, b) => b[1] - a[1])[0];
    const d = document.createElement('dialog');
    d.className = 'summary';
    d.setAttribute('aria-labelledby', 'sum-title');
    d.innerHTML = `
      <h2 id="sum-title">${plural(ss.n, 'puzzle')} done</h2>
      <dl class="sum-stats">
        <div><dt>First try</dt><dd>${ss.clean} of ${ss.n}</dd></div>
        <div><dt>Best run</dt><dd>${ss.best} in a row</dd></div>
      </dl>
      ${missed ? `<p>Most missed: <strong>${esc(missed[0])}</strong> (${missed[1]}).</p>` : '<p>Nothing missed. Well played.</p>'}
      ${ss.back ? `<p class="hint">${plural(ss.back, 'puzzle')} you missed will come back tomorrow for review.</p>` : ''}
      <div class="row">
        ${met ? '<a class="btn primary" href="#coach" data-tac="sum-close">Back to My Coach →</a><button class="btn" type="button" data-tac="sum-close">Keep going</button>'
          : '<button class="btn primary" type="button" data-tac="sum-close">Keep going</button><a class="btn ghost" href="#progress" data-tac="sum-close">See your progress</a>'}
      </div>`;
    app.appendChild(d);
    d.addEventListener('close', () => d.remove());
    d.showModal();
  }

  function hint() {
    if (!s.awaiting) return;
    s.hinted = true;
    s.hintShown = true;
    board.mark(s.p.line[s.idx].slice(0, 2), 'hint');
    setStatus('Hint', 'Move the highlighted piece.', 'ask');
  }

  /** Show the move you played in the game (counts as a hint). */
  function gameMove() {
    const g = s.p.gameMove;
    if (!g || !s.awaiting || s.idx !== 0) return;
    s.hinted = true;
    s.gameShown = true;
    board.setArrows([{ from: g.from, to: g.to, kind: 'alt' }]);
    setStatus('Your move in the game', `You played ${g.san} here (the grey arrow). Find a better move.`, 'ask');
  }

  function showSolution() {
    if (s.done || (!s.awaiting && s.idx === 0 && s.p.lead)) return;
    s.shown = true;
    s.awaiting = false;
    clearTimeout(s.timer);
    setStatus('Solution', solutionText(s.p), 'done');
    const stepMove = () => {
      if (!s || s.kind !== 'player') return;
      if (s.idx >= s.p.line.length) return solved();
      const u = s.p.line[s.idx];
      board.marks = {};
      board.setArrows([{ from: u.slice(0, 2), to: u.slice(2, 4), kind: 'answer' }]);
      s.timer = setTimeout(() => {
        if (!s || s.kind !== 'player') return;
        const mv = s.chess.move(uciMove(u));
        s.played.push(mv.san);
        s.idx++;
        s.lastMove = [mv.from, mv.to];
        board.setArrows([]);
        board.setGame(s.chess, s.lastMove);
        renderPanel();
        s.timer = setTimeout(stepMove, 600);
      }, 700);
    };
    stepMove();
  }

  function setStatus(title, text, tone) {
    s.status = { title, text, tone };
    renderPanel();
  }

  // ------------------------------------------------------------ analysis bar

  function showEvalBar() {
    const bar = document.getElementById('evalbar');
    if (!bar || !s) return;
    bar.classList.toggle('off', !s.engineOn); // keeps its space, so the board never moves
    if (!s.engineOn) { stopEngine(); s.evalFen = null; }
  }

  function evalSoon() {
    document.getElementById('evalbar')?.classList.toggle('replaying', Boolean(s && s.replay));
    if (!s || s.kind !== 'player' || !s.engineOn || s.thinking || s.replay) return;
    const fen = s.chess.fen();
    if (fen === s.evalFen) return;
    s.evalFen = fen;
    clearTimeout(s.evalTimer);
    s.evalTimer = setTimeout(() => runEval(fen), 150);
  }

  function runEval(fen) {
    const token = (s.evalToken = (s.evalToken || 0) + 1);
    const turn = fen.split(' ')[1];
    const scoreEl = document.getElementById('eval-score');
    const bestEl = document.getElementById('eval-best');
    const fill = document.querySelector('.evalbar-white');
    const show = (info) => {
      if (!s || s.evalToken !== token || !scoreEl) return;
      const w = whiteScore(info, turn);
      const mate = info.mate !== null && info.mate !== undefined;
      const pct = mate ? (w > 0 ? 100 : 0) : 100 / (1 + Math.exp(-w / 250));
      fill.style.width = `${pct.toFixed(1)}%`;
      scoreEl.textContent = mate ? `${w > 0 ? '' : '-'}M${Math.abs(info.mate)}` : `${w > 0 ? '+' : ''}${(w / 100).toFixed(1)}`;
      let best = '';
      try {
        const u = info.pv && info.pv[0];
        if (u) best = new Chess(fen).move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san;
      } catch { /* position changed */ }
      bestEl.textContent = best ? `Best: ${best} · depth ${info.depth}` : `depth ${info.depth || 0}`;
    };
    stopEngine();
    if (new Chess(fen).isGameOver()) {
      scoreEl.textContent = new Chess(fen).isCheckmate() ? '#' : '½';
      bestEl.textContent = new Chess(fen).isCheckmate() ? 'Checkmate' : 'Game over';
      fill.style.width = new Chess(fen).isCheckmate() ? (turn === 'w' ? '0%' : '100%') : '50%';
      return;
    }
    scoreEl.textContent = '…';
    bestEl.textContent = 'Stockfish is thinking';
    analyse(fen, { movetime: 1500, onInfo: show }).then(show).catch(() => {
      if (s && s.evalToken === token && bestEl) bestEl.textContent = "The engine couldn't start on this device.";
    });
  }

  // ------------------------------------------------------------ play on against Stockfish

  function playOn() {
    if (!s.done) return;
    s.free = true;
    s.freeStart = s.played.length; // Back never goes before the solved position
    s.engineOn = true;
    showEvalBar();
    s.status = { title: 'Playing on', text: '', tone: 'ask' };
    if (s.chess.turn() === s.userColor) {
      s.awaiting = true;
      s.status.text = 'Your move. Stockfish will answer with its best move.';
      renderPanel();
    } else {
      engineReply();
    }
  }

  function gameOverText() {
    const c = s.chess;
    if (c.isCheckmate()) return c.turn() === s.userColor ? 'Checkmate. Stockfish wins.' : 'Checkmate. You win!';
    if (c.isStalemate()) return 'Stalemate. Draw.';
    if (c.isThreefoldRepetition()) return 'Draw by repetition.';
    if (c.isInsufficientMaterial()) return 'Draw: not enough material to mate.';
    if (c.isDraw()) return 'Draw.';
    return '';
  }

  function freeMove(m) {
    let mv;
    try { mv = s.chess.move(m); } catch { return false; }
    s.played.push(mv.san);
    s.lastMove = [mv.from, mv.to];
    s.awaiting = false;
    board.marks = {};
    board.setGame(s.chess, s.lastMove);
    const over = gameOverText();
    if (over) {
      s.status = { title: 'Game over', text: over, tone: s.chess.isCheckmate() ? 'good' : 'done' };
      if (s.chess.isCheckmate()) play('success');
      renderPanel();
      return true;
    }
    engineReply();
    return true;
  }

  /** Take back your last move (and Stockfish's reply), so it's your turn again. */
  function takeBack() {
    if (!s.free) return;
    s.replyToken = (s.replyToken || 0) + 1; // ignore a reply that's still being worked out
    s.thinking = false;
    stopEngine();
    let n = s.chess.turn() === s.userColor ? 2 : 1;
    n = Math.min(n, s.played.length - s.freeStart);
    for (let i = 0; i < n; i++) { s.chess.undo(); s.played.pop(); }
    if (s.chess.turn() !== s.userColor && s.played.length > s.freeStart) { s.chess.undo(); s.played.pop(); }
    const h = s.chess.history({ verbose: true });
    const lm = h[h.length - 1];
    s.lastMove = lm ? [lm.from, lm.to] : s.lastMove;
    board.marks = {};
    board.setGame(s.chess, s.lastMove);
    s.evalFen = null;
    if (s.chess.turn() === s.userColor) {
      s.awaiting = true;
      s.status = { title: 'Your move', text: 'Move taken back.', tone: 'ask' };
      renderPanel();
    } else {
      engineReply();
    }
  }

  function engineReply() {
    const me = s;
    const token = (s.replyToken = (s.replyToken || 0) + 1);
    s.thinking = true;
    s.awaiting = false;
    s.status = { title: 'Playing on', text: 'Stockfish is thinking…', tone: 'wait' };
    renderPanel();
    clearTimeout(s.evalTimer);
    stopEngine();
    analyse(s.chess.fen(), { movetime: 700 }).then((r) => {
      if (s !== me || !s.free || s.replyToken !== token) return;
      s.thinking = false;
      const u = r.best;
      let mv = null;
      try { mv = s.chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { mv = null; }
      if (mv) {
        s.played.push(mv.san);
        s.lastMove = [mv.from, mv.to];
        board.setGame(s.chess, s.lastMove);
      }
      const over = gameOverText();
      if (over) {
        s.status = { title: 'Game over', text: over, tone: 'done' };
      } else {
        s.awaiting = true;
        s.status = { title: 'Your move', text: mv ? `Stockfish played ${mv.san}.` : 'Your move.', tone: 'ask' };
      }
      renderPanel();
    }).catch(() => {
      if (s !== me) return;
      s.thinking = false;
      s.status = { title: 'Engine unavailable', text: "Stockfish couldn't start on this device.", tone: 'bad' };
      renderPanel();
    });
  }

  // ------------------------------------------------------------ captured pieces (chess.com style)

  const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };

  function renderCaptures() {
    const top = document.getElementById('cap-top');
    const bottom = document.getElementById('cap-bottom');
    if (!top || !bottom || !s || !s.chess) return;
    const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    for (const row of s.chess.board()) for (const x of row) if (x && x.type !== 'k') count[x.color][x.type]++;
    // Pieces of each colour missing from the board (promotions count as extra pieces, so clamp at 0).
    const missing = (col) => {
      const out = [];
      for (const t of ['p', 'n', 'b', 'r', 'q']) for (let i = 0; i < Math.max(0, START[t] - count[col][t]); i++) out.push(t);
      return out;
    };
    const material = (col) => Object.entries(count[col]).reduce((a, [t, n]) => a + VALUE[t] * n, 0);
    const me = s.userColor;
    const them = me === 'w' ? 'b' : 'w';
    const diff = material(me) - material(them);
    const row = (capturedColour, lead) => {
      const pieces = missing(capturedColour);
      const groups = ['p', 'n', 'b', 'r', 'q'].map((t) => pieces.filter((x) => x === t)).filter((g) => g.length);
      const html = groups.map((g) => `<span class="cap-group">${g.map((t) => `<span class="cap-piece" style="background-image:url(&quot;${PIECES[capturedColour + t.toUpperCase()]}&quot;)"></span>`).join('')}</span>`).join('');
      return `${html}${lead > 0 ? `<span class="cap-lead">+${lead}</span>` : ''}`;
    };
    // Top: your pieces the opponent has taken. Bottom: the opponent's pieces you've taken.
    top.innerHTML = row(me, -diff);
    bottom.innerHTML = row(them, diff);
  }

  // Think first: before the first move, tick off checks, captures and threats (both sides). Off by default.
  // ------------------------------------------------------------ thinking routine
  // Before the first move: their threats (tap the piece in danger), then how many checks and
  // captures you have. Each answer is checked, so it's a habit you practise, not a box you tick.
  const newRoutine = () => ({ step: 'threat', answered: false, pick: null });
  function thinkLocked() {
    return Boolean(s && s.think && s.awaiting && s.idx === 0 && !s.done && !s.free);
  }
  function routineFacts() {
    if (!s.rf || s.rf.fen !== s.chess.fen()) {
      const moves = s.chess.moves({ verbose: true });
      s.rf = {
        fen: s.chess.fen(),
        threats: s.chess.inCheck() ? [] : threatsTo(s.chess.fen(), Chess),
        checks: moves.filter((m) => /[+#]/.test(m.san)),
        captures: moves.filter((m) => m.captured),
      };
    }
    return s.rf;
  }
  const countLabel = (n) => (n >= 3 ? '3 or more' : String(n));
  function routineAnswer(v) {
    if (!thinkLocked() || s.think.answered) return;
    const f = routineFacts();
    const t = s.think;
    t.pick = v;
    t.answered = true;
    if (t.step === 'threat') {
      const hit = f.threats.find((x) => x.to === v);
      t.ok = v === 'none' ? !f.threats.length : Boolean(hit);
      board.setArrows(f.threats.slice(0, 3).map((x) => ({ from: x.from, to: x.to, kind: 'answer' })));
    } else {
      const list = t.step === 'checks' ? f.checks : f.captures;
      t.ok = Math.min(3, list.length) === Number(v);
      board.setArrows(list.slice(0, 6).map((m) => ({ from: m.from, to: m.to, kind: t.step === 'checks' ? 'main' : 'alt' })));
    }
    if (t.ok) play('success');
    renderPanel();
  }
  function routineNext() {
    if (!thinkLocked()) return;
    board.setArrows([]);
    const next = { threat: 'checks', checks: 'captures' }[s.think.step];
    if (next) { s.think = { step: next, answered: false, pick: null }; renderPanel(); return; }
    s.think = null;
    setStatus(`${colorName(s.userColor)} to move`, "Pick your move. Before you play it, ask what their best reply is.", 'ask');
  }
  function routineHtml(count) {
    const t = s.think;
    const f = routineFacts();
    const opp = colorName(s.userColor === 'w' ? 'b' : 'w');
    const step = { threat: 1, checks: 2, captures: 3 }[t.step];
    const head = (title, text, tone = 'ask') => `<div class="status tone-${tone}"><p class="status-title">${title}<span class="dock-count">Step ${step} of 3 · ${count}</span></p>${text ? `<p class="status-text">${text}</p>` : ''}</div>`;
    const btn = (v, label, cls = '') => `<button class="btn ${cls}" type="button" data-tac="rt" data-v="${v}">${label}</button>`;
    const next = `<div class="row dock-actions"><button class="btn primary" type="button" data-tac="rt-next">${step < 3 ? 'Next →' : 'Now find the move →'}</button></div>`;
    if (t.step === 'threat') {
      if (!t.answered) return head(`What is ${opp} threatening?`, "Tap the piece of yours that's in danger.") + `<div class="row dock-actions">${btn('none', 'Nothing is in danger')}</div>`;
      const d = f.threats;
      const say = d.length ? `${opp} threatens ${esc(d[0].san)}, winning the ${PNAME[d[0].captured]} on ${d[0].to}${d.length > 1 ? `. Also: ${d.slice(1, 3).map((x) => esc(x.san)).join(', ')}` : ''}.` : `${opp} can't win anything right now.`;
      return head(t.ok ? (d.length ? 'Spotted it' : 'Right: nothing is in danger') : (d.length ? 'Not quite' : 'Nothing is in danger'), say, t.ok ? 'good' : 'bad') + next;
    }
    const list = t.step === 'checks' ? f.checks : f.captures;
    const word = t.step === 'checks' ? 'checks' : 'captures';
    if (!t.answered) return head(`How many ${word} do you have?`, t.step === 'checks' ? 'Count every move that gives check, even ones that look silly.' : 'Count every move that takes something, even ones that look silly.')
      + `<div class="row dock-actions">${[0, 1, 2, 3].map((n) => btn(n, countLabel(n))).join('')}</div>`;
    const sans = list.map((m) => m.san);
    const say = list.length ? `${list.length === 1 ? 'One' : list.length}: ${esc(sans.slice(0, 6).join(', '))}${sans.length > 6 ? '…' : ''}.` : `None here.`;
    return head(t.ok ? 'Right' : `It's ${countLabel(list.length)}`, say, t.ok ? 'good' : 'bad') + next;
  }
  const PNAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

  // ------------------------------------------------------------ Woodpecker cycles
  // Pick a theme: the same 20 puzzles come back cycle after cycle. The aim is to solve them all
  // first try in half the time of the cycle before, until the pattern is automatic.
  const WP_SIZE = 20;
  const WP_CAP = 5 * 60 * 1000; // a puzzle left open counts for 5 minutes at most

  /** The saved Woodpecker set for a theme, made on first use from puzzles near your level. */
  function woodpeckerSet(th, sets) {
    const data = getData();
    data.woodpecker ||= {};
    if (data.woodpecker[th]) return data.woodpecker[th];
    const ps = mixed(sets).filter((p) => p.weakness === th && Number(p.rating));
    if (!ps.length) return null;
    const targets = Object.values(data.puzzleTargets || {}).map(Number).filter(Boolean);
    const level = targets.length ? targets.reduce((a, b) => a + b, 0) / targets.length : 1100;
    // A little below your level: the point is speed and recognition, not struggle.
    const aim = level - 150;
    const picked = [...ps].sort((a, b) => Math.abs(a.rating - aim) - Math.abs(b.rating - aim)).slice(0, WP_SIZE).sort((a, b) => a.rating - b.rating);
    data.woodpecker[th] = { ids: picked.map((p) => p.id), made: Date.now(), cycles: [], cur: { done: {}, ms: 0, clean: 0 } };
    persist();
    return data.woodpecker[th];
  }
  const mins = (ms) => { const t = Math.round(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
  function wpGoal(w) {
    const last = w.cycles[w.cycles.length - 1];
    return last ? Math.max(last.ms / 2, w.ids.length * 10000) : null; // half the last cycle, but not under 10 seconds a puzzle
  }
  /** Count a solve towards the cycle. Returns true when it finished the cycle (and showed the result). */
  function woodpeckerSolved(result) {
    const data = getData();
    const w = data.woodpecker && data.woodpecker[s.wp];
    if (!w || s.again || w.cur.done[s.p.id]) return false;
    w.cur.done[s.p.id] = result;
    w.cur.ms += Math.min(WP_CAP, Date.now() - s.started);
    if (result === 'clean') w.cur.clean++;
    if (Object.keys(w.cur.done).length < w.ids.length) { persist(); renderPanel(); return false; }
    const prev = w.cycles[w.cycles.length - 1];
    const goal = wpGoal(w);
    w.cycles.push({ ms: w.cur.ms, clean: w.cur.clean, n: w.ids.length, at: Date.now() });
    const c = w.cycles[w.cycles.length - 1];
    w.cur = { done: {}, ms: 0, clean: 0 };
    persist();
    play('success');
    const n = w.cycles.length;
    const beat = goal && c.ms <= goal;
    setStatus(`Cycle ${n} done in ${mins(c.ms)}`,
      `${c.clean} of ${c.n} first try${prev ? `. Cycle ${n - 1} took ${mins(prev.ms)}${beat ? ': you halved it' : ''}` : ''}. Next cycle: aim for ${mins(wpGoal(w))}, all first try. A day's rest between cycles helps it stick.`, 'good');
    renderPanel();
    return true;
  }
  function wpMeta() {
    const w = getData().woodpecker && getData().woodpecker[s.wp];
    if (!w) return '';
    const done = Object.keys(w.cur.done).length;
    const goal = wpGoal(w);
    return `<span>Cycle ${w.cycles.length + 1} · ${done} of ${w.ids.length}</span><span>${mins(w.cur.ms)} so far${goal ? ` · aim ${mins(goal)}` : ''}</span>`;
  }
  function woodpeckerHtml(all) {
    const wps = getData().woodpecker || {};
    return `
      <p class="hint">The Woodpecker method: the same 20 puzzles on one theme, solved again and again. Each cycle, aim for all first try in half the time, until you see the pattern at a glance. Puzzles are a little below your level on purpose.</p>
      <ul class="theme-grid">${Object.entries(WEAKNESSES).map(([id, w]) => {
        if (!all.some((p) => p.weakness === id)) return '';
        const wp = wps[id];
        const last = wp && wp.cycles[wp.cycles.length - 1];
        const done = wp ? Object.keys(wp.cur.done).length : 0;
        const line = !wp ? 'Not started' : `Cycle ${wp.cycles.length + 1}${done ? ` · ${done} of ${wp.ids.length}` : ''}${last ? ` · last ${mins(last.ms)}, ${last.clean}/${last.n} first try` : ''}`;
        return `<li><a class="theme-card" href="#puzzles-wp-${id}"><strong>${esc(w.name)}</strong><span class="hint">${line}</span></a></li>`;
      }).join('')}</ul>`;
  }

  /** Today's Coach goal for this set, if the plan has one: { have, need }. */
  function planGoal() {
    const data = getData();
    const g = data.coach && data.coach.todayGoals;
    const today = dayKey(Date.now());
    const key = `puzzles:${s.setId}`;
    if (!g || g.date !== today || !g.goals || !g.goals[key]) return null;
    return { have: activityOn(data, today)[key] || 0, need: g.goals[key] };
  }

  /** After a puzzle: one big Next button (or Back to My Coach once today's goal is met), the rest small. */
  // ------------------------------------------------------------ how your game went on

  /** The saved puzzle behind the one on screen (the copy in your saved data). */
  const stored = () => getData().myPuzzles.find((x) => x.id === s.p.id);

  const dated = (p) => `Played ${new Date(p.played).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · `;

  /** Fetch the games behind a set of game puzzles from chess.com, once, to save their moves and dates. */
  const fetching = new Map();
  function fetchGames(setId) {
    if (!fetching.has(setId)) {
      const slug = setId.replace(/^mistakes-/, '');
      const c = getData().coach || {};
      const user = c.username && c.username.toLowerCase().replace(/[^a-z0-9]+/g, '-') === slug ? c.username : slug;
      fetching.set(setId, fillGameLines(getData().myPuzzles.filter((x) => x.setId === setId), user)
        .then((n) => { if (n) persist(); })
        .catch(() => fetching.delete(setId))); // try again next time
    }
    return fetching.get(setId);
  }

  /** Older game puzzles have no date saved: fetch it quietly and show it when it comes. */
  function dateSoon() {
    const p = s.p && s.p.gameMove && stored();
    if (!p || p.played || p.gameLine || p.gameMissing) return;
    const id = p.id;
    fetchGames(p.setId).then(() => {
      const q = stored();
      if (!s || s.p.id !== id || !q || !q.played || /^Played /.test(s.p.meta)) return;
      s.p.meta = dated(q) + s.p.meta;
      if (!s.replay) renderPanel();
    });
  }

  async function startReplay() {
    let p = stored();
    if (!p) return;
    if (!p.gameLine) {
      s.replay = { loading: true, moves: [], i: 0 };
      renderPanel();
      await fetchGames(p.setId);
      if (!s || !s.replay) return;
      p = stored();
      if (!p || !p.gameLine) { s.replay = null; setStatus("Couldn't find the game", "The game's moves couldn't be loaded from chess.com. Check your connection, or try again later.", 'bad'); return; }
    }
    if (p.played && !/^Played /.test(s.p.meta)) s.p.meta = dated(p) + s.p.meta;
    s.replay = { moves: p.gameLine, i: 0 };
    replayShow();
  }

  function replayShow() {
    const r = s.replay;
    const c = new Chess(s.p.fen);
    let last = null;
    for (const m of r.moves.slice(0, r.i)) { const mv = c.move(m); last = [mv.from, mv.to]; }
    board.setArrows([]);
    board.marks = {};
    board.setGame(c, last);
    renderPanel();
  }

  function replayDock() {
    const r = s.replay;
    if (r.loading) return '<div class="status tone-ask"><p class="status-title">Your game</p><p class="status-text"><span class="spinner" aria-hidden="true"></span> Loading the game from chess.com…</p></div>';
    const now = r.i ? numbered(s.p.fen, r.moves.slice(0, r.i), r.i - 1) : '';
    const next = numbered(s.p.fen, r.moves.slice(0, r.i + 4), r.i);
    const title = r.i === 0 ? 'Your game: the position' : r.i === 1 ? `You played ${now}` : `In your game: ${now}`;
    const text = r.i >= r.moves.length ? (r.moves.length >= 40 ? 'That is 20 moves on from the puzzle.' : 'The game ended here.') : `Next: ${next}${r.moves.length - r.i > 4 ? ' …' : ''}`;
    return `<div class="status tone-ask"><p class="status-title">${esc(title)}<span class="dock-count">${r.i}/${r.moves.length}</span></p><p class="status-text">${esc(text)}</p></div>
      <div class="row dock-actions">
        <button class="btn" type="button" data-tac="rp-prev" ${r.i ? '' : 'disabled'}>← Back</button>
        <button class="btn primary" type="button" data-tac="rp-next" ${r.i < r.moves.length ? '' : 'disabled'}>Next move →</button>
        <button class="btn ghost" type="button" data-tac="rp-exit">Back to the puzzle</button>
      </div>`;
  }

  function doneActions() {
    const n = s.puzzles.length;
    const g = planGoal();
    const met = g && g.have >= g.need;
    const next = `<button class="btn ${met ? '' : 'primary'} dock-next big-next" type="button" data-tac="next" ${n > 1 ? '' : 'disabled'}>Next puzzle →</button>`;
    return `
      ${g ? `<p class="dock-goal ${met ? 'met' : ''}">${met ? "Today's puzzles done ✓" : `Today's plan: ${g.have} of ${g.need} puzzles`}</p>` : ''}
      <div class="row dock-actions done-actions">
        ${met ? `<a class="btn primary big-next" href="#coach">Back to My Coach →</a>` : next}
        ${met ? `<button class="btn small" type="button" data-tac="next" ${n > 1 ? '' : 'disabled'}>Next puzzle</button>` : ''}
        <button class="btn small ghost" type="button" data-tac="play-on">Play on</button>
        ${met ? '' : '<button class="btn small ghost" type="button" data-tac="retry">Retry</button>'}
      </div>`;
  }

  function renderPanel() {
    const panel = document.getElementById('pz-panel');
    if (!panel || !s || s.kind !== 'player') return;
    renderCaptures();
    if (!s.thinking) setTimeout(evalSoon, 0);
    const n = s.puzzles.length;
    const pr = progressFor(s.puzzles.map((p) => p.id));
    panel.dataset.puzzle = s.p.id;
    const res = getData().puzzleProgress[s.p.id];
    const badge = res ? `<span class="side-chip">${{ clean: 'Solved first try', helped: 'Solved with help', shown: 'Solution seen' }[res.result]}</span>` : '';
    panel.innerHTML = `
      <a class="back" href="#tactics">← Tactical Weaknesses</a>
      <div class="panel-head">
        <p class="eyebrow">${esc(s.name)}</p>
        <h2 class="panel-title">${esc(s.p.title)}</h2>
        <p class="meta">${s.wp ? wpMeta() : `<span>${esc(s.p.meta)}</span><span>${pr.solved} of ${n} solved</span>`}</p>
        ${badge}
      </div>
      ${s.blurb ? `<p class="hint">${esc(s.blurb)}</p>` : ''}
      <div class="dock">
        ${s.replay ? replayDock() : thinkLocked() ? routineHtml(`${s.i + 1}/${n}`) : `<div class="status tone-${s.status.tone}">
          <p class="status-title">${esc(s.status.title)}<span class="dock-count">${s.p.rating ? `Rated ${esc(s.p.rating)} · ` : ''}${s.i + 1}/${n}</span></p>
          <p class="status-text">${esc(s.status.text)}</p>
          ${s.done && s.why && !s.free ? `<p class="status-why">${esc(s.why)}</p>` : ''}
          ${s.done && !s.free && s.p && s.p.fen ? (s.p.gameMove
            ? `<p class="ps-look dock-links"><button class="btn small" type="button" data-tac="game-replay">▶ Replay your game</button> <a class="btn small" href="${lookHref(solverFen(s.p))}">Top 3 moves</a></p>`
            : lookLink(solverFen(s.p), 'Piece strength and the top 3 moves')) : ''}
          ${s.done && s.p.gameMove ? `<p class="dock-game">In your game: <strong>${esc(gameErrorText(s.p.gameMove))}</strong></p>` : ''}
          ${s.done && weaknessOf(s.p) && !s.p.gameMove ? `<p class="dock-weakness">Weakness: <strong>${esc(weaknessOf(s.p).name)}</strong></p>` : ''}
        </div>
        ${s.done && !s.free ? doneActions() : `<div class="row dock-actions">
          ${s.done
            ? (s.free
              ? `<button class="btn" type="button" data-tac="take-back" ${s.played.length > s.freeStart ? '' : 'disabled'}>← Back</button>`
              : `<button class="btn primary" type="button" data-tac="play-on">Play on</button>`)
            : `${s.p.gameMove ? `<button class="btn" type="button" data-tac="game-move" title="Show the move you played in the game" ${s.awaiting && s.idx === 0 && !s.gameShown ? '' : 'disabled'}>My move</button>` : ''}<button class="btn" type="button" data-tac="hint" ${s.awaiting && !s.hintShown ? '' : 'disabled'}>Hint</button>`}
          <button class="btn" type="button" data-tac="solution" ${s.done || s.shown ? 'disabled' : ''}>Solution</button>
          <button class="btn ghost" type="button" data-tac="retry">Retry</button>
          <button class="btn ${s.done && s.free ? 'primary' : ''} dock-next" type="button" data-tac="next" ${n > 1 ? '' : 'disabled'}>Next →</button>
        </div>`}`}
      </div>
      <p class="key-hint">Keys: <kbd>Enter</kbd> or <kbd>→</kbd> next · <kbd>H</kbd> hint · <kbd>R</kbd> retry</p>
      <div class="row">
        <button class="btn ghost" type="button" data-tac="prev" ${n > 1 ? '' : 'disabled'}>← Previous puzzle</button>
        <button class="btn ${s.engineOn ? '' : 'ghost'}" type="button" data-tac="engine" aria-pressed="${s.engineOn}">Engine: ${s.engineOn ? 'on' : 'off'}</button>
        <button class="btn ${getData().settings.thinkFirst ? '' : 'ghost'}" type="button" data-tac="think-mode" aria-pressed="${Boolean(getData().settings.thinkFirst)}" title="Before your first move: their threats, your checks, your captures">Thinking routine: ${getData().settings.thinkFirst ? 'on' : 'off'}</button>
        ${String(s.p.id).startsWith('my-') ? `<button class="btn ${s.confirmRemove ? 'danger' : 'ghost'}" type="button" data-tac="remove-mine">${s.confirmRemove ? 'Confirm: remove this puzzle' : 'Remove this puzzle'}</button>` : ''}
      </div>
      ${s.done && weaknessOf(s.p) ? `
      <div class="weakness">
        <p class="label">${weaknessOf(s.p).game ? 'In your game' : 'The weakness'}</p>
        <p class="weakness-name">${esc(weaknessOf(s.p).name)}</p>
        ${weaknessOf(s.p).text ? `<p class="hint">${esc(weaknessOf(s.p).text)}</p>` : ''}
      </div>` : ''}
      <div class="block">
        <h3 class="label">Moves played</h3>
        ${s.played.length ? `<p class="line">${s.played.map((m) => `<span class="ply">${esc(m)}</span>`).join(' ')}</p>` : '<p class="empty">None yet</p>'}
      </div>
      ${s.p.url && s.done ? `<p class="hint"><a href="${s.p.url}" target="_blank" rel="noopener">Open this puzzle on Lichess</a></p>` : ''}`;
  }

  // ------------------------------------------------------------ editor

  const TOOLS = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];

  function renderEditor() {
    app.innerHTML = `
    <section class="workspace">
      <div class="board-col">
        <div id="board" class="board-host"></div>
        <div class="board-bar"><button class="btn" type="button" data-tac="ed-flip">Flip board</button></div>
      </div>
      <aside class="panel" id="pe-panel"></aside>
    </section>`;
    s = { kind: 'editor', step: 'setup', pieces: {}, tool: 'wP', side: 'w', title: '', chess: null, fen: null, line: [], sans: [], lastMove: null, msg: '' };
    board = new Board(document.getElementById('board'), {
      onSquareClick: placePiece,
      canMove: () => s && s.kind === 'editor' && s.step === 'record',
      onMove: recordMove,
    });
    board.setPieces(s.pieces);
    renderEditorPanel();
  }

  function placePiece(sq) {
    if (!s || s.step !== 'setup') return;
    if (s.tool === 'erase' || s.pieces[sq] === s.tool) delete s.pieces[sq];
    else s.pieces[sq] = s.tool;
    board.setPieces(s.pieces);
  }

  function buildFen() {
    let fen = '';
    for (let r = 8; r >= 1; r--) {
      let empty = 0;
      for (const f of 'abcdefgh') {
        const p = s.pieces[f + r];
        if (!p) { empty++; continue; }
        if (empty) { fen += empty; empty = 0; }
        fen += p[0] === 'w' ? p[1] : p[1].toLowerCase();
      }
      if (empty) fen += empty;
      if (r > 1) fen += '/';
    }
    const P = s.pieces;
    let castle = '';
    if (P.e1 === 'wK' && P.h1 === 'wR') castle += 'K';
    if (P.e1 === 'wK' && P.a1 === 'wR') castle += 'Q';
    if (P.e8 === 'bK' && P.h8 === 'bR') castle += 'k';
    if (P.e8 === 'bK' && P.a8 === 'bR') castle += 'q';
    return `${fen} ${s.side} ${castle || '-'} - 0 1`;
  }

  function piecesFromChess(c) {
    const map = {};
    for (const row of c.board()) for (const p of row) if (p) map[p.square] = p.color + p.type.toUpperCase();
    return map;
  }

  function recordMove(m) {
    if (!s || s.step !== 'record') return false;
    let mv;
    try {
      mv = s.chess.move(m);
    } catch {
      return false;
    }
    s.line.push(mv.from + mv.to + (mv.promotion || ''));
    s.sans.push(mv.san);
    s.lastMove = [mv.from, mv.to];
    board.setGame(s.chess, s.lastMove);
    renderEditorPanel();
    return true;
  }

  function renderEditorPanel() {
    const panel = document.getElementById('pe-panel');
    if (!panel || !s || s.kind !== 'editor') return;
    if (s.step === 'setup') {
      panel.innerHTML = `
        <a class="back" href="#tactics">← Tactical Weaknesses</a>
        <div class="panel-head"><p class="eyebrow">Add a puzzle · step 1 of 2</p><h2 class="panel-title">Set up the position</h2></div>
        <p class="hint">Pick a piece, then click squares to place it. Click a piece again to remove it.</p>
        <div class="palette" role="group" aria-label="Pieces">
          ${TOOLS.map((t) => `<button type="button" class="palette-btn ${s.tool === t ? 'on' : ''}" data-tac="tool" data-tool="${t}" aria-label="${colorName(t[0])} ${{ K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' }[t[1]]}" style="background-image:url(&quot;${PIECES[t]}&quot;)"></button>`).join('')}
          <button type="button" class="palette-btn erase ${s.tool === 'erase' ? 'on' : ''}" data-tac="tool" data-tool="erase">Erase</button>
        </div>
        <fieldset class="field side-pick">
          <legend>To move</legend>
          <label><input type="radio" name="pe-side" id="pe-white" value="w" ${s.side === 'w' ? 'checked' : ''}> White</label>
          <label><input type="radio" name="pe-side" id="pe-black" value="b" ${s.side === 'b' ? 'checked' : ''}> Black</label>
        </fieldset>
        <div class="row">
          <button class="btn ghost" type="button" data-tac="ed-clear">Clear board</button>
          <button class="btn ghost" type="button" data-tac="ed-startpos">Starting position</button>
        </div>
        <div class="field">
          <label for="pe-fen">Or paste a FEN</label>
          <div class="row"><input id="pe-fen" spellcheck="false" autocomplete="off" placeholder="r1bqkbnr/pppp1ppp/2n5/4p3/…"><button class="btn" type="button" data-tac="ed-fen">Load</button></div>
        </div>
        <p class="form-msg" role="status">${esc(s.msg)}</p>
        <button class="btn primary" type="button" data-tac="ed-next">Next: play the solution</button>`;
    } else {
      panel.innerHTML = `
        <a class="back" href="#tactics">← Tactical Weaknesses</a>
        <div class="panel-head"><p class="eyebrow">Add a puzzle · step 2 of 2</p><h2 class="panel-title">Play the solution</h2></div>
        <p class="hint">Play the winning moves on the board, including your opponent's replies. The puzzle starts with ${colorName(s.side)} to move.</p>
        <div class="block">
          <h3 class="label">Solution</h3>
          ${s.sans.length ? `<p class="line">${s.sans.map((m) => `<span class="ply">${esc(m)}</span>`).join(' ')}</p>` : '<p class="empty">No moves yet</p>'}
        </div>
        <div class="row">
          <button class="btn ghost" type="button" data-tac="ed-undo" ${s.sans.length ? '' : 'disabled'}>Undo move</button>
          <button class="btn ghost" type="button" data-tac="ed-back">Back to setup</button>
        </div>
        <div class="field">
          <label for="pe-weak">Weakness (shown after solving)</label>
          <select id="pe-weak">
            <option value="">Not set</option>
            ${Object.entries(WEAKNESSES).map(([id, w]) => `<option value="${id}" ${s.weakness === id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="pe-title">Name</label>
          <input id="pe-title" maxlength="80" value="${esc(s.title)}" placeholder="Chapter 1 · Puzzle 1">
        </div>
        <p class="form-msg" role="status">${esc(s.msg)}</p>
        <button class="btn primary" type="button" data-tac="ed-save" ${s.sans.length ? '' : 'disabled'}>Save puzzle</button>`;
    }
  }

  // ------------------------------------------------------------ paste puzzles

  const ALIASES = [
    ['guard', /guard|remov|capturing ?defender/],
    ['overload', /overload|overwork|deflect|attract|decoy/],
    ['trapped', /trap/],
    ['fork', /fork|double/],
    ['line', /line|pin|skewer|discover|x-?ray/],
    ['king', /king|mate|back ?rank/],
    ['hanging', /hang|unprotect|undefend|loose/],
  ];
  function weaknessFrom(tag) {
    const t = (tag || '').toLowerCase();
    if (!t) return null;
    const hit = ALIASES.find(([, re]) => re.test(t));
    return hit ? hit[0] : null;
  }

  /**
   * Solution text -> moves. Reads notation inside prose ("If 1… Rxf3 or 1… Qxf3,
   * 2. Qxd2# Checkmate."): words that aren't moves are ignored, and a move after
   * "or" is an alternative, so it's skipped.
   */
  function solutionTokens(text) {
    const SAN = /^(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=?[QRBN])?|O-O(?:-O)?)[+#]?$/;
    const out = [];
    let skip = false;     // the next move is an alternative ("… or 1… Qxf3")
    let branches = 0;     // "If 1… X, 2. Y If 1… Z, …": follow the first defence only
    let maxNumber = 0;    // a move number repeating an earlier one ("2. c5 … 2. Rd1") starts another line
    let inMoves = true;   // a lone square ("h2") counts as a move only straight after a move number or move
    // "Qg3+Kh1" is two moves; "++" (double check) is "+".
    const spaced = text.replace(/\+\+/g, '+').replace(/([+#])(?=[A-Za-z0-9])/g, '$1 ');
    for (const raw of spaced.replace(/[,;()]/g, ' ').split(/\s+/)) {
      if (!raw) continue;
      if (/^or$/i.test(raw)) { skip = true; continue; }
      if (/^if$/i.test(raw)) {
        if (++branches > 1) break;
        inMoves = false;
        continue;
      }
      const num = /^(\d+)(\.\.\.|…|\.)/.exec(raw);
      if (num) {
        const n = Number(num[1]);
        if (num[2] === '.') {
          if (n <= maxNumber && out.length) break;
          maxNumber = n;
        }
        inMoves = true;
      }
      const t = raw.replace(/^\d+(?:\.+|…)/, '').replace(/^…/, '').replace(/[!?]+/g, '').replace(/\.+$/, '')
        .replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O');
      if (!t) continue;
      if (!SAN.test(t)) { inMoves = false; continue; }
      if (/^[a-h][1-8][+#]?$/.test(t) && !inMoves) continue;
      inMoves = true;
      if (skip) { skip = false; continue; }
      out.push(t);
    }
    return out;
  }

  /**
   * One line: "Name | FEN | solution | weakness". Returns { puzzle } or { error }.
   * If your next move follows directly after your previous one (the opponent's
   * reply is left out), a reply that allows it is filled in and noted.
   */
  function parsePuzzleLine(text) {
    const parts = text.split('|').map((x) => x.trim());
    if (parts.length < 3) return { error: 'Needs at least three parts: name | FEN | solution.' };
    const [title, fenRaw, sol, tag] = parts;
    const fields = fenRaw.split(/\s+/);
    if (!/^([1-8pnbrqkPNBRQK]+\/){7}[1-8pnbrqkPNBRQK]+$/.test(fields[0] || '')) {
      return { error: "The second part doesn't look like a FEN. It should start like rnbqkbnr/pppppppp/8/… with eight rows separated by /." };
    }
    const fen = fields.length === 4 ? `${fenRaw} 0 1` : fields.length === 2 ? `${fenRaw} - - 0 1` : fenRaw;
    let c;
    try {
      c = new Chess(fen);
    } catch (err) {
      return { error: `The FEN couldn't be read: ${err.message}` };
    }
    const tokens = solutionTokens(sol);
    // Castling rights are often written as unknown ("-"). If the solution castles,
    // allow it where the king and rook still stand on their starting squares.
    if (tokens.some((t) => /^O-O/.test(t)) && fen.split(' ')[2] === '-') {
      const at = (sq, p) => { const x = c.get(sq); return x && x.color + x.type === p; };
      let rights = '';
      if (at('e1', 'wk') && at('h1', 'wr')) rights += 'K';
      if (at('e1', 'wk') && at('a1', 'wr')) rights += 'Q';
      if (at('e8', 'bk') && at('h8', 'br')) rights += 'k';
      if (at('e8', 'bk') && at('a8', 'br')) rights += 'q';
      if (rights) {
        const f = c.fen().split(' ');
        f[2] = rights;
        try { c = new Chess(f.join(' ')); } catch { /* keep the original */ }
      }
    }
    const start = c.fen();
    const you = c.turn();
    if (!tokens.length) return { error: 'No solution moves found.' };
    const line = [];
    const notes = [];
    for (const san of tokens) {
      let mv = null;
      try { mv = c.move(san); } catch { mv = null; }
      if (!mv && c.turn() !== you) {
        // Opponent's reply left out: find one that lets this move be played,
        // preferring the natural ones: recapture, then any capture, then the rest.
        const lastTo = line.length ? line[line.length - 1].slice(2, 4) : null;
        const rank = (r) => (r.to === lastTo && r.captured ? 0 : r.captured ? 1 : r.san.includes('+') ? 2 : 3);
        const replies = c.moves({ verbose: true }).sort((a, b) => rank(a) - rank(b));
        for (const reply of replies) {
          const trial = new Chess(c.fen());
          trial.move(reply);
          try {
            trial.move(san);
            c.move(reply);
            line.push(reply.from + reply.to + (reply.promotion || ''));
            notes.push(`assumed reply ${reply.san}`);
            mv = c.move(san);
            break;
          } catch { /* try the next reply */ }
        }
      }
      if (!mv) return { error: `"${san}" isn't a legal move there. Check the FEN (and who is to move) and the moves.` };
      // A move written as check or mate must really be check or mate, or the solution is out of step with the board.
      if (san.endsWith('#') && !c.isCheckmate()) return { error: `"${san}" is marked as mate but isn't mate in that position.` };
      if (san.endsWith('+') && !c.inCheck()) return { error: `"${san}" is marked as check but isn't check in that position.` };
      line.push(mv.from + mv.to + (mv.promotion || ''));
    }
    if (c.turn() === you) {
      // Ends on an opponent move: drop it, the puzzle ends on your move.
      line.pop();
    }
    if (!line.length) return { error: 'The solution has no moves for the side to move.' };
    return {
      puzzle: { title: title || 'Untitled puzzle', fen: start, line, weakness: weaknessFrom(tag) },
      notes,
      unknownTag: tag && !weaknessFrom(tag) ? tag : null,
    };
  }

  function renderPaste() {
    s = { kind: 'paste' };
    const names = Object.values(WEAKNESSES).map((w) => w.name).join(', ');
    app.innerHTML = `
    <section class="home paste-page">
      <a class="back" href="#tactics">← Tactical Weaknesses</a>
      <div class="section-head">
        <h1 class="panel-title">Paste puzzles</h1>
        <p class="hint">One puzzle per line: <strong>name | FEN | solution | weakness</strong>. Puzzles are saved in this browser only, never on the public site. Use Export and Import to copy them to another device.</p>
      </div>
      <div class="card paste-help">
        <p class="label">Example</p>
        <pre class="paste-example">Ch1 P1 | 6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1 | 1. Rd8# | king
Ch1 P2 | r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3 | 1. Bb5 a6 2. Bxc6 | line</pre>
        <ul class="hint paste-notes">
          <li>The FEN sets who is to move. Copy it from the Lichess board editor (lichess.org/editor) after setting up the diagram.</li>
          <li>Include your opponent's replies. If you leave one out (1. Nxe4, 2. Bxa1), a legal reply is filled in for you and noted.</li>
          <li>Weakness is optional: ${esc(names)}. Short words work too, such as pin, fork, trapped, mate, guard.</li>
        </ul>
      </div>
      <div class="field">
        <label for="pp-text">Your puzzles</label>
        <textarea id="pp-text" rows="10" spellcheck="false" autocomplete="off" placeholder="Name | FEN | solution | weakness"></textarea>
      </div>
      <div class="row">
        <button class="btn primary" type="button" data-tac="pp-add">Add puzzles</button>
        <a class="btn ghost" href="#tactics">Done</a>
      </div>
      <div id="pp-report" class="paste-report" role="status"></div>
    </section>`;
  }

  function addPasted() {
    const box = document.getElementById('pp-text');
    const report = document.getElementById('pp-report');
    const lines = box.value.split(/\r?\n/);
    const data = getData();
    const keep = [];
    const out = [];
    let added = 0;
    lines.forEach((raw, i) => {
      const text = raw.trim();
      if (!text || text.startsWith('#')) return;
      const res = parsePuzzleLine(text);
      if (res.error) {
        keep.push(raw);
        out.push(`<li class="bad">Line ${i + 1}: ${esc(res.error)}</li>`);
        return;
      }
      data.myPuzzles.push({ id: `my-${Math.random().toString(36).slice(2, 10)}`, ...res.puzzle, created: Date.now() });
      added++;
      const extra = [...res.notes, res.unknownTag ? `weakness "${res.unknownTag}" not recognised, left blank` : ''].filter(Boolean);
      out.push(`<li class="good">Added ${esc(res.puzzle.title)}${extra.length ? ` (${esc(extra.join('; '))})` : ''}</li>`);
    });
    if (added) persist();
    box.value = keep.join('\n');
    report.innerHTML = out.length
      ? `<p><strong>${plural(added, 'puzzle')} added.</strong>${keep.length ? ` ${plural(keep.length, 'line')} left in the box to fix.` : ''}</p><ul>${out.join('')}</ul>
         ${added ? '<p><a class="btn primary" href="#puzzles-mine">Solve my puzzles</a></p>' : ''}`
      : '<p>Nothing to add yet. Paste one puzzle per line.</p>';
    if (added) toast(`${plural(added, 'puzzle')} added`);
  }

  function exportMine() {
    const data = getData();
    const text = JSON.stringify({ type: 'book-moves-puzzles', version: 1, puzzles: data.myPuzzles }, null, 1);
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `my-puzzles-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Exported ${plural(data.myPuzzles.length, 'puzzle')}`);
  }

  async function importMine(file) {
    const msg = document.getElementById('mp-msg');
    try {
      const json = JSON.parse(await file.text());
      const list = Array.isArray(json) ? json : json && Array.isArray(json.puzzles) ? json.puzzles : null;
      if (!list) throw new Error("This file doesn't contain puzzles. Use a file made with Export.");
      const data = getData();
      const have = new Set(data.myPuzzles.map((p) => p.id));
      let added = 0;
      let skipped = 0;
      for (const p of list) {
        if (!p || typeof p.fen !== 'string' || !Array.isArray(p.line)) { skipped++; continue; }
        try { new Chess(p.fen); } catch { skipped++; continue; }
        if (have.has(p.id)) { skipped++; continue; }
        data.myPuzzles.push({
          id: typeof p.id === 'string' ? p.id : `my-${Math.random().toString(36).slice(2, 10)}`, title: String(p.title || ''),
          weakness: p.weakness || null, pattern: p.pattern ? String(p.pattern) : '', last: typeof p.last === 'string' ? p.last : null,
          elo: p.elo ? String(p.elo) : undefined,
          set: p.set ? String(p.set) : undefined, setId: p.setId ? String(p.setId) : undefined,
          fen: p.fen, line: p.line.map(String), created: p.created || Date.now(),
        });
        added++;
      }
      persist();
      renderIndex();
      toast(`Imported ${plural(added, 'puzzle')}${skipped ? `, skipped ${skipped} already here or unreadable` : ''}`);
    } catch (err) {
      if (msg) msg.textContent = err instanceof SyntaxError ? "That file isn't valid JSON. Use a file made with Export." : err.message;
    }
  }

  // ------------------------------------------------------------ puzzle sets (imported documents)

  function engineCheckPref() {
    try { return localStorage.getItem('book-moves:engine-check') !== 'off'; } catch { return true; }
  }

  /** Is the solution's first move the best (or as good as the best)? */
  async function engineVerdict(p) {
    const first = p.line[0];
    const sanOf = (u) => { try { return new Chess(p.fen).move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san; } catch { return u; } };
    const val = (r) => (r.mate !== null && r.mate !== undefined ? (r.mate > 0 ? 100000 - r.mate : -100000 - r.mate) : r.cp || 0);
    const txt = (r) => (r.mate !== null && r.mate !== undefined ? `mate in ${Math.abs(r.mate)}${r.mate < 0 ? ' for the opponent' : ''}` : `${r.cp > 0 ? '+' : ''}${((r.cp || 0) / 100).toFixed(1)}`);
    const best = await analyse(p.fen, { movetime: 300 });
    if (best.best === first) return { ok: true };
    const sol = await analyse(p.fen, { movetime: 300, searchmoves: [first] });
    const bs = val(best);
    const ss = val(sol);
    if (ss >= bs - 150 || (sol.mate > 0) || (ss >= 300 && !(best.mate > 0 && best.mate <= 3))) return { ok: true };
    return { ok: false, reason: `Stockfish rates ${sanOf(first)} at ${txt(sol)}; the best move is ${sanOf(best.best)} (${txt(best)}).` };
  }

  function setsHtml(mine) {
    const sets = new Map();
    for (const p of mine) if (p.setId) {
      if (!sets.has(p.setId)) sets.set(p.setId, { name: p.set || 'Puzzle set', ids: [] });
      sets.get(p.setId).ids.push(p.id);
    }
    if (!sets.size) return '';
    return `<ul class="rep-list">${[...sets].map(([sid, st]) => {
      const pr = progressFor(st.ids);
      const pct = Math.round((pr.solved / st.ids.length) * 100);
      const confirming = s && s.confirmSet === sid;
      return `
      <li class="rep">
        <div class="rep-main">
          <h3><a href="#puzzles-set-${esc(sid)}">${esc(st.name)}</a></h3>
          <p class="meta"><span>${plural(st.ids.length, 'puzzle')}</span><span>${pr.solved} solved</span><span>${pr.clean} first try</span></p>
          <div class="bar" role="img" aria-label="${pct}% solved"><span style="width:${pct}%"></span></div>
        </div>
        <div class="rep-actions">
          <a class="btn ${pr.solved < st.ids.length ? 'primary' : ''}" href="#puzzles-set-${esc(sid)}">${pr.solved ? (pr.solved < st.ids.length ? 'Continue' : 'Practise again') : 'Start'}</a>
          <button class="btn ${confirming ? 'danger' : 'ghost'}" type="button" data-tac="delete-set" data-id="${esc(sid)}">${confirming ? 'Confirm delete' : 'Delete set'}</button>
        </div>
      </li>`;
    }).join('')}</ul>`;
  }

  /** A pasted-format line or a document entry -> checked puzzle. */
  function checkEntry({ title, fen, solution, tag, last }) {
    const res = parsePuzzleLine(`${title} | ${fen} | ${solution} | `);
    if (res.error) return res;
    if (tag && /mate/i.test(tag) && !/threat/i.test(tag)) {
      // A mating pattern whose line doesn't finish with mate is incomplete.
      const end = new Chess(res.puzzle.fen);
      for (const u of res.puzzle.line) end.move(uciMove(u));
      if (!end.isCheckmate()) return { error: `The pattern says mate, but the solution's moves don't end in checkmate.` };
    }
    res.puzzle.weakness = weaknessFrom(tag);
    if (tag) res.puzzle.pattern = tag;
    if (last) {
      // Keep the previous move only if it fits the position: the piece on its
      // destination belongs to the side that just moved (and its start square is empty).
      const c = new Chess(res.puzzle.fen);
      const mover = c.turn() === 'w' ? 'b' : 'w';
      let move = last;
      if (last === 'O-O' || last === 'O-O-O') {
        const r = mover === 'w' ? '1' : '8';
        move = last === 'O-O' ? `e${r}g${r}` : `e${r}c${r}`;
      }
      const from = move.startsWith('-') ? null : move.slice(0, 2);
      const to = move.slice(-2);
      const piece = c.get(to);
      if (piece && piece.color === mover && (!from || !c.get(from))) res.puzzle.last = (from || to) + to;
      else res.notes.push('previous move left out: it doesn\'t match the position');
    }
    return res;
  }

  async function importDocument(file) {
    const msg = document.getElementById('mp-msg');
    if (msg) msg.textContent = `Reading ${file.name}…`;
    let text;
    let title = '';
    try {
      if (/\.docx$/i.test(file.name)) ({ text, title } = await readDocx(file));
      else text = await file.text();
    } catch (err) {
      if (msg) msg.textContent = err.message || "That file couldn't be read.";
      return;
    }
    const items = findPuzzles(text);
    if (!items.length) {
      if (msg) msg.textContent = 'No puzzles found. The file needs "Puzzle N" headings with "FEN:" and "Solution:" lines, or PGN games with a [FEN] tag.';
      return;
    }
    const setName = title || file.name.replace(/\.[^.]+$/, '');
    const data = getData();
    // Importing the same document again replaces its set; progress carries over by position and solution.
    const old = data.myPuzzles.filter((p) => p.set === setName);
    const setId = (old[0] && old[0].setId)
      || `${setName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'set'}-${Math.random().toString(36).slice(2, 6)}`;
    const oldProgress = new Map(old.map((p) => [`${p.fen}|${p.line.join(' ')}`, data.puzzleProgress[p.id]]).filter(([, v]) => v));
    if (old.length) {
      data.myPuzzles = data.myPuzzles.filter((p) => p.set !== setName);
      for (const p of old) delete data.puzzleProgress[p.id];
    }
    const added = [];
    const left = [];
    let withLast = 0;
    const checked = [];
    for (const it of items) {
      if (!it.fen || !it.solution) {
        left.push(`${it.label}: ${!it.fen ? 'no FEN' : 'no solution'}`);
        continue;
      }
      const res = checkEntry({ title: it.label, fen: it.fen, solution: it.solution, tag: it.pattern, last: it.last });
      if (res.error) {
        left.push(`${it.label}: ${res.error}`);
        continue;
      }
      checked.push({ it, res });
    }
    // Optional engine check: leave out puzzles whose first move isn't the best (or close to it).
    let engineNote = '';
    const useEngine = document.getElementById('mp-engine') ? document.getElementById('mp-engine').checked : engineCheckPref();
    let keep = checked;
    if (useEngine && checked.length) {
      keep = [];
      try {
        for (let i = 0; i < checked.length; i++) {
          if (msg) msg.textContent = `Checking solutions with Stockfish… ${i + 1} of ${checked.length}`;
          const v = await engineVerdict(checked[i].res.puzzle);
          if (v.ok) keep.push(checked[i]);
          else left.push(`${checked[i].it.label}: ${v.reason}`);
        }
        engineNote = ' Solutions checked with Stockfish.';
      } catch {
        keep = checked;
        engineNote = " The engine couldn't start on this device, so solutions weren't engine-checked.";
      }
    }
    for (const { it, res } of keep) {
      const id = `my-${Math.random().toString(36).slice(2, 10)}`;
      data.myPuzzles.push({ id, ...res.puzzle, ...(it.elo ? { elo: it.elo } : {}), set: setName, setId, created: Date.now() });
      const prev = oldProgress.get(`${res.puzzle.fen}|${res.puzzle.line.join(' ')}`);
      if (prev) data.puzzleProgress[id] = prev;
      if (res.puzzle.last) withLast++;
      added.push(res.notes.length ? `${it.label} (${res.notes.join('; ')})` : it.label);
    }
    if (msg) msg.textContent = '';
    if (added.length) persist();
    s = {
      kind: 'index',
      report: `
      <div class="card import-report">
        <p><strong>${esc(setName)}:</strong> ${plural(added.length, 'puzzle')} ${old.length ? 'updated' : 'added'}${left.length ? `, ${left.length} left out because they couldn't be checked` : ''}.
          Previous move shown on ${withLast} of ${added.length}.${engineNote}</p>
        ${added.length ? `<p><a class="btn primary" href="#puzzles-set-${esc(setId)}">Practise this set</a></p>` : ''}
        ${left.length ? `<details><summary>Left out (${left.length})</summary><ul class="paste-report">${left.map((x) => `<li class="bad">${esc(x)}</li>`).join('')}</ul></details>` : ''}
        ${added.some((x) => x.includes('(')) ? `<details><summary>Added with notes</summary><ul class="paste-report">${added.filter((x) => x.includes('(')).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
      </div>`,
    };
    renderIndex();
    if (added.length) toast(`${plural(added.length, 'puzzle')} added to ${setName}`);
  }

  // ------------------------------------------------------------ events

  const handlers = {
    hint: () => hint(),
    'game-move': () => gameMove(),
    solution: () => showSolution(),
    retry: () => { s.again = true; startPuzzle(); },
    next: () => goNext(),
    prev: () => goPrev(),
    rt: (el) => routineAnswer(el.dataset.v),
    'rt-next': () => routineNext(),
    'think-mode': () => {
      const st = getData().settings;
      st.thinkFirst = !st.thinkFirst;
      persist();
      // Applies straight away if you haven't moved yet, otherwise from the next puzzle.
      if (s.idx === 0 && !s.done && !s.free) s.think = st.thinkFirst ? newRoutine() : null;
      if (!s.think) board.setArrows([]);
      toast(st.thinkFirst ? 'Thinking routine is on: their threats, your checks and your captures before each first move.' : 'Thinking routine is off.');
      renderPanel();
    },
    'sum-close': (el) => { const d = el.closest('dialog'); if (d) d.close(); },
    delete: (el) => {
      const id = el.dataset.id;
      if (!s || s.confirm !== id) {
        s = { kind: 'index', confirm: id };
        renderIndex();
        return;
      }
      const data = getData();
      data.myPuzzles = data.myPuzzles.filter((p) => p.id !== id);
      delete data.puzzleProgress[id];
      persist();
      s = null;
      renderIndex();
      toast('Puzzle deleted');
    },
    tool: (el) => { s.tool = el.dataset.tool; renderEditorPanel(); },
    'ed-flip': () => board.flip(),
    'ed-clear': () => { s.pieces = {}; s.msg = ''; board.setPieces(s.pieces); renderEditorPanel(); },
    'ed-startpos': () => { s.pieces = piecesFromChess(new Chess()); s.side = 'w'; s.msg = ''; board.setPieces(s.pieces); renderEditorPanel(); },
    'ed-fen': () => {
      const text = document.getElementById('pe-fen').value.trim();
      try {
        const c = new Chess(text);
        s.pieces = piecesFromChess(c);
        s.side = c.turn();
        s.msg = 'Position loaded.';
      } catch (err) {
        s.msg = `That FEN couldn't be read: ${err.message}`;
      }
      board.setPieces(s.pieces);
      renderEditorPanel();
    },
    'ed-next': () => {
      const fen = buildFen();
      try {
        s.chess = new Chess(fen);
      } catch (err) {
        s.msg = `This position isn't legal yet: ${err.message}`;
        renderEditorPanel();
        return;
      }
      if (s.chess.isGameOver()) {
        s.msg = 'There are no moves to play in this position. Check the pieces and who is to move.';
        renderEditorPanel();
        return;
      }
      s.fen = s.chess.fen();
      s.step = 'record';
      s.line = [];
      s.sans = [];
      s.msg = '';
      board.opts.onSquareClick = null;
      board.setOrientation(s.side);
      board.setGame(s.chess, null);
      renderEditorPanel();
    },
    'ed-undo': () => {
      s.chess.undo();
      s.line.pop();
      s.sans.pop();
      board.setGame(s.chess, null);
      renderEditorPanel();
    },
    'ed-back': () => {
      s.step = 'setup';
      s.msg = '';
      board.opts.onSquareClick = placePiece;
      board.setPieces(s.pieces);
      renderEditorPanel();
    },
    'pp-add': () => addPasted(),
    'play-on': () => playOn(),
    'game-replay': () => startReplay(),
    'rp-prev': () => { if (s.replay && s.replay.i > 0) { s.replay.i--; replayShow(); } },
    'rp-next': () => { if (s.replay && s.replay.i < s.replay.moves.length) { s.replay.i++; replayShow(); } },
    'rp-exit': () => { s.replay = null; board.setGame(s.chess, s.lastMove); renderPanel(); },
    'take-back': () => takeBack(),
    engine: () => {
      s.engineOn = !s.engineOn;
      s.engineUser = s.engineOn; // stays on for the next puzzles if you turned it on
      showEvalBar();
      renderPanel();
    },
    'remove-mine': () => {
      if (!s.confirmRemove) { s.confirmRemove = true; renderPanel(); return; }
      const id = s.p.id;
      const data = getData();
      data.myPuzzles = data.myPuzzles.filter((p) => p.id !== id);
      delete data.puzzleProgress[id];
      persist();
      s.puzzles.splice(s.i, 1);
      s.confirmRemove = false;
      toast('Puzzle removed');
      if (!s.puzzles.length) return go('tactics');
      if (s.i >= s.puzzles.length) s.i = 0;
      startPuzzle();
    },
    'delete-set': (el) => {
      const sid = el.dataset.id;
      if (!s || s.confirmSet !== sid) {
        s = { kind: 'index', confirmSet: sid };
        renderIndex();
        return;
      }
      const data = getData();
      const gone = data.myPuzzles.filter((p) => p.setId === sid);
      data.myPuzzles = data.myPuzzles.filter((p) => p.setId !== sid);
      for (const p of gone) delete data.puzzleProgress[p.id];
      persist();
      s = null;
      renderIndex();
      toast(`Deleted ${plural(gone.length, 'puzzle')}`);
    },
    'mp-export': () => exportMine(),
    'ed-save': () => {
      const title = document.getElementById('pe-title').value.trim();
      const data = getData();
      const weakness = document.getElementById('pe-weak').value || null;
      data.myPuzzles.push({ id: `my-${Math.random().toString(36).slice(2, 10)}`, title, weakness, fen: s.fen, line: s.line.slice(), created: Date.now() });
      persist();
      toast(`Saved ${title || 'puzzle'}`);
      // Ready for the next one: keep the editor open with a clear board.
      s.step = 'setup';
      s.pieces = {};
      s.title = '';
      s.msg = `Saved. ${data.myPuzzles.length} of your puzzles so far. Set up the next one, or go back to solve them.`;
      board.opts.onSquareClick = placePiece;
      board.setPieces(s.pieces);
      renderEditorPanel();
    },
  };

  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-tac]');
    if (!el || el.disabled) return;
    const fn = handlers[el.dataset.tac];
    if (fn && (s || ['delete', 'delete-set', 'mp-export'].includes(el.dataset.tac))) fn(el);
  });
  app.addEventListener('change', (e) => {
    if (e.target.id === 'mp-engine') {
      try { localStorage.setItem('book-moves:engine-check', e.target.checked ? 'on' : 'off'); } catch { /* ignore */ }
      return;
    }
    if (e.target.id === 'mp-import' && e.target.files && e.target.files[0]) {
      const f = e.target.files[0];
      e.target.value = '';
      if (/\.json$/i.test(f.name)) importMine(f);
      else importDocument(f);
      return;
    }
    if (s && s.kind === 'editor' && e.target.name === 'pe-side') s.side = e.target.value;
    if (s && s.kind === 'editor' && e.target.id === 'pe-weak') s.weakness = e.target.value;
  });
  app.addEventListener('input', (e) => {
    if (s && s.kind === 'editor' && e.target.id === 'pe-title') s.title = e.target.value;
  });

  // Keys on a computer: Enter or → for the next puzzle once this one's done, H for a hint, R to retry.
  document.addEventListener('keydown', (e) => {
    if (!s || s.kind !== 'player' || !document.getElementById('pz-panel')) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable]')) return;
    if (document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase();
    if (s.replay && !s.replay.loading && (k === 'arrowright' || k === 'arrowleft')) {
      e.preventDefault();
      handlers[k === 'arrowright' ? 'rp-next' : 'rp-prev']();
      return;
    }
    if ((k === 'enter' || k === 'arrowright') && s.done && !s.free) {
      if (k === 'enter' && e.target.closest('button, a')) return; // the focused button handles Enter itself
      e.preventDefault();
      goNext();
    } else if (k === 'h' && s.awaiting && !s.hintShown && !s.free) hint();
    else if (k === 'r') { s.again = true; startPuzzle(); }
  });

  return { renderIndex, renderSet, renderEditor, renderPaste, cleanup };
}
