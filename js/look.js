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

const BADGE_KEY = 'book-moves:look-badges'; // on/off switch for the strength badges (this browser only)
const badgesOn = () => { try { return localStorage.getItem(BADGE_KEY) !== 'off'; } catch { return true; } };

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
  let selected = null;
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
        <div class="card ps-card">
          <h2 class="label">Stockfish's top 3</h2>
          <div id="lk-top"></div>
          <div class="row"><button class="btn small" type="button" id="lk-undo" hidden>← Undo move</button><button class="btn small ghost" type="button" id="lk-flip">Flip board</button></div>
        </div>
        <div class="card ps-card" id="lk-piece" aria-live="polite"></div>
        <label class="switch-row"><input type="checkbox" id="lk-badges" ${badgesOn() ? 'checked' : ''}> Show piece strength on the board</label>
        <p class="hint">Stockfish 17.1 picks and scores the moves, on this device. The strength numbers and reasons come from simple rules (safe squares, outposts, open files, pawns, king safety), so treat them as a guide, not the engine's verdict.</p>
      </div>
    </aside>
  </section>`;
  const board = new Board(document.getElementById('board'), {
    captures: true,
    onSquareClick: (sq) => { selected = board.pieces[sq] ? sq : null; showPiece(); },
  });
  board.setOrientation(game.turn());

  function showPiece() {
    const box = document.getElementById('lk-piece');
    if (!box) return;
    const fen = game.fen();
    board.setLit(selected ? [selected] : []);
    if (selected) { box.innerHTML = pieceHtml(fen, selected); return; }
    const w = worstPieces(fen);
    const me = game.turn() === 'w' ? w.w : w.b;
    const name = (x) => `${['', 'pawn', 'knight', 'bishop', 'rook', 'queen'][x.t]} on ${PS.sqn(x.q)}`;
    box.innerHTML = `<p class="ps-head">Tap a piece to see what helps or hurts it.</p>
      ${me ? `<p>Worst piece for the side to move: <button type="button" class="linklike" data-lk-pick="${PS.sqn(me.q)}">${name(me)}</button> (strength ${me.val}, usually ${me.base}). Improving it is often a good plan when there's no tactic.</p>` : ''}
      <p class="hint">On the board: <span class="ps-key ps-strong">green</span> stronger than usual, <span class="ps-key ps-ok">grey</span> about usual, <span class="ps-key ps-poor">red</span> weaker. A pawn is 1, a knight 3, a rook 5.</p>`;
  }

  function show(lastMove) {
    const fen = game.fen();
    board.setGame(game, lastMove);
    if (badgesOn()) board.setBadges(badgesFor(fen));
    document.getElementById('lk-turn').innerHTML = `<span>${game.turn() === 'w' ? 'White' : 'Black'} to move</span>`;
    document.getElementById('lk-turn-mini').textContent = `${game.turn() === 'w' ? 'White' : 'Black'} to move`;
    document.getElementById('lk-undo').hidden = !history.length;
    selected = null;
    showPiece();
    const top = document.getElementById('lk-top');
    const my = ++tag;
    if (game.isGameOver()) { top.innerHTML = `<p class="hint">${game.isCheckmate() ? 'Checkmate.' : 'The game is over here.'}</p>`; return; }
    top.innerHTML = '<p class="loading"><span class="spinner" aria-hidden="true"></span> Stockfish is looking…</p>';
    topMoves(fen).then((lines) => {
      if (my !== tag || !document.getElementById('lk-top')) return;
      top.innerHTML = topMovesHtml(fen, lines);
      if (onStudied && lines.length && !studied.has(fen)) { studied.add(fen); onStudied(fen); }
      top.querySelectorAll('.ps-top > li').forEach((li, i) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn small ghost ps-play'; b.textContent = 'Play it'; b.dataset.lkPlay = lines[i].pv[0];
        li.querySelector('.ps-move').append(' ', b);
      });
    }).catch(() => { if (my === tag) top.innerHTML = "<p class=\"hint\">Stockfish couldn't start on this device.</p>"; });
  }

  const onClick = (e) => {
    if (e.target.closest('[data-lk-back]') && history.length === 0 && window.history.length > 1) { e.preventDefault(); window.history.back(); return; }
    const pick = e.target.closest('[data-lk-pick]');
    if (pick) { selected = pick.dataset.lkPick; showPiece(); return; }
    const playBtn = e.target.closest('[data-lk-play]');
    if (playBtn) {
      const u = playBtn.dataset.lkPlay;
      history.push(game.fen());
      const mv = game.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      show([mv.from, mv.to]);
      return;
    }
    if (e.target.id === 'lk-undo' && history.length) { game = new Chess(history.pop()); show(); return; }
    if (e.target.id === 'lk-flip') board.flip();
  };
  const onChange = (e) => {
    if (e.target.id !== 'lk-badges') return;
    try { localStorage.setItem(BADGE_KEY, e.target.checked ? 'on' : 'off'); } catch {}
    board.setBadges(e.target.checked ? badgesFor(game.fen()) : {});
  };
  app.addEventListener('click', onClick);
  app.addEventListener('change', onChange);
  show();
  return () => { tag++; app.removeEventListener('click', onClick); app.removeEventListener('change', onChange); };
}
