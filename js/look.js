// Piece strength, preferred moves and plain reasons.
// Stockfish (js/engine.js) chooses and scores the moves. js/strength.js only rates the
// pieces and says why a move helps or hurts: its numbers are a hand-made guide.
//
// Used by: the Look at this position page (#look-<fen>), the answer box after a move in
// the thinking games, the shown answer in opening training, and links from drills,
// puzzles and Add your game.

import { PS } from './strength.js';
import { analyse } from './engine.js';

const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sqs = (list) => (list || []).map((q) => PS.sqn(q)).filter((v, i, a) => a.indexOf(v) === i).join(' ');

/** A Stockfish info line ({cp, mate}) as strength.js's score for the side to move. */
export function psScore(info) {
  if (!info) return 0;
  if (info.mate != null) return info.mate > 0 ? PS.MATE - (2 * info.mate - 1) : -(PS.MATE - 2 * Math.abs(info.mate));
  return info.cp || 0;
}

/** Stockfish's UCI moves as strength.js move numbers, matched against the legal moves. */
function pvMoves(fen, uciList) {
  const p = PS.fromFen(fen);
  const out = [];
  for (const u of uciList || []) {
    const m = PS.legal(p).find((x) => PS.sqn(PS.FR(x)) === u.slice(0, 2) && PS.sqn(PS.TO(x)) === u.slice(2, 4) && (!u[4] || ' pnbrqk'[PS.PR(x)] === u[4]));
    if (m === undefined) break;
    out.push(m);
    PS.make(p, m);
  }
  return out;
}

/** Reasons for one move: { good:[{txt, sq}], bad:[...] }. info is Stockfish's line for it (optional). */
export function reasonsFor(fen, uci, info) {
  try {
    const pv = pvMoves(fen, info && info.pv && info.pv[0] === uci ? info.pv : [uci]);
    if (!pv.length) return { good: [], bad: [] };
    const p = PS.fromFen(fen);
    return PS.explain(p, pv[0], info ? { score: psScore(info), pv } : undefined);
  } catch {
    return { good: [], bad: [] };
  }
}

export const sanOf = (fen, uci) => {
  try { const p = PS.fromFen(fen); const m = pvMoves(fen, [uci])[0]; return m === undefined ? uci : PS.san(p, m); } catch { return uci; }
};

/** A list of reasons; tapping one lights up its squares on the board. */
export function reasonsHtml(r, { max = 3 } = {}) {
  // A move with a real downside doesn't get the filler ("a quiet move…", "one idea to follow up…").
  const good = r.bad.length ? r.good.filter((x) => x.w > 0) : r.good;
  const items = [
    ...good.slice(0, max).map((x) => ({ ...x, tone: 'good' })),
    ...r.bad.slice(0, 2).map((x) => ({ ...x, tone: 'bad' })),
  ];
  if (!items.length) return '';
  return `<ul class="ps-reasons">${items.map((x) => `<li class="ps-${x.tone}"><button type="button" class="ps-reason" data-ps-sq="${sqs(x.sq)}"><span class="ps-sign" aria-hidden="true">${x.tone === 'good' ? '+' : '−'}</span>${esc(x.txt)}</button></li>`).join('')}</ul>`;
}

/** Pawns, signed, for display: +0.8, −1.2, mate in 3. */
export function pawns(info) {
  if (!info) return '';
  if (info.mate != null) return info.mate > 0 ? `mate in ${info.mate}` : `mated in ${-info.mate}`;
  const v = (info.cp || 0) / 100;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
}

const cpOf = (info) => (info.mate != null ? (info.mate > 0 ? 100000 - info.mate : -100000 - info.mate) : info.cp || 0);

/**
 * The box shown after the user's move in a thinking game: why it helps or hurts, and, if
 * it was a real mistake, what it costs, their best reply and why Stockfish's move is better.
 * lines: Stockfish MultiPV lines for the position before the move (best first).
 */
