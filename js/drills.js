import { tabbed } from './tabs.js';
// Drills: training that isn't puzzles.
//   Line spotter     tap every pinned piece, against the clock
//   Fork finder      tap every square where the side to move has a safe fork
//   Win it from here convert a winning position against Stockfish
//   Opening sparring play your repertoire, then play on against Stockfish
// Positions come from the Lichess puzzle database (CC0) and from your own games.

import { lookHref } from './look.js';
import { Chess } from './chesslib.js';
import { Board as BaseBoard, knownLast, posKey } from './board.js';

/** Boards here show the pieces taken from the board. */
class Board extends BaseBoard { constructor(el, opts = {}) { super(el, { captures: true, ...opts }); } }
import { play } from './sound.js';
import { analyse, stop as stopEngine, whiteScore } from './engine.js';
import * as R from './repertoire.js';
import { logActivity } from './activity.js';
import { THINK } from './think.js';

const V = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const ROUND = 10; // positions per tap-drill round
const colorName = (c) => (c === 'w' ? 'White' : 'Black');
const uci = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

export const DRILLS = {
  lines: { name: 'Line spotter', text: 'Tap every piece that is pinned to its king or to a more valuable piece. The clock gets shorter as you get them right.' },
  forks: { name: 'Fork finder', text: 'Tap every square where the side to move can attack two targets at once, safely. Fifteen seconds a position.' },
  convert: { name: 'Win it from here', text: "You're clearly winning. Beat Stockfish from here: trade pieces, keep everything protected, no brilliancies needed." },
  spar: { name: 'Opening sparring', text: 'Play your repertoire against its replies, then keep playing against Stockfish once the book runs out.' },
  endgames: { name: 'Endgame basics', text: 'The wins every player needs: mate with a queen or rook, win with a king and pawn, and the Lucena. Stockfish defends.' },
};

/**
 * Endgame basics: textbook winning positions, each checked with Stockfish as a win for White.
 * goal 'mate': checkmate the king. goal 'queen': promote the pawn to a queen.
 */
export const ENDGAMES = [
  { group: 'Queen and king', fen: '8/8/8/4k3/8/8/8/3QK3 w - - 0 1', goal: 'mate', tip: "Box the king in with your queen a knight's move away, follow it to the edge, then bring your king up for the mate. Always leave the king a square until the mate, or it's stalemate." },
  { group: 'Queen and king', fen: '8/8/3k4/8/8/8/8/Q3K3 w - - 0 1', goal: 'mate', tip: "Same plan from further out: shrink the box with the queen a knight's move from the king, then mate with your king's help." },
  { group: 'Rook and king', fen: '8/8/8/4k3/8/8/8/R3K3 w - - 0 1', goal: 'mate', tip: 'Cut the king off with your rook, bring your king up opposite theirs, then check from the side to push it back a row. Repeat until it reaches the edge.' },
  { group: 'Rook and king', fen: '8/8/8/8/3k4/8/8/4K2R w - - 0 1', goal: 'mate', tip: "Rook cuts the king off; your king walks up. When the kings face each other with one square between, check from the side. If their king attacks your rook, move it to the far side." },
  { group: 'Two rooks', fen: '8/8/8/4k3/8/8/8/R3K2R w - - 0 1', goal: 'mate', tip: 'The ladder: one rook holds a row, the other checks on the next row. Step by step to the edge. Keep the rooks well away from the king.' },
  { group: 'King and pawn', fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1', goal: 'queen', tip: 'Your king on the sixth rank in front of the pawn wins whoever is to move. Keep the king ahead of the pawn and push only when it is safe.' },
  { group: 'King and pawn', fen: '8/4k3/8/4K3/4P3/8/8/8 b - - 0 1', goal: 'queen', tip: 'You have the opposition (kings facing, one square between, them to move). Keep it: step forward or sideways with your king to stay in front of the pawn.' },
  { group: 'King and pawn', fen: '8/8/8/3k4/8/3K4/3P4/8 b - - 0 1', goal: 'queen', tip: "King first, pawn later. Use the opposition to walk your king up the board, and push the pawn when your king is already in front of it." },
  { group: 'King and pawn', fen: '8/8/4k3/8/4K3/4P3/8/8 b - - 0 1', goal: 'queen', tip: "Don't rush the pawn. Get your king to the sixth rank in front of the pawn, then the pawn walks through." },
  { group: 'Lucena', fen: '1K6/1P1k4/8/8/8/8/r7/2R5 w - - 0 1', goal: 'queen', tip: "Build a bridge: check to move their king further away, put your rook on the fourth rank, then bring your king out. When their rook checks, your rook blocks." },
  { group: 'Lucena', fen: '2K5/2P1k3/8/8/8/8/1r6/3R4 w - - 0 1', goal: 'queen', tip: 'Their king is already cut off. Rook to the fourth rank, king out, and block the checks with the rook.' },
];

let posPromise = null;
/** Every position along every puzzle solution, plus the final positions (where the solver is winning). */
function loadPositions() {
  if (!posPromise) {
    posPromise = fetch(new URL('../data/puzzles.json', import.meta.url))
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((data) => {
        const fens = new Set();
        const ends = [];
        const seen = new Set();
        for (const cat of data.categories) for (const p of cat.puzzles) {
          if (seen.has(p.id)) continue;
          seen.add(p.id);
          const c = new Chess(p.fen);
          const moves = p.moves.split(' ');
          let solver = null;
          try {
            for (const [i, m] of moves.entries()) {
              const mv = c.move(uci(m));
              knownLast.set(posKey(c.fen()), [mv.from, mv.to]); // so the board shows the move that led here
              if (i === 0) solver = c.turn();
              if (!c.isGameOver()) fens.add(c.fen());
            }
          } catch { continue; }
          if (!c.isGameOver() && solver) ends.push({ fen: c.fen(), me: solver, source: 'puzzle' });
        }
        return { fens: [...fens], ends };
      })
      .catch((err) => { posPromise = null; throw err; });
  }
  return posPromise;
}

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** Pieces pinned by a bishop, rook or queen to their king or to a more valuable piece behind them. */
export function findPins(fen) {
  const board = new Chess(fen).board(); // board[0] is rank 8
  const at = (f, r) => (f < 0 || f > 7 || r < 0 || r > 7 ? undefined : board[7 - r][f]);
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const out = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const x = at(f, r);
    if (!x || !'brq'.includes(x.type)) continue;
    const dirs = x.type === 'b' ? DIAG : x.type === 'r' ? ORTH : [...DIAG, ...ORTH];
    for (const [df, dr] of dirs) {
      let ff = f + df;
      let rr = r + dr;
      let first = null;
      while (at(ff, rr) !== undefined) {
        const y = at(ff, rr);
        if (y) {
          if (!first) {
            if (y.color === x.color || y.type === 'k') break;
            first = y;
          } else {
            // A real pin: the piece behind is the king, or worth more than both the pinned piece and the pinner.
            const pawnOnFile = first.type === 'p' && df === 0; // it can still push along the line
            if (!pawnOnFile && y.color === first.color && (y.type === 'k' || (V[y.type] > V[first.type] && V[y.type] > V[x.type]))) {
              out.push({ pinned: first.square, by: x.square, to: y.square });
            }
            break;
          }
        }
        ff += df;
        rr += dr;
      }
    }
  }
  return out;
}