export function afterMoveHtml(fen, uci, lines) {
  const mine = lines.find((l) => l.pv && l.pv[0] === uci);
  const best = lines[0];
  const out = [];
  const r = reasonsFor(fen, uci, mine);
  const list = reasonsHtml(r);
  if (list) out.push(`<p class="ps-head">Why <strong>${esc(sanOf(fen, uci))}</strong></p>${list}`);
  if (mine && best && best.pv[0] !== uci) {
    const loss = cpOf(best) - cpOf(mine);
    if (loss >= 50) {
      const reply = mine.pv[1] ? sanOf(fenAfter(fen, uci), mine.pv[1]) : null;
      const n = (loss / 100).toFixed(1);
      const cost = mine.mate != null && mine.mate < 0 ? 'It lets your opponent force checkmate.' : best.mate != null && best.mate > 0 ? 'It misses a forced checkmate.' : `It costs about ${n === '1.0' ? 'a pawn' : `${n} pawns`}.`;
      out.push(`<p class="ps-cost">${esc(cost)}${reply ? ` Their best reply: <strong>${esc(reply)}</strong>.` : ''}</p>`);
      const rb = reasonsHtml(reasonsFor(fen, best.pv[0], best), { max: 2 });
      if (rb) out.push(`<p class="ps-head">Why Stockfish prefers <strong>${esc(sanOf(fen, best.pv[0]))}</strong></p>${rb}`);
    }
  }
  return out.length ? `<div class="ps-box">${out.join('')}${lookLink(fen)}</div>` : lookLink(fen);
}

function fenAfter(fen, uci) {
  const p = PS.fromFen(fen);
  const m = pvMoves(fen, [uci])[0];
  if (m !== undefined) PS.make(p, m);
  return PS.toFen(p);
}

/** Reasons for a move with no Stockfish line (opening training: the repertoire move). */
export function plainReasons(fen, uci) {
  const r = reasonsFor(fen, uci);
  return r.good.slice(0, 2).map((x) => x.txt);
}

export const lookHref = (fen) => `#look-${encodeURIComponent(fen.trim().replace(/\s+/g, '_'))}`;
export const lookLink = (fen, label = 'Look at this position') => (fen ? `<p class="ps-look"><a class="btn small ghost" href="${lookHref(fen)}">${label} →</a></p>` : '');
export const fenFromHash = (h) => decodeURIComponent(h).replace(/_/g, ' ');

/** Strength badges for a board: square -> { text, kind }. */
export function badgesFor(fen) {
  const out = {};
  for (const x of PS.strength(PS.fromFen(fen))) {
    const sq = PS.sqn(x.q);
    if (x.t === 6) continue;
    const kind = x.d >= 0.25 ? 'strong' : x.d <= -0.25 ? 'poor' : 'ok';
    if (x.t === 1 && kind === 'ok') continue; // ordinary pawns: no badge, less clutter
    out[sq] = { text: x.val.toFixed(1).replace(/\.0$/, ''), kind };
  }
  return out;
}

const NAME = ['', 'Pawn', 'Knight', 'Bishop', 'Rook', 'Queen', 'King'];

/** What helps and hurts the piece on a square, for the Look page. */
export function pieceHtml(fen, sq) {
  const x = PS.strength(PS.fromFen(fen)).find((y) => PS.sqn(y.q) === sq);
  if (!x) return '';
  const side = x.s > 0 ? 'White' : 'Black';
  const helps = x.T.filter((t) => t.v > 0).sort((a, b) => b.v - a.v);
  const hurts = x.T.filter((t) => t.v < 0).sort((a, b) => a.v - b.v);
  const row = (t, tone) => `<li class="ps-${tone}"><button type="button" class="ps-reason" data-ps-sq="${sqs([x.q, ...(t.sq || [])])}"><span class="ps-sign" aria-hidden="true">${tone === 'good' ? '+' : '−'}</span>${esc(t.txt)} <span class="ps-num">${t.v > 0 ? '+' : '−'}${Math.abs(t.v).toFixed(2).replace(/0$/, '')}</span></button></li>`;
  const head = x.t === 6 ? `${side} king on ${sq}` : `${side} ${NAME[x.t].toLowerCase()} on ${sq}: strength <strong>${x.val}</strong> <span class="hint">(a ${NAME[x.t].toLowerCase()} is usually ${x.base})</span>`;
  const body = helps.length || hurts.length
    ? `<ul class="ps-reasons">${helps.map((t) => row(t, 'good')).join('')}${hurts.map((t) => row(t, 'bad')).join('')}</ul>`
    : '<p class="hint">Nothing special helps or hurts it here.</p>';
  return `<p class="ps-head">${head}</p>${body}`;
}

/** Worst piece (not king, not pawn) for each side, by strength against its usual value. */
export function worstPieces(fen) {
  const all = PS.strength(PS.fromFen(fen)).filter((x) => x.t > 1 && x.t < 6);
  const pick = (s) => all.filter((x) => x.s === s).sort((a, b) => a.d - b.d)[0];
  return { w: pick(1), b: pick(-1) };
}

/** Stockfish's top three moves, with reasons. */
export async function topMoves(fen, { onUpdate } = {}) {
  const r = await analyse(fen, { multipv: 3, depth: 14, movetime: 3000 });
  const lines = (r.lines || []).filter((l) => l.pv && l.pv[0]).slice(0, 3);
  if (onUpdate) onUpdate(lines);
  return lines;
}

export function topMovesHtml(fen, lines) {
  if (!lines.length) return '<p class="hint">No legal moves here.</p>';
  const side = fen.split(' ')[1] === 'w' ? 'White' : 'Black';
  return `${summaryHtml(fen, lines)}<ol class="ps-top">${lines.map((l) => {
    const r = reasonsFor(fen, l.pv[0], l);
    const extra = pawnPlanReason(fen, l.pv[0]);
    if (extra) r.good = [extra, ...r.good.filter((x) => x.w > 0)];
    return `<li><p class="ps-move"><strong>${esc(sanOf(fen, l.pv[0]))}</strong> <span class="ps-eval" title="Stockfish's score for ${side}, the side to move">${esc(pawns(l))} for ${side}</span></p>${reasonsHtml(r, { max: 2 })}</li>`;
  }).join('')}</ol>`;
}

// ---------------------------------------------------------------- passed pawns and the plan in words

const FILES = 'abcdefgh';

/** Passed pawns of colour c ('w'|'b'): [{ sq, file, rank }]. */
function passedPawns(fen, c) {
  const rows = fen.split(' ')[0].split('/');
  const pawnsOf = { w: [], b: [] };
  rows.forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += Number(ch); continue; }
      if (ch === 'P') pawnsOf.w.push({ f, r: 8 - i });
      if (ch === 'p') pawnsOf.b.push({ f, r: 8 - i });
      f++;
    }
  });
  const them = c === 'w' ? 'b' : 'w';
  return pawnsOf[c].filter((p) => !pawnsOf[them].some((q) => Math.abs(q.f - p.f) <= 1 && (c === 'w' ? q.r > p.r : q.r < p.r)))
    .map((p) => ({ sq: FILES[p.f] + p.r, file: p.f, rank: p.r }));
}

/** A clearer reason for pawn-plan moves: pushing a passed pawn, or a rook moving up to support one. */
function pawnPlanReason(fen, uci) {
  const c = fen.split(' ')[1];
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const piece = pieceAt(fen, from);
  if (!piece) return null;
  const passed = passedPawns(fen, c);
  if (piece.toLowerCase() === 'p' && passed.some((p) => p.sq === from)) {
    return { txt: `Pushes the passed ${from[0]}-pawn towards queening`, sq: [from, to], w: 1 };
  }
  if (piece.toLowerCase() === 'r') {
    const fF = FILES.indexOf(from[0]); const fR = Number(from[1]);
    const tF = FILES.indexOf(to[0]); const tR = Number(to[1]);
    const ahead = (p, r) => (c === 'w' ? r > p.rank : r < p.rank);
    for (const p of passed) {
      // Standing in front of its own passed pawn, then stepping off its path.
      if (fF === p.file && ahead(p, fR) && !(tF === p.file && ahead(p, tR))) return { txt: `The rook clears the way for the passed ${p.sq[0]}-pawn`, sq: [to, p.sq], w: 1 };
      // Behind the pawn on its file: the best place for a rook.
      if (tF === p.file && !ahead(p, tR) && fF !== p.file) return { txt: `The rook gets behind the passed ${p.sq[0]}-pawn to push it on`, sq: [to, p.sq], w: 1 };
    }
  }
  return null;
}

function pieceAt(fen, sq) {
  const rows = fen.split(' ')[0].split('/');
  const row = rows[8 - Number(sq[1])];
  let f = 0;
  for (const ch of row) {
    if (/\d/.test(ch)) { f += Number(ch); continue; }
    if (f === FILES.indexOf(sq[0])) return ch;
    f++;
  }
  return null;
}