/** Safe double attacks for the side to move: square -> { from, san, targets }. */
export function findForks(fen) {
  const c = new Chess(fen);
  const me = c.turn();
  const them = me === 'w' ? 'b' : 'w';
  const out = new Map();
  for (const mv of c.moves({ verbose: true })) {
    if (mv.promotion && mv.promotion !== 'q') continue;
    const b = new Chess(fen);
    b.move(mv);
    const val = V[mv.promotion || mv.piece];
    const attackers = b.attackers(mv.to, them);
    if (attackers.some((sq) => V[b.get(sq).type] < val)) continue; // a cheaper piece just takes it
    if (attackers.length && !b.attackers(mv.to, me).length) continue; // hangs
    const targets = [];
    for (const row of b.board()) for (const x of row) {
      if (!x || x.color !== them || x.type === 'p') continue;
      if (!b.attackers(x.square, me).includes(mv.to)) continue;
      if (x.type === 'k' || V[x.type] > val || !b.attackers(x.square, them).length) targets.push(x.square);
    }
    if (targets.length >= 2 && !out.has(mv.to)) out.set(mv.to, { from: mv.from, san: mv.san, targets });
  }
  return out;
}

export function createDrills(ctx) {
  const { app, getData, persist, esc, plural, go } = ctx;
  let board = null;
  let s = null; // current drill state
  const drills = () => (getData().drills ||= {});
  const record = (kind) => (drills()[kind] ||= {});

  function cleanup() {
    if (s) { clearInterval(s.tick); clearTimeout(s.timer); s.token = -1; }
    s = null;
    board = null;
    stopEngine();
  }

  function render(h) {
    cleanup();
    if (h === 'drills') return renderHub();
    if (h === 'drill-lines' || h === 'drill-forks') return startTap(h.slice(6));
    if (h === 'drill-convert') return startConvert();
    if (h === 'drill-spar') return renderSparList();
    if (h === 'drill-endgames') return renderEndgameList();
    if (h.startsWith('drill-endgames-')) return startEndgame(Number(h.slice(15)));
    if (h.startsWith('drill-spar-')) return startSpar(h.slice(11));
    return renderHub();
  }

  // ------------------------------------------------------------ hub

  function renderHub() {
    const d = drills();
    const best = {
      lines: d.lines && d.lines.best ? `Best ${d.lines.best}/${ROUND}` : 'Not tried yet',
      forks: d.forks && d.forks.best ? `Best ${d.forks.best}/${ROUND}` : 'Not tried yet',
      convert: d.convert && d.convert.tried ? `${d.convert.won || 0} won of ${d.convert.tried}` : 'Not tried yet',
      spar: d.spar && d.spar.games ? `${plural(d.spar.games, 'game')} played` : 'Not tried yet',
      endgames: d.endgames && d.endgames.won ? `${Object.keys(d.endgames.won).length} of ${ENDGAMES.length} won` : 'Not tried yet',
    };
    for (const k of Object.keys(THINK)) best[k] = d[k] && d[k].tried ? `${d[k].right || 0} of ${d[k].tried} right${k === 'guess' ? '' : ` · level ${d[k].level || 1}`}` : 'Not tried yet';
    app.innerHTML = `
    <section class="home">
      <div class="today"><div class="today-text">
        <p class="eyebrow">Drills</p>
        <h1>Train the habits puzzles don't</h1>
        <p class="sub">Every drill and thinking game. My Coach picks the ones for you each day; these are here whenever you want more.</p>
      </div></div>
      ${tabbed('drills', [
        ['openings', 'Openings', 'Play your repertoire into a real game.', [['spar', DRILLS.spar]]],
        ['tactics', 'Tactics', 'See pins, forks and loose pieces at a glance.', [['lines', DRILLS.lines], ['forks', DRILLS.forks], ...['scan', 'threat', 'defend', 'count', 'knight'].map((k) => [k, THINK[k]])]],
        ['endgames', 'Endgames', 'Finish off the games you should win.', [['convert', DRILLS.convert], ['endgames', DRILLS.endgames], ['race', THINK.race]]],
        ['thinking', 'Thinking', 'Train how you look at a position: who is better, which plan, what comes next.', Object.entries(THINK).filter(([k, x]) => !x.hidden && !x.page && !['scan', 'threat', 'defend', 'count', 'knight', 'race'].includes(k))],
      ].map(([id, title, sub, list]) => ({ id, label: title, html: `
      ${id === 'thinking' ? `<a class="theme-card works-card" href="#drill-strengths"><strong>💪 What works for you</strong><span>${esc(THINK.strengths.text)}</span></a>` : ''}
      <p class="hint">${sub}</p>
      <ul class="theme-grid drill-grid">${list.filter(([, x]) => x).map(([k, x]) => `
        <li><a class="theme-card" href="#drill-${k}"><strong>${esc(x.name)}</strong><span>${esc(x.text)}</span><span class="hint">${esc(best[k])}</span></a></li>`).join('')}
      </ul>
      ${id === 'thinking' ? `<form class="card look-form" id="look-form">
        <h2 class="label">Middlegame look</h2>
        <p class="hint">Paste any position (FEN) to see the strength of each piece and Stockfish's top 3 moves, each with the reasons why.</p>
        <label class="visually-hidden" for="look-fen">FEN</label>
        <input id="look-fen" name="fen" autocomplete="off" spellcheck="false" placeholder="r1bq1rk1/pp2bppp/2n1pn2/8/3P4/2NB1N2/PP3PPP/R1BQR1K1 w - - 6 11">
        <div class="row"><button class="btn primary" type="submit">Look at it</button><a class="btn ghost" href="${lookHref('r1bq1rk1/pp2bppp/2n1pn2/8/3P4/2NB1N2/PP3PPP/R1BQR1K1 w - - 6 11')}">Try an example</a></div>
        <p class="form-msg" role="status"></p>
      </form>` : ''}` })))}
      <p class="hint">Positions from the Lichess puzzle database (public domain) and, for Win it from here, from your own games once My Coach has scanned them.</p>
    </section>`;
  }

  function workspace(panelId = 'dr-panel') {
    app.innerHTML = `
    <section class="workspace">
      <div class="board-col">
        <div id="board" class="board-host"></div>
        <div id="evalbar" class="evalbar off">
          <div class="evalbar-track" aria-hidden="true"><span class="evalbar-white"></span></div>
          <p class="evalbar-text"><strong id="eval-score">…</strong> <span id="eval-best"></span></p>
        </div>
      </div>
      <aside class="panel" id="${panelId}" aria-live="polite"></aside>
    </section>`;
  }

  function showEval(whiteCp, mate, text) {
    const bar = document.getElementById('evalbar');
    if (!bar) return;
    bar.classList.remove('off');
    const pct = mate ? (whiteCp > 0 ? 100 : 0) : 100 / (1 + Math.exp(-whiteCp / 250));
    document.querySelector('.evalbar-white').style.width = `${pct.toFixed(1)}%`;
    document.getElementById('eval-score').textContent = mate ? `${whiteCp > 0 ? '' : '-'}M${Math.abs(mate)}` : `${whiteCp > 0 ? '+' : ''}${(whiteCp / 100).toFixed(1)}`;
    document.getElementById('eval-best').textContent = text || '';
  }

  // ------------------------------------------------------------ tap drills (Line spotter, Fork finder)

  async function startTap(kind) {
    workspace();
    const panel = document.getElementById('dr-panel');
    panel.innerHTML = '<p class="loading">Finding positions…</p>';
    let pos;
    try { pos = await loadPositions(); } catch { panel.innerHTML = "<p class=\"empty\">The positions couldn't be loaded. Check your connection and reload.</p>"; return; }
    if (location.hash !== `#drill-${kind}`) return;
    const picked = [];
    for (const fen of shuffle(pos.fens.slice())) {
      if (kind === 'lines') {
        const p = findPins(fen);
        const pinned = new Set(p.map((x) => x.pinned));
        if (pinned.size >= 1 && pinned.size <= 3) picked.push({ fen, answers: pinned, pins: p });
      } else {
        const f = findForks(fen);
        if (f.size >= 1 && f.size <= 2) picked.push({ fen, answers: new Set(f.keys()), forks: f });
      }
      if (picked.length >= ROUND) break;
    }
    board = new Board(document.getElementById('board'), { onSquareClick: tapSquare });
    s = { kind, token: 1, items: picked, i: 0, score: 0, perfect: 0, limit: kind === 'lines' ? 30 : 15, chosen: new Set(), checked: false };
    nextTap();
  }

  function nextTap() {
    clearInterval(s.tick);
    const item = s.items[s.i];
    s.chosen = new Set();
    s.checked = false;
    const c = new Chess(item.fen);
    board.marks = {};
    board.setArrows([]);
    board.setOrientation(s.kind === 'forks' ? c.turn() : 'w');
    board.setGame(c);
    s.deadline = Date.now() + s.limit * 1000;
    s.tick = setInterval(() => {
      const left = s.deadline - Date.now();
      const bar = document.getElementById('dr-time');
      if (bar) bar.style.width = `${Math.max(0, (left / (s.limit * 1000)) * 100)}%`;
      if (left <= 0) checkTap();
    }, 100);
    renderTap();
  }

  function tapSquare(sq) {
    if (!s || s.checked || !s.items) return;
    if (s.chosen.has(sq)) { s.chosen.delete(sq); delete board.marks[sq]; } else { s.chosen.add(sq); board.marks[sq] = 'hint'; }
    play('move');
    board.render();
    renderTap();
  }

  function checkTap() {
    if (!s || s.checked) return;
    clearInterval(s.tick);
    s.checked = true;
    const item = s.items[s.i];
    let right = 0;
    let wrong = 0;
    board.marks = {};
    for (const sq of item.answers) { if (s.chosen.has(sq)) { board.marks[sq] = 'good'; right++; } else board.marks[sq] = 'miss'; }
    for (const sq of s.chosen) if (!item.answers.has(sq)) { board.marks[sq] = 'bad'; wrong++; }
    const perfect = right === item.answers.size && !wrong;
    if (s.kind === 'lines') board.setArrows(item.pins.map((p) => ({ from: p.by, to: p.to, kind: 'answer' })));
    else board.setArrows([...item.forks.entries()].flatMap(([to, f]) => [{ from: f.from, to, kind: 'main' }, ...f.targets.map((t) => ({ from: to, to: t, kind: 'answer' }))]));
    board.render();
    play(perfect ? 'correct' : 'wrong');
    if (perfect) { s.score++; s.limit = Math.max(8, s.limit - (s.kind === 'lines' ? 3 : 1)); } else s.limit = Math.min(s.kind === 'lines' ? 30 : 15, s.limit + 2);
    const explain = s.kind === 'lines'
      ? item.pins.map((p) => `${pieceName(item.fen, p.pinned)} on ${p.pinned} is pinned to the ${pieceName(item.fen, p.to).toLowerCase()} on ${p.to} by the ${pieceName(item.fen, p.by).toLowerCase()} on ${p.by}`).join('. ')
      : [...item.forks.values()].map((f) => `${f.san} attacks ${f.targets.map((t) => `the ${pieceName(item.fen, t).toLowerCase()} on ${t}`).join(' and ')}`).join('. ');
    s.result = { perfect, right, wrong, missed: item.answers.size - right, explain };
    renderTap();
  }

  function pieceName(fen, sq) {
    const p = new Chess(fen).get(sq);
    const n = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' }[p ? p.type : 'p'];
    return p ? `${colorName(p.color)} ${n.toLowerCase()}`.replace(/^./, (x) => x.toUpperCase()) : n;
  }

  function renderTap() {
    const panel = document.getElementById('dr-panel');
    if (!panel || !s) return;
    const info = DRILLS[s.kind];
    if (!s.items.length) { panel.innerHTML = '<p class="empty">No positions found. Reload and try again.</p>'; return; }
    const finished = s.checked && s.i === s.items.length - 1;
    const item = s.items[s.i];
    const turn = new Chess(item.fen).turn();
    const ask = s.kind === 'lines'
      ? `Tap every pinned piece, either colour (${item.answers.size} to find).`
      : `${colorName(turn)} to move. Tap every square where ${colorName(turn)} has a safe fork (${item.answers.size} to find).`;
    let status;
    if (!s.checked) status = { tone: 'ask', title: `${s.i + 1} of ${s.items.length} · ${s.limit}s`, text: ask };
    else if (s.result.perfect) status = { tone: 'good', title: 'All found', text: s.result.explain };
    else status = { tone: 'bad', title: `${s.result.right} found${s.result.missed ? `, ${s.result.missed} missed` : ''}${s.result.wrong ? `, ${s.result.wrong} wrong` : ''}`, text: s.result.explain };
    let summary = '';
    if (finished) {
      const r = record(s.kind);
      r.rounds = (r.rounds || 0) + (s.saved ? 0 : 1);
      const isBest = !s.saved && s.score > (r.best || 0);
      if (!s.saved) { if (isBest) r.best = s.score; logActivity(getData(), `drill:${s.kind}`); persist(); s.saved = true; s.wasBest = isBest; }
      summary = `<div class="status tone-${s.score >= 8 ? 'good' : 'done'}"><p class="status-title">Round done: ${s.score} of ${s.items.length} perfect${s.wasBest ? ' · new best' : ''}</p>
        <p class="status-text">${s.score >= 8 ? 'Sharp. Next round starts with a shorter clock if you keep it up.' : 'Look for pieces lined up with a king or queen behind them: that is where these hide in real games.'}</p></div>`;
    }
    panel.innerHTML = `
      <a class="back" href="#drills">← Drills</a>
      <div class="panel-head">
        <p class="eyebrow">Drill</p>
        <h2 class="panel-title">${esc(info.name)}</h2>
        <p class="meta"><span>Score ${s.score}</span><span>Positions from the Lichess puzzle database</span></p>
      </div>
      <div class="dock">
        <div class="bar drill-clock" aria-hidden="true"><span id="dr-time" style="width:${s.checked ? 0 : 100}%"></span></div>
        <div class="status tone-${status.tone}"><p class="status-title">${esc(status.title)}</p><p class="status-text">${esc(status.text)}</p></div>
        <div class="row dock-actions">
          ${s.checked
            ? (finished ? `<button class="btn primary" type="button" data-dr="again">Another round</button>` : `<button class="btn primary dock-next" type="button" data-dr="next">Next →</button>`)
            : `<button class="btn primary" type="button" data-dr="check">Check</button>`}
        </div>
      </div>
      ${summary}
      <p class="hint">${esc(info.text)} Green: found. Orange: missed. Red: not ${s.kind === 'lines' ? 'pinned' : 'a safe fork'}.</p>`;
  }

  // ------------------------------------------------------------ Win it from here

  async function startConvert() {
    workspace();
    const panel = document.getElementById('dr-panel');
    panel.innerHTML = '<p class="loading">Finding a winning position…</p>';
    let pos;
    try { pos = await loadPositions(); } catch { panel.innerHTML = "<p class=\"empty\">The positions couldn't be loaded. Check your connection and reload.</p>"; return; }
    if (location.hash !== '#drill-convert') return;
    const own = ((getData().coach || {}).winPositions || []).map((p) => ({ ...p, source: 'game' }));
    board = new Board(document.getElementById('board'), {
      canMove: (c) => Boolean(s && s.awaiting && c === s.me),
      onMove: convertMove,
    });
    s = { kind: 'convert', token: 1, queue: [...shuffle(own), ...shuffle(pos.ends.slice())], history: [] };
    nextConvert();
  }

  function renderEndgameList() {
    const won = (drills().endgames || {}).won || {};
    app.innerHTML = `
    <section class="home">
      <a class="back" href="#drills">← Drills</a>
      <div class="today"><div class="today-text">
        <p class="eyebrow">Drill</p>
        <h1>Endgame basics</h1>
        <p class="sub">${esc(DRILLS.endgames.text)} Win each one against full-strength Stockfish. Every position here is a win with good play.</p>
      </div></div>
      <ol class="endgame-list">${ENDGAMES.map((e, i) => `
        <li><a class="theme-card" href="#drill-endgames-${i}"><strong>${won[i] ? '✓ ' : ''}${esc(e.group)}</strong>
          <span>${e.goal === 'mate' ? 'Checkmate the king' : 'Promote the pawn'} · ${e.fen.split(' ')[1] === 'w' ? 'you move first' : 'Stockfish moves first'}</span></a></li>`).join('')}
      </ol>
    </section>`;
  }

  async function startEndgame(i) {
    const e = ENDGAMES[i];
    if (!e) return go('drill-endgames');
    workspace();
    board = new Board(document.getElementById('board'), {
      canMove: (c) => Boolean(s && s.awaiting && c === s.me),
      onMove: convertMove,
    });
    s = { kind: 'convert', token: 1, eg: e, egIndex: i, queue: [{ fen: e.fen, me: 'w', source: 'endgame', eg: true }], history: [] };
    nextConvert();
  }

  async function nextConvert() {
    const token = ++s.token;
    const panel = document.getElementById('dr-panel');
    while (s.queue.length) {
      const cand = s.queue.shift();
      const c = new Chess(cand.fen);
      let r;
      try { r = await analyse(cand.fen, { depth: 12, movetime: 600 }); } catch { panel.innerHTML = "<p class=\"empty\">The engine couldn't start on this device.</p>"; return; }
      if (!s || s.token !== token) return;
      const adv = (c.turn() === cand.me ? 1 : -1) * (r.mate != null ? (r.mate > 0 ? 99999 : -99999) : r.cp || 0);
      if (!cand.eg && (adv < 250 || adv > 1200)) continue; // not clearly winning, or already over
      Object.assign(s, { start: cand, chess: c, me: cand.me, adv, moves: 0, over: null, awaiting: false, played: [] });
      board.marks = {};
      board.setArrows([]);
      board.setOrientation(s.me);
      board.setGame(c);
      showEval((s.me === 'w' ? 1 : -1) * adv, r.mate != null ? Math.abs(r.mate) : null, 'Stockfish');
      if (c.turn() !== s.me) engineConvert(); else { s.awaiting = true; renderConvert(); }
      return;
    }
    panel.innerHTML = '<p class="empty">No more positions this time. Reload for a fresh set.</p>';
  }

  function convertMove(m) {
    if (!s || !s.awaiting) return false;
    let mv;
    try { mv = s.chess.move(m); } catch { return false; }
    s.played.push(mv.san);
    s.moves++;
    s.awaiting = false;
    board.setGame(s.chess, [mv.from, mv.to]);
    if (s.chess.isCheckmate()) return finishConvert('won', s.eg ? 'Checkmate. Endgame won!' : 'Checkmate. Converted!'), true;
    if (s.chess.isStalemate()) return finishConvert('slipped', "Stalemate: their king had no move but wasn't in check, so it's a draw. Leave it a square until the mate."), true;
    if (s.chess.isDraw()) return finishConvert('slipped', 'That is a draw. The win slipped.'), true;
    if (s.eg && s.eg.goal === 'queen' && mv.promotion === 'q') return finishConvert('won', 'Promoted to a queen. Endgame won!'), true;
    engineConvert();
    return true;
  }

  async function engineConvert() {
    const token = ++s.token;
    renderConvert('Stockfish is thinking…');
    const r = await analyse(s.chess.fen(), { movetime: 500 });
    if (!s || s.token !== token) return;
    // Stockfish is to move here, so its score is your advantage reversed.
    const mine = r.mate != null ? (r.mate > 0 ? -99999 : 99999) : -(r.cp || 0);
    s.adv = mine;
    showEval((s.me === 'w' ? 1 : -1) * mine, r.mate != null ? Math.abs(r.mate) : null, `after ${plural(s.moves, 'move')}`);
    if (!s.eg && r.mate != null && r.mate < 0) return finishConvert('won', `Stockfish sees a forced mate for you after ${plural(s.moves, 'move')}. Converted!`);
    if (s.eg && s.eg.goal === 'mate' && r.mate == null && mine < 400) return finishConvert('slipped', 'Your queen or rook is gone, so there is no mate left. Take back and keep your pieces protected.');
    if (mine < 150 && s.moves > 0) return finishConvert('slipped', `Your advantage is down to ${(mine / 100).toFixed(1)}. The win slipped: take back and look for a safer move, or try again.`);
    let mv = null;
    try { mv = s.chess.move(uci(r.best)); } catch { mv = null; }
    if (mv) { s.played.push(mv.san); board.setGame(s.chess, [mv.from, mv.to]); }
    if (s.chess.isCheckmate()) return finishConvert('slipped', 'Checkmate. Stockfish turned it round.');
    if (s.chess.isDraw()) return finishConvert('slipped', 'That is a draw. The win slipped.');
    if (s.eg && s.moves >= 50) return finishConvert('slipped', 'Still not finished after 50 moves. Follow the plan in the tip, step by step, and try again.');
    if (s.moves >= 60) return finishConvert('slipped', 'Still winning after 60 moves, but not finished. Look for trades that make it simple.');
    s.awaiting = true;
    renderConvert(mv ? `Stockfish played ${mv.san}.` : '');
  }

  function finishConvert(result, text) {
    s.over = { result, text };
    s.awaiting = false;
    if (s.eg && !s.counted) {
      const r = record('endgames');
      r.tried = (r.tried || 0) + 1;
      if (result === 'won') (r.won ||= {})[s.egIndex] = true;
      logActivity(getData(), 'drill:endgames');
      s.counted = true;
      persist();
    }
    const r = record('convert');
    if (!s.counted) { r.tried = (r.tried || 0) + 1; if (result === 'won') r.won = (r.won || 0) + 1; logActivity(getData(), 'drill:convert'); s.counted = true; persist(); }
    play(result === 'won' ? 'success' : 'wrong');
    renderConvert();
  }

  function convertBack() {
    if (!s || !s.over || s.over.result === 'won') return;
    s.token++;
    stopEngine();
    // Undo back to before your last move, so it's your turn again.
    s.chess.undo();
    if (s.chess.turn() !== s.me) s.chess.undo();
    s.moves = Math.max(0, s.moves - 1);
    s.over = null;
    s.awaiting = true;
    const h = s.chess.history({ verbose: true });
    const lm = h[h.length - 1];
    board.marks = {};
    board.setGame(s.chess, lm ? [lm.from, lm.to] : null);
    renderConvert('Move taken back. Try a safer move.');
  }

  function renderConvert(note = '') {
    const panel = document.getElementById('dr-panel');
    if (!panel || !s) return;
    const st = s.over
      ? { tone: s.over.result === 'won' ? 'good' : 'bad', title: s.over.result === 'won' ? 'Won' : 'Not converted', text: s.over.text }
      : { tone: s.awaiting ? 'ask' : 'wait', title: s.awaiting ? `${colorName(s.me)} to move` : 'Stockfish is thinking', text: note || (s.eg ? (s.eg.goal === 'mate' ? 'Checkmate the king.' : 'Promote the pawn to a queen.') : `You're about +${(s.adv / 100).toFixed(1)}. Win it: checkmate, or reach a position where Stockfish sees a forced mate for you.`) };
    if (s.eg) {
      const won = Object.keys(record('endgames').won || {}).length;
      panel.innerHTML = `
      <a class="back" href="#drill-endgames">← Endgame basics</a>
      <div class="panel-head">
        <p class="eyebrow">Endgame basics · ${s.egIndex + 1} of ${ENDGAMES.length}</p>
        <h2 class="panel-title">${esc(s.eg.group)}</h2>
        <p class="meta"><span>${s.eg.goal === 'mate' ? 'Checkmate the king' : 'Promote the pawn'}</span><span>${won} of ${ENDGAMES.length} won</span></p>
      </div>
      <div class="dock">
        <div class="status tone-${st.tone}"><p class="status-title">${esc(st.title)}<span class="dock-count">${plural(s.moves, 'move')}</span></p><p class="status-text">${esc(st.text)}</p></div>
        <div class="row dock-actions">
          ${s.over && s.over.result !== 'won' ? '<button class="btn" type="button" data-dr="cv-back">← Back</button>' : ''}
          <button class="btn ghost" type="button" data-dr="cv-retry">Start again</button>
          <button class="btn ${s.over ? 'primary' : ''} dock-next" type="button" data-dr="cv-next">Next endgame →</button>
        </div>
      </div>
      <div class="status tone-ask"><p class="status-title">The plan</p><p class="status-text">${esc(s.eg.tip)}</p></div>`;
      return;
    }
    const r = record('convert');
    panel.innerHTML = `
      <a class="back" href="#drills">← Drills</a>
      <div class="panel-head">
        <p class="eyebrow">Drill</p>
        <h2 class="panel-title">Win it from here</h2>
        <p class="meta"><span>${s.start.source === 'game' ? 'From one of your games' : 'From the end of a Lichess puzzle'}</span><span>${r.won || 0} won of ${r.tried || 0}</span></p>
      </div>
      <div class="dock">
        <div class="status tone-${st.tone}"><p class="status-title">${esc(st.title)}<span class="dock-count">${plural(s.moves, 'move')}</span></p><p class="status-text">${esc(st.text)}</p></div>
        <div class="row dock-actions">
          ${s.over && s.over.result !== 'won' ? '<button class="btn" type="button" data-dr="cv-back">← Back</button>' : ''}
          <button class="btn ghost" type="button" data-dr="cv-retry">Start again</button>
          <button class="btn ${s.over ? 'primary' : ''} dock-next" type="button" data-dr="cv-next">New position →</button>
        </div>
      </div>
      <p class="hint">How to convert: trade pieces (not pawns) when you're ahead, keep every piece protected, push your extra pawn once the board is quieter, and check what each move allows before you play it.</p>`;
  }

  // ------------------------------------------------------------ Opening sparring

  // Six playing strengths. 1500 and up use Stockfish's own rating setting. Below its lowest (1320) it thinks
  // less and sometimes plays a careless move, so those ratings are estimates and shown as "about".
  const LEVEL = {
    600: { name: 'About 600', skill: 0, depth: 1, careless: 0.3 },
    900: { name: 'About 900', skill: 0, depth: 2, careless: 0.12 },
    1200: { name: 'About 1200', skill: 1, depth: 4, careless: 0.04 },
    1500: { name: '1500', elo: 1500 },
    1800: { name: '1800', elo: 1800 },
    2200: { name: '2200', elo: 2200 },
  };
  const OLD_LEVEL = { easy: 900, medium: 1200, hard: 2200 };
  /** The saved level, or the one nearest your rating (from My Coach), or 1200. */
  function sparLevel() {
    const saved = (drills().spar || {}).level;
    if (LEVEL[saved]) return Number(saved);
    if (OLD_LEVEL[saved]) return OLD_LEVEL[saved];
    const c = getData().coach || {};
    const r = (c.mode === 'manual' && c.manual ? c.manual.ratings : c.report && c.report.ratings) || {};
    const mine = r.Rapid || r.Blitz || r.Daily || r.Bullet;
    if (!mine) return 1200;
    return Number(Object.keys(LEVEL).sort((a, b) => Math.abs(a - mine) - Math.abs(b - mine))[0]);
  }

  function renderSparList() {
    const reps = getData().repertoires;
    const lvl = sparLevel();
    app.innerHTML = `
    <section class="home">
      <a class="back" href="#drills">← Drills</a>
      <div class="section-head"><h2 class="section-title">Opening sparring</h2>
        <p class="hint">${esc(DRILLS.spar.text)} If you play a move that isn't in your repertoire, you'll be shown the move you prepared.</p></div>
      <div class="row"><label for="spar-level">Stockfish after the book</label>
        <select id="spar-level">${Object.entries(LEVEL).map(([k, v]) => `<option value="${k}" ${Number(k) === lvl ? 'selected' : ''}>${v.name}</option>`).join('')}</select></div>
      <p class="hint">The ratings are close to chess.com ratings. Below 1500 they're estimates.</p>
      ${reps.length ? `<ul class="reps">${reps.map((r) => `
        <li class="rep"><div class="rep-main"><h3>${esc(r.name)}</h3><p class="meta"><span>${r.color === 'w' ? 'White' : 'Black'}</span><span>${plural(R.stats(r).positions, 'move')}</span></p></div>
          <div class="rep-actions"><a class="btn primary" href="#drill-spar-${esc(r.id)}">Spar</a></div></li>`).join('')}</ul>`
        : '<p class="empty">No repertoires yet. Add one on the Repertoires page, or build one from My Coach.</p>'}
    </section>`;
  }

  function startSpar(id) {
    const rep = getData().repertoires.find((r) => r.id === id);
    if (!rep) return go('drill-spar');
    workspace();
    const level = sparLevel();
    board = new Board(document.getElementById('board'), {
      canMove: (c) => Boolean(s && s.awaiting && c === s.me),
      onMove: sparMove,
    });
    s = { kind: 'spar', token: 1, rep, me: rep.color, level, chess: new Chess(), book: true, wrong: 0, awaiting: false, note: '', over: null, reach: new Map() };
    board.setOrientation(s.me);
    board.setGame(s.chess);
    sparTurn();
  }

  /** How many of your prepared positions lie beyond a position: opponent replies with more preparation come up more often. */
  function reach(key, depth = 0) {
    if (s.reach.has(key)) return s.reach.get(key);
    s.reach.set(key, 1);
    let n = R.isUserPosition(s.rep, key) ? 1 : 0;
    if (depth < 40) for (const [, e] of R.edges(s.rep, key)) n += reach(e.to, depth + 1);
    s.reach.set(key, n);
    return n;
  }

  function sparTurn() {
    if (!s || s.over) return;
    const c = s.chess;
    if (c.isGameOver()) return endSpar();
    const key = R.posKey(c.fen());
    const options = s.book ? R.edges(s.rep, key) : [];
    if (s.book && !options.length) {
      s.book = false;
      s.pending = `That's the end of your repertoire after ${plural(Math.ceil(c.history().length / 2), 'move')}. Now play on against Stockfish (${LEVEL[s.level].name}).`;
    }
    if (c.turn() === s.me) {
      if (s.pending) { s.note = `${s.note ? `${s.note} ` : ''}${s.pending}`; s.pending = ''; }
      s.awaiting = true;
      return renderSpar();
    }
    s.awaiting = false;
    renderSpar();
    const token = ++s.token;
    if (s.book) {
      const weighted = options.map(([san, e]) => ({ san, w: Math.max(1, reach(e.to)) }));
      let r = Math.random() * weighted.reduce((a, o) => a + o.w, 0);
      const pick = weighted.find((o) => (r -= o.w) < 0) || weighted[0];
      s.timer = setTimeout(() => { if (s && s.token === token) applySpar(pick.san, true); }, 350);
    } else {
      const L = LEVEL[s.level];
      Promise.all([analyse(c.fen(), L.elo ? { movetime: 500, elo: L.elo } : { depth: L.depth, skill: L.skill }), new Promise((ok) => setTimeout(ok, 450))]).then(([r]) => {
        if (!s || s.token !== token) return;
        // The lower levels sometimes play a careless move, as players at that rating do.
        const moves = c.moves({ verbose: true });
        if (L.careless && Math.random() < L.careless && moves.length > 1) { const m = moves[Math.floor(Math.random() * moves.length)]; return applySpar({ from: m.from, to: m.to, promotion: m.promotion }, false); }
        applySpar(uci(r.best), false);
      }).catch(() => { s.note = "The engine couldn't start on this device."; renderSpar(); });
    }
  }

  function applySpar(m, fromBook) {
    let mv;
    try { mv = s.chess.move(m); } catch { return; }
    board.setGame(s.chess, [mv.from, mv.to]);
    s.note = `${s.pending ? `${s.pending} ` : ''}${fromBook ? `Your opponent played ${mv.san}.` : `Stockfish played ${mv.san}.`}`;
    s.pending = '';
    sparTurn();
  }

  function sparMove(m) {
    if (!s || !s.awaiting) return false;
    const c = s.chess;
    const key = R.posKey(c.fen());
    if (s.book) {
      const prepared = R.edges(s.rep, key);
      let test;
      try { test = new Chess(c.fen()).move(m); } catch { return false; }
      const hit = prepared.find(([san]) => san === test.san);
      if (!hit) {
        s.wrong++;
        board.mark(m.to, 'bad', 600);
        const [san, e] = prepared[0];
        s.note = `Your repertoire plays ${san} here. Try again.`;
        if (s.wrong >= 2) board.setArrows([{ from: e.uci.slice(0, 2), to: e.uci.slice(2, 4), kind: 'learn' }]);
        renderSpar();
        return false;
      }
      s.wrong = 0;
      board.setArrows([]);
    }
    const mv = c.move(m);
    s.awaiting = false;
    board.setGame(c, [mv.from, mv.to]);
    s.note = '';
    sparTurn();
    return true;
  }

  function sparBack() {
    if (!s || s.book) return;
    s.token++;
    stopEngine();
    s.over = null;
    const c = s.chess;
    c.undo();
    if (c.turn() !== s.me && c.history().length) c.undo();
    const h = c.history({ verbose: true });
    const lm = h[h.length - 1];
    board.setGame(c, lm ? [lm.from, lm.to] : null);
    s.note = 'Move taken back.';
    s.awaiting = c.turn() === s.me;
    if (!s.awaiting) sparTurn(); else renderSpar();
  }

  async function endSpar(byUser = false) {
    s.token++;
    s.awaiting = false;
    const c = s.chess;
    const r = record('spar');
    if (!s.counted) { r.games = (r.games || 0) + 1; logActivity(getData(), 'drill:spar'); s.counted = true; persist(); }
    if (c.isCheckmate()) s.over = { tone: c.turn() === s.me ? 'bad' : 'good', text: c.turn() === s.me ? 'Checkmate. Stockfish wins.' : 'Checkmate. You win!' };
    else if (c.isDraw()) s.over = { tone: 'done', text: 'Draw.' };
    else s.over = { tone: 'wait', text: 'Stockfish is judging the position…' };
    renderSpar();
    if (!c.isGameOver()) {
      const token = s.token;
      const res = await analyse(c.fen(), { depth: 14, movetime: 1500 });
      if (!s || s.token !== token) return;
      const w = whiteScore(res, c.turn());
      const mine = s.me === 'w' ? w : -w;
      showEval(w, res.mate != null ? (c.turn() === 'w' ? res.mate : -res.mate) : null, 'final position');
      s.over = {
        tone: mine >= 100 ? 'good' : mine <= -100 ? 'bad' : 'done',
        text: res.mate != null ? (mine > 0 ? 'Stockfish sees a forced mate for you.' : 'Stockfish sees a forced mate against you.') :
          `You finished ${mine >= 0 ? '+' : ''}${(mine / 100).toFixed(1)} after ${plural(Math.ceil(c.history().length / 2), 'move')}. ${mine >= 100 ? 'Good game.' : mine <= -100 ? 'Look back at where it went wrong: was it in the book, or after?' : 'About level.'}`,
      };
      renderSpar();
    }
    if (byUser) play('success');
  }

  function renderSpar() {
    const panel = document.getElementById('dr-panel');
    if (!panel || !s) return;
    const c = s.chess;
    const moves = c.history();
    const line = moves.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m)).join(' ');
    const st = s.over
      ? { tone: s.over.tone, title: 'Game over', text: s.over.text }
      : { tone: s.awaiting ? 'ask' : 'wait', title: s.awaiting ? `${colorName(s.me)} to move` : (s.book ? 'Your opponent is replying' : 'Stockfish is thinking'), text: s.note || (s.book ? 'Play the move from your repertoire.' : 'Your move.') };
    panel.innerHTML = `
      <a class="back" href="#drill-spar">← Opening sparring</a>
      <div class="panel-head">
        <p class="eyebrow">${s.book ? 'In your repertoire' : `Against Stockfish · ${esc(LEVEL[s.level].name)}`}</p>
        <h2 class="panel-title">${esc(s.rep.name)}</h2>
        <p class="meta"><span>${s.me === 'w' ? 'You play White' : 'You play Black'}</span><span>${plural(Math.ceil(moves.length / 2), 'move')}</span></p>
      </div>
      <div class="dock">
        <div class="status tone-${st.tone}"><p class="status-title">${esc(st.title)}</p><p class="status-text">${esc(st.text)}</p></div>
        <div class="row dock-actions">
          ${!s.book && !s.over ? `<button class="btn" type="button" data-dr="sp-back" ${s.awaiting ? '' : 'disabled'}>← Back</button>` : ''}
          ${s.over ? '' : `<button class="btn ghost" type="button" data-dr="sp-finish" ${s.book ? 'disabled' : ''}>Finish here</button>`}
          <button class="btn ${s.over ? 'primary' : 'ghost'} dock-next" type="button" data-dr="sp-new">New game</button>
        </div>
      </div>
      ${line ? `<p class="line">${esc(line)}</p>` : ''}`;
  }

  // ------------------------------------------------------------ events

  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-dr]');
    if (!el || el.disabled || !s) return;
    const act = el.dataset.dr;
    if (act === 'check') checkTap();
    else if (act === 'next') { s.i++; nextTap(); }
    else if (act === 'again') render(`drill-${s.kind}`);
    else if (act === 'cv-next' && s.eg) { stopEngine(); go(`drill-endgames-${(s.egIndex + 1) % ENDGAMES.length}`); }
    else if (act === 'cv-next') { stopEngine(); s.counted = false; nextConvert(); }
    else if (act === 'cv-retry') { stopEngine(); s.queue.unshift(s.start); s.counted = false; s.moves = 0; nextConvert(); }
    else if (act === 'cv-back') convertBack();
    else if (act === 'sp-back') sparBack();
    else if (act === 'sp-finish') endSpar(true);
    else if (act === 'sp-new') startSpar(s.rep.id);
  });

  app.addEventListener('change', (e) => {
    if (e.target.id === 'spar-level') { record('spar').level = Number(e.target.value); persist(); }
  });

  return { render, cleanup };
}