/** One line on who stands better and what the plan is, from Stockfish's best line. */
function summaryHtml(fen, lines) {
  const c = fen.split(' ')[1];
  const side = c === 'w' ? 'White' : 'Black';
  const opp = c === 'w' ? 'Black' : 'White';
  const best = lines[0];
  let who;
  if (best.mate != null) who = best.mate > 0 ? `${side} has a forced mate.` : `${opp} has a forced mate.`;
  else {
    const v = (best.cp || 0) / 100;
    const a = Math.abs(v);
    const lead = a >= 3 ? `winning by about ${Math.round(a)} pawns` : a >= 1.5 ? 'clearly better' : 'a little better';
    who = a < 0.5 ? 'The position is about level.' : `${v > 0 ? side : opp} is ${lead}.`;
  }
  const forcing = lines.some((l) => { const san = sanOf(fen, l.pv[0]); return /[x+#]/.test(san); });
  const passed = passedPawns(fen, c);
  const behind = best.mate != null ? best.mate < 0 : (best.cp || 0) <= -150;
  const plan = behind ? 'These moves hold on best: look for active defence and chances to trade.'
    : forcing ? 'Look at checks and captures first: a forcing move is among the best.'
    : passed.length ? `There's no tactic here, so the plan is to improve pieces and push the passed ${passed.map((p) => p.sq[0]).filter((x, i, a) => a.indexOf(x) === i).join(' and ')}-pawn${passed.length > 1 ? 's' : ''}.`
    : "There's no tactic here, so the plan is to improve your worst piece.";
  return `<p class="ps-summary"><strong>${esc(who)}</strong> ${esc(plan)}</p>`;
}

/** Light up a reason's squares on the nearest board. Call once at start-up. */
export function wireReasons() {
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ps-sq]');
    if (!b) return;
    const board = document.querySelector('.board')?._board;
    if (!board) return;
    const list = b.dataset.psSq.split(' ').filter(Boolean);
    const again = b.classList.contains('on');
    document.querySelectorAll('.ps-reason.on').forEach((x) => x.classList.remove('on'));
    if (again) { board.setLit([]); return; }
    b.classList.add('on');
    board.setLit(list);
  });
}

// ---------------------------------------------------------------- the Look at this position page
// One short step at a time: who's better, what's the danger, your worst piece, your move,
// then Stockfish's top 3 one card at a time. Stockfish starts thinking straight away.

const BADGE_KEY = 'book-moves:look-badges'; // on/off switch for the strength badges (this browser only)
const badgesOn = () => { try { return localStorage.getItem(BADGE_KEY) !== 'off'; } catch { return true; } };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PNAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const colour = (c) => (c === 'w' ? 'White' : 'Black');

/** Material for each side, in pawns. */
function material(fen) {
  const out = { w: 0, b: 0 };
  for (const ch of fen.split(' ')[0]) if (/[pnbrq]/i.test(ch)) out[ch === ch.toUpperCase() ? 'w' : 'b'] += VAL[ch.toLowerCase()];
  return out;
}

/** What the other side threatens to win if it were their move: [{ from, to, san, captured, gain }], biggest first. */
export function threatsTo(fen, Chess) {
  const f = fen.split(' ');
  f[1] = f[1] === 'w' ? 'b' : 'w';
  f[3] = '-';
  let opp;
  try { opp = new Chess(f.join(' ')); } catch { return []; }
  const best = new Map();
  for (const m of opp.moves({ verbose: true })) {
    if (!m.captured || m.captured === 'k') continue;
    const after = new Chess(opp.fen());
    after.move(m);
    const back = after.moves({ verbose: true }).some((x) => x.to === m.to);
    const gain = back ? VAL[m.captured] - VAL[m.piece] : VAL[m.captured];
    if (gain >= 1 && (!best.has(m.to) || best.get(m.to).gain < gain)) best.set(m.to, { from: m.from, to: m.to, san: m.san, captured: m.captured, gain });
  }
  return [...best.values()].sort((a, b) => b.gain - a.gain);
}

/** Render #look-<fen>. Board is js/board.js's class, Chess is chess.js. */
export function renderLook(app, fen0, { Board, Chess, onStudied }) {
  const studied = new Set(); // positions counted towards the plan's Middlegame look task
  let game;
  try { game = new Chess(fen0); PS.fromFen(fen0); } catch {
    app.innerHTML = `<section class="home"><a class="back" href="#drills">← Drills</a><p class="empty">That position couldn't be read. Check the FEN and try again.</p></section>`;
    return () => {};
  }
  const history = [];
  let tag = 0;
  let st = null; // this position: { fen, me, step, lines, ... }
  app.innerHTML = `
  <section class="workspace look-page">
    <div class="board-col"><div id="board" class="board-host"></div></div>
    <aside class="panel look-panel">
      <a class="back" href="#drills" data-lk-back>← Back</a>
      <div class="panel-head">
        <p class="eyebrow">Middlegame look</p>
        <h1 class="panel-title">Look at this position</h1>
        <p class="meta" id="lk-turn"></p>
      </div>
      <div class="dock tk-dock">
        <p class="tk-mini"><a href="#drills" data-lk-back aria-label="Back">←</a><strong>Middlegame look</strong><span id="lk-turn-mini"></span></p>
        <div id="lk-step" aria-live="polite"></div>
        <details class="tk-how"><summary>How it works</summary>
          <label class="switch-row"><input type="checkbox" id="lk-badges" ${badgesOn() ? 'checked' : ''}> Show piece strength numbers once you've picked your worst piece</label>
          <p class="hint">On the top 3, tap any piece to see what helps or hurts it.</p>
          <p class="hint">Stockfish 17.1 picks and scores the moves, on this device. The strength numbers and reasons come from simple rules (safe squares, outposts, open files, pawns, king safety), so treat them as a guide, not the engine's verdict.</p>
        </details>
      </div>
    </aside>
  </section>`;
  const board = new Board(document.getElementById('board'), {
    captures: true,
    canMove: (c) => Boolean(st && st.step === 'move' && c === st.me),
    onMove: (m) => { yourMove(m); return false; },
  });
  board.setOrientation(game.turn());
  const tapMode = (fn) => { board.opts.onSquareClick = fn || undefined; };

  const box = () => document.getElementById('lk-step');
  const status = (tone, title, text = '') => `<div class="status tone-${tone}"><p class="status-title">${title}</p>${text ? `<p class="status-text">${text}</p>` : ''}</div>`;
  const row = (...btns) => `<div class="row dock-actions">${btns.filter(Boolean).join('')}</div>`;
  const btn = (act, label, cls = '') => `<button class="btn ${cls}" type="button" data-lk="${act}">${label}</button>`;
  const numbersShown = () => st.numbers && badgesOn();

  function scoreWhite(l) { // Stockfish's score from White's side, in pawns (mate as ±99)
    const v = l.mate != null ? (l.mate > 0 ? 99 : -99) : (l.cp || 0) / 100;
    return st.me === 'w' ? v : -v;
  }
  const verdict = (l) => {
    const v = scoreWhite(l);
    const a = Math.abs(v);
    if (a >= 99) return `${v > 0 ? 'White' : 'Black'} has a forced mate`;
    if (a < 0.5) return 'It is about level';
    return `${v > 0 ? 'White' : 'Black'} is ${a >= 3 ? `winning, by about ${Math.round(a)} pawns` : a >= 1.5 ? 'clearly better' : 'a little better'}`;
  };

  function start(lastMove, step = 'who') {
    const fen = game.fen();
    st = { fen, me: game.turn(), step, lines: null, top: 0, numbers: false, guessWho: null, your: null, danger: threatsTo(fen, Chess), last: lastMove || null };
    board.setGame(game, lastMove);
    board.setBadges({});
    board.setArrows([]);
    board.setLit([]);
    document.getElementById('lk-turn').innerHTML = `<span>${colour(st.me)} to move</span>`;
    document.getElementById('lk-turn-mini').textContent = `${colour(st.me)} to move`;
    const my = ++tag;
    if (game.isGameOver()) { box().innerHTML = status('done', game.isCheckmate() ? 'Checkmate' : 'The game is over here') + undoRow(); return; }
    topMoves(fen).then((lines) => {
      if (my !== tag || !st || st.fen !== fen) return;
      st.lines = lines;
      draw();
    }).catch(() => { if (my === tag) { st.lines = []; st.failed = true; draw(); } });
    draw();
  }

  const undoRow = () => (history.length ? row(btn('undo', '← Undo move'), btn('flip', 'Flip board', 'ghost')) : row(btn('flip', 'Flip board', 'ghost')));
  const waiting = () => (st.lines ? '' : '<p class="hint"><span class="spinner" aria-hidden="true"></span> Stockfish is looking…</p>');

  function draw() {
    const el = box();
    if (!el || !st) return;
    tapMode(null);
    board.setLit([]);
    if (numbersShown()) board.setBadges(badgesFor(st.fen)); else board.setBadges({});
    const opp = colour(st.me === 'w' ? 'b' : 'w');
    const step = st.step;

    if (step === 'who') {
      if (st.guessWho === null) {
        el.innerHTML = status('ask', "Who's better here?", 'Count the material, then look at the pieces and the kings.')
          + row(btn('who-w', 'White'), btn('who-l', 'About level'), btn('who-b', 'Black'));
        return;
      }
      if (!st.lines) { el.innerHTML = status('wait', 'Checking with Stockfish…') + waiting(); return; }
      if (!st.lines.length) { el.innerHTML = status('bad', "Stockfish couldn't start on this device") + undoRow(); return; }
      const v = scoreWhite(st.lines[0]);
      const answer = v >= 0.5 ? 'w' : v <= -0.5 ? 'b' : 'l';
      const close = Math.abs(v) < 1 && (st.guessWho === 'l' || answer === 'l');
      const ok = st.guessWho === answer || close;
      const m = material(st.fen);
      const diff = m.w - m.b;
      const matText = diff === 0 ? 'Material is level' : `${diff > 0 ? 'White' : 'Black'} is ${Math.abs(diff) === 1 ? 'a pawn' : `${Math.abs(diff)} pawns' worth`} up in material`;
      const agree = (diff > 0 && v > 0.5) || (diff < 0 && v < -0.5) || (diff === 0 && Math.abs(v) < 0.5);
      el.innerHTML = status(ok ? 'good' : 'bad', `${ok ? 'Right' : 'Not quite'}: ${esc(verdict(st.lines[0]))}.`,
        `${matText}${agree ? '.' : ', but Stockfish looks further: piece activity, king safety or a tactic matter more here.'}`)
        + row(btn('next', 'Next →', 'primary'));
      return;
    }

    if (step === 'danger') {
      const d = st.danger;
      if (st.dangerPick === undefined) {
        tapMode((sq) => { st.dangerPick = sq; draw(); });
        el.innerHTML = status('ask', `What is ${opp} threatening?`, `Tap the piece of yours that's in danger.`)
          + row(btn('no-danger', 'Nothing is in danger'));
        return;
      }
      const hit = d.find((t) => t.to === st.dangerPick);
      const ok = st.dangerPick === 'none' ? !d.length : Boolean(hit);
      const show = hit || d[0];
      if (show) board.setArrows(d.slice(0, 3).map((t) => ({ from: t.from, to: t.to, kind: 'answer' })));
      el.innerHTML = status(ok ? 'good' : 'bad', ok ? (d.length ? 'Spotted it' : 'Right: nothing is in danger') : (d.length ? 'Not that one' : 'Nothing is in danger'),
        show ? `${opp} threatens ${esc(show.san)}, winning the ${PNAME[show.captured]} on ${show.to}${d.length > 1 ? `. Also: ${d.slice(1, 3).map((t) => esc(t.san)).join(', ')}` : ''}.` : `${opp} can't win anything right now, so you're free to make a plan.`)
        + row(btn('next', 'Next →', 'primary'));
      return;
    }

    if (step === 'worst') {
      const w = worstPieces(st.fen)[st.me];
      if (!w) { st.step = 'move'; return draw(); }
      if (st.worstPick === undefined) {
        tapMode((sq) => { const p = game.get(sq); if (p && p.color === st.me && p.type !== 'k' && p.type !== 'p') { st.worstPick = sq; st.numbers = true; draw(); } });
        el.innerHTML = status('ask', 'Which of your pieces is doing least?', 'Tap your worst piece (not the king or a pawn). The strength numbers appear once you have.');
        return;
      }
      const all = PS.strength(PS.fromFen(st.fen));
      const mine = all.find((x) => PS.sqn(x.q) === st.worstPick);
      const ok = st.worstPick === PS.sqn(w.q) || (mine && mine.d <= w.d + 0.2);
      board.setLit([PS.sqn(w.q)]);
      const nm = (x) => `${PNAME['-pnbrqk'[x.t]]} on ${PS.sqn(x.q)}`;
      const why = w.T.filter((t) => t.v < 0).sort((a, b) => a.v - b.v)[0];
      el.innerHTML = status(ok ? 'good' : 'bad', ok ? `Yes: the ${nm(w)}` : `It's the ${nm(w)}`,
        `Strength ${w.val}, where a ${PNAME['-pnbrqk'[w.t]]} is usually ${w.base}${why ? `: ${esc(why.txt.charAt(0).toLowerCase() + why.txt.slice(1))}` : ''}. Improving it is often the plan when there's no tactic.`)
        + row(btn('next', 'Next →', 'primary'));
      return;
    }

    if (step === 'move') {
      if (!st.your) {
        el.innerHTML = status('ask', 'Your move', `Play the move you'd choose as ${colour(st.me)}.`) + row(btn('skip-move', 'Just show me', 'ghost'));
        return;
      }
      if (!st.your.done) { el.innerHTML = status('wait', `You played ${esc(st.your.san)}`, 'Checking it with Stockfish…') + waiting(); return; }
      const y = st.your;
      board.setArrows([{ from: y.from, to: y.to, kind: 'alt' }, ...(st.lines[0] ? [{ from: st.lines[0].pv[0].slice(0, 2), to: st.lines[0].pv[0].slice(2, 4), kind: 'main' }] : [])]);
      const best = st.lines[0] ? sanOf(st.fen, st.lines[0].pv[0]) : '';
      const title = y.rank === 0 ? `${esc(y.san)} is Stockfish's top choice` : y.rank > 0 ? `${esc(y.san)} is Stockfish's ${['', '2nd', '3rd'][y.rank]} choice` : `${esc(y.san)} isn't in the top 3`;
      const text = y.rank === 0 ? 'Well found.' : `${y.loss != null ? `About ${y.loss.toFixed(1)} pawns worse than ${esc(best)}` : `Best is ${esc(best)}`}${y.bad ? `: it ${esc(y.bad.charAt(0).toLowerCase() + y.bad.slice(1))}` : ''}.`;
      el.innerHTML = status(y.rank === 0 ? 'good' : y.rank > 0 ? 'ok' : 'bad', title, text) + row(btn('next', 'See the top 3 →', 'primary'));
      return;
    }

    // step === 'top': Stockfish's top 3, one card at a time
    if (!st.lines) { el.innerHTML = status('wait', "Stockfish's top 3") + waiting(); return; }
    if (!st.lines.length) { el.innerHTML = status('bad', "Stockfish couldn't start on this device") + undoRow(); return; }
    if (onStudied && !studied.has(st.fen)) { studied.add(st.fen); onStudied(st.fen); }
    if (st.numbers === false && st.step === 'top' && st.fromPlay) st.numbers = true;
    const i = st.top;
    const l = st.lines[i];
    const u = l.pv[0];
    board.setArrows([{ from: u.slice(0, 2), to: u.slice(2, 4), kind: 'main' }]);
    // Reasons, without repeating one already given for a better move.
    const said = new Set();
    let reasons = [];
    st.lines.slice(0, i + 1).forEach((x, j) => {
      const r = reasonsFor(st.fen, x.pv[0], x);
      const extra = pawnPlanReason(st.fen, x.pv[0]);
      const list = [...(extra ? [extra] : []), ...r.good].map((g) => g.txt).filter((t) => !said.has(t)).slice(0, 2);
      list.forEach((t) => said.add(t));
      if (j === i) reasons = list;
    });
    const side = colour(st.me);
    // Tap a piece to see what helps or hurts it; Back returns to the moves.
    tapMode((sq) => { if (game.get(sq)) { st.piece = sq; draw(); } });
    if (st.piece) {
      board.setLit([st.piece]);
      el.innerHTML = `${row(btn('piece-back', '← Back to the moves', 'primary'))}<div class="card ps-card">${pieceHtml(st.fen, st.piece)}</div>`;
      return;
    }
    // Straight here from Play it (no quiz): say who's better first, in a few words.
    const lead = i === 0 && st.fromPlay ? `<strong>${esc(verdict(st.lines[0]))}.</strong> ` : '';
    el.innerHTML = `
      <div class="status tone-ask"><p class="status-title">${i + 1}. ${esc(sanOf(st.fen, u))} <span class="ps-eval">${esc(pawns(l))} for ${side}</span><span class="dock-count">${i + 1}/${st.lines.length}</span></p>
      <p class="status-text">${lead}${reasons.length ? reasons.map(esc).join('. ') + '.' : 'Much the same ideas as the move above.'}</p></div>
      ${row(btn('prev', '←', i ? '' : 'disabled-look'), btn('nextmove', '→', i + 1 < st.lines.length ? '' : 'disabled-look'), btn('play', 'Play it'), history.length ? btn('undo', 'Undo') : '', btn('again', 'New go', 'ghost'))}`;
    el.querySelectorAll('.disabled-look').forEach((b) => { b.disabled = true; });
  }

  async function yourMove(m) {
    if (!st || st.step !== 'move' || st.your) return;
    let mv;
    try { mv = new Chess(st.fen).move(m); } catch { return; }
    st.your = { san: mv.san, from: mv.from, to: mv.to, uci: mv.from + mv.to + (mv.promotion || ''), done: false };
    draw();
    const my = tag;
    while (!st.lines && my === tag) await new Promise((r) => setTimeout(r, 200));
    if (my !== tag || !st.lines) return;
    const y = st.your;
    y.rank = st.lines.findIndex((l) => l.pv[0] === y.uci);
    if (y.rank < 0 && st.lines[0]) {
      try {
        const r = await analyse(st.fen, { depth: 12, movetime: 1500, searchmoves: [y.uci] });
        const sc = (l) => (l.mate != null ? (l.mate > 0 ? 99 : -99) : (l.cp || 0) / 100);
        y.loss = Math.max(0, sc(st.lines[0]) - sc(r));
      } catch { y.loss = null; }
      const bad = reasonsFor(st.fen, y.uci).bad[0];
      y.bad = bad ? bad.txt : null;
    }
    y.done = true;
    if (my === tag) draw();
  }

  const NEXT = { who: 'danger', danger: 'worst', worst: 'move', move: 'top' };
  const onClick = (e) => {
    if (e.target.closest('[data-lk-back]') && history.length === 0 && window.history.length > 1) { e.preventDefault(); window.history.back(); return; }
    const b = e.target.closest('[data-lk]');
    if (!b || !st) return;
    const a = b.dataset.lk;
    if (a.startsWith('who-')) { st.guessWho = a.slice(4); draw(); }
    else if (a === 'no-danger') { st.dangerPick = 'none'; draw(); }
    else if (a === 'next') { st.step = NEXT[st.step] || 'top'; if (st.step === 'danger' && game.inCheck()) st.step = 'worst'; draw(); }
    else if (a === 'skip-move') { st.step = 'top'; st.numbers = true; draw(); }
    else if (a === 'piece-back') { st.piece = null; draw(); }
    else if (a === 'prev') { st.top = Math.max(0, st.top - 1); draw(); }
    else if (a === 'nextmove') { st.top = Math.min(st.lines.length - 1, st.top + 1); draw(); }
    else if (a === 'play') {
      const u = st.lines[st.top].pv[0];
      history.push(game.fen());
      const mv = game.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      start([mv.from, mv.to], 'top'); // exploring a line: straight to the top 3
      st.numbers = true; st.fromPlay = true;
    }
    else if (a === 'undo' && history.length) { game = new Chess(history.pop()); start(null, 'top'); st.numbers = true; }
    else if (a === 'again') start(st.last, 'who');
    else if (a === 'flip') board.flip();
  };
  const onChange = (e) => {
    if (e.target.id !== 'lk-badges') return;
    try { localStorage.setItem(BADGE_KEY, e.target.checked ? 'on' : 'off'); } catch {}
    draw();
  };
  app.addEventListener('click', onClick);
  app.addEventListener('change', onChange);
  start();
  return () => { tag++; app.removeEventListener('click', onClick); app.removeEventListener('change', onChange); };
}

/** Each side in a few numbers: how active its pieces are (strength above their usual value, kings and
 * pawns left out), how safe its king is, its passed pawns, and the main reason its king is unsafe. */
export function sideSummary(fen) {
  const all = PS.strength(PS.fromFen(fen));
  const side = (s) => {
    const mine = all.filter((x) => x.s === s);
    const king = mine.find((x) => x.t === 6);
    const kingBad = king ? king.T.filter((t) => t.v < 0).sort((a, b) => a.v - b.v)[0] : null;
    return {
      // Being under attack is a tactic, not activity: leave it out so one loose piece doesn't swamp the rest.
      act: Math.round(mine.filter((x) => x.t > 1 && x.t < 6).reduce((a, x) => a + x.T.filter((t) => t.k !== 'hang').reduce((b, t) => b + t.v, 0), 0) * 10) / 10,
      king: king ? king.d : 0,
      kingWhy: kingBad ? kingBad.txt : '',
      passed: mine.filter((x) => x.t === 1 && x.T.some((t) => t.k === 'pass')).length,
    };
  };
  return { w: side(1), b: side(-1) };
}
