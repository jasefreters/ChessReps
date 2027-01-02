// Thinking games: training how you look at a position, not just tactics.
//   What's the threat?     before your move, play the move your opponent is threatening
//   Who's winning?         one position: is White or Black better? The lead gets smaller as you improve
//   Good move or bad move? judge one move, ✓ or ✗; Show why plays Stockfish's line
//   Blindfold boards       look, the pieces vanish, answer questions about the position
//   Guess the move         play through a strong player's game, guessing their moves
//   Plan finder            a quiet position and three plans: which does Stockfish back?
// Positions and games come from the Lichess databases (CC0), rated by Stockfish when data/think.json
// was made; your own answers in Guess the move and What's the threat? are checked by Stockfish live.

import { afterMoveHtml, badgesFor, reasonsFor, sideSummary, lookHref } from './look.js';
import { Chess } from './chesslib.js';
import { Board as BaseBoard, knownLast, posKey } from './board.js';
import { play } from './sound.js';

/** Boards here show the pieces taken from the board. */
class Board extends BaseBoard { constructor(el, opts = {}) { super(el, { captures: true, ...opts }); } }
import { analyse, stop as stopEngine } from './engine.js';
import { logActivity } from './activity.js';
import { explainPuzzle } from './explain.js';
import * as R from './repertoire.js';
import { WEAKNESSES } from './tactics.js';
import { explainMove } from './why.js';

export const THINK = {
  threat: { name: "What's the threat?", text: "Before every move, ask what your opponent wants. Play the move they're threatening, then see Stockfish's answer to it." },
  winning: { name: "Who's winning?", text: 'One position: say whether White or Black is better. The lead gets smaller as you get them right.' },
  judge: { name: 'Good move or bad move?', text: "One move, one question: good or bad? Check a move before you play it, the habit that saves games. Show why plays out Stockfish's line." },
  blind: { name: 'Blindfold boards', text: 'Study a position, then the pieces vanish. Answer questions about it from memory. Builds the board vision that stops blunders.' },
  guess: { name: 'Guess the move', text: "Play through a strong player's game from their side. Match their move or find one just as good." },
  plan: { name: 'Plan finder', text: 'A quiet position with no tactics. Three plans: pick the one Stockfish backs.' },
  defend: { name: 'Find the defence', text: "Puzzles in reverse: you're under attack and only one move holds. Find it." },
  count: { name: 'Count the trades', text: 'Pieces get taken on one square, back and forth. Who comes out ahead? Count it, then watch it play out.' },
  scan: { name: 'Blunder check', text: 'Before you move, see everything: play each capture and check on the board, one at a time. Your side first, then both sides.' },
  knight: { name: 'Knight routes', text: "Take the knight to the marked square in the fewest moves, without landing where an enemy pawn can take it." },
  theirplan: { name: "What's their plan?", text: "Your opponent is about to move. Guess what they're planning, then watch the game to see if you were right." },
  strengths: { name: 'What works for you', text: 'Practise the choices you make best in your games: your best opening, trading, attacking and picking candidate moves.', page: true },
  wopen: { name: 'Play your best opening on', text: 'Your repertoire has run out of moves. Pick the best of three plans.', hidden: true, back: '#drill-strengths' },
  wtrade: { name: 'Trade or keep?', text: "You're better. Trade pieces, or keep them on?", hidden: true, back: '#drill-strengths' },
  wattack: { name: 'Attack or make safe?', text: 'An attacking move or a safe one: which is better here?', hidden: true, back: '#drill-strengths' },
  wcand: { name: 'Candidate moves', text: 'Pick three moves you would consider, then choose one.', hidden: true, back: '#drill-strengths' },
  daily: { name: 'Daily challenge', text: 'One puzzle a day, the same for everyone. Share your result with your mates.', hidden: true },
  race: { name: 'Endgame races', text: 'Checkmate with a queen or rook against Stockfish within a set number of moves. Fewer spare moves each level.' },
};

const PLAN_NAMES = {
  improve: 'Improve a piece', centre: 'Strike in the centre', space: 'Gain space on the wing', king: 'Go after the king',
  storm: 'Push pawns at their king', file: 'Take the open file', trade: 'Trade pieces', castle: 'Get your king safe',
};
const V = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const colorName = (c) => (c === 'w' ? 'White' : 'Black');
const other = (c) => (c === 'w' ? 'b' : 'w');
const uci = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
const ucis = (m) => m.from + m.to + (m.promotion || '');
const sc = (r) => (r.mate != null ? (r.mate > 0 ? 3000 - r.mate : -3000 - r.mate) : r.cp || 0);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const fmt = (v) => (Math.abs(v) >= 2900 ? (v > 0 ? 'winning (mate)' : 'lost (mate)') : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v / 100).toFixed(1)}`);
const san = (fen, u) => { try { return new Chess(fen).move(uci(u)).san; } catch { return u; } };

/** Max level for each game; you go up after 3 right in a row and down after 2 wrong in a row. */
const MAX = { threat: 3, winning: 7, judge: 2, blind: 5, guess: 1, plan: 2, defend: 2, count: 5, race: 5, scan: 3, knight: 4, theirplan: 1, daily: 1, wopen: 3, wtrade: 3, wattack: 3, wcand: 3 };
const GAPS = [0, 450, 300, 200, 130, 80, 50, 30]; // Who's winning: the smallest lead at each level (centipawns)
const BLIND = [null, { n: 7, secs: 10 }, { n: 10, secs: 8 }, { n: 14, secs: 7 }, { n: 20, secs: 6 }, { n: 32, secs: 5 }];

let dataPromise = null;
function loadThink() {
  if (!dataPromise) {
    dataPromise = fetch(new URL('../data/think.json', import.meta.url))
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d) => ({
        pos: d.pos.map(([fen, best, s, alt, altS, thr, thrS, lm]) => ({ fen, best, s, alt, altS, thr, thrS, lm, turn: fen.split(' ')[1] })),
        plans: d.plans, games: d.games, defend: (d.defend || []).map(([fen, best, s, second, lm]) => ({ fen, best, s, second, lm, turn: fen.split(' ')[1] })),
      }))
      .then((d) => {
        // The move that led to each position, so its board can show it.
        for (const x of [...d.pos, ...d.defend, ...d.plans]) if (x.lm) knownLast.set(posKey(x.fen), [x.lm.slice(0, 2), x.lm.slice(2, 4)]);
        return d;
      })
      .catch((err) => { dataPromise = null; throw err; });
  }
  return dataPromise;
}

function materialText(fen) {
  const c = new Chess(fen);
  let d = 0;
  for (const row of c.board()) for (const x of row) if (x) d += (x.color === 'w' ? 1 : -1) * V[x.type];
  if (!d) return 'Material is level';
  return `${d > 0 ? 'White' : 'Black'} has ${Math.abs(d)} more point${Math.abs(d) === 1 ? '' : 's'} of material`;
}

/** The position with the other side to move (a "pass"), for asking what they're threatening. */
function passFen(fen) {
  const p = fen.split(' ');
  p[1] = other(p[1]);
  p[3] = '-';
  return p.join(' ');
}

/** Whether today's daily challenge is done, for the links to it. */
export function dailyDone(data) {
  const d = new Date();
  const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return Boolean((((data.drills || {}).daily || {}).days || {})[k]);
}

export function createThink(ctx) {
  const { app, getData, persist, esc, toast } = ctx;
  let s = null;
  let boards = [];
  let token = 0;

  const rec = (kind) => ((getData().drills ||= {})[kind] ||= {});
  const level = (kind) => Math.min(MAX[kind], rec(kind).level || 1);

  /** Count an answer, move the level, and log the game once per 10 answers. Returns a level message or ''. */
  function score(kind, ok) {
    const r = rec(kind);
    r.tried = (r.tried || 0) + 1;
    if (ok) r.right = (r.right || 0) + 1;
    // Every answer counts towards a Coach task (think:…); the progress calendar counts one drill per 10.
    // The four What works for you activities also count together, for its Coach task.
    const works = ['wopen', 'wtrade', 'wattack', 'wcand'].includes(kind) ? ['think:works'] : [];
    if (r.tried % 10 === 1) logActivity(getData(), `drill:${kind}`, `think:${kind}`, ...works);
    else logActivity(getData(), `think:${kind}`, ...works);
    let msg = '';
    if (ok) {
      r.run = (r.run || 0) + 1;
      r.miss = 0;
      if (r.run >= 3 && level(kind) < MAX[kind]) { r.level = level(kind) + 1; r.run = 0; msg = `Level ${r.level}: a bit harder now.`; }
    } else {
      r.miss = (r.miss || 0) + 1;
      r.run = 0;
      if (r.miss >= 2 && level(kind) > 1) { r.level = level(kind) - 1; r.miss = 0; msg = `Back to level ${r.level} for a few.`; }
    }
    r.best = Math.max(r.best || 0, r.level || 1);
    persist();
    if (msg) setTimeout(() => toast(msg), 300);
    return msg;
  }

  function cleanup() {
    token++;
    if (s && s.tick) clearInterval(s.tick);
    if (s && s.timer) clearTimeout(s.timer);
    s = null;
    boards = [];
    stopEngine();
  }

  function layout(two = false) {
    app.innerHTML = two
      ? `<section class="workspace tk-two-wrap">
          <div class="tk-two">
            <figure class="tk-fig"><div id="board" class="board-host"></div><figcaption id="cap-0" class="tk-cap"></figcaption></figure>
            <figure class="tk-fig"><div id="board2" class="board-host"></div><figcaption id="cap-1" class="tk-cap"></figcaption></figure>
          </div>
          <aside class="panel" id="tk-panel" aria-live="polite"></aside>
        </section>`
      : `<section class="workspace">
          <div class="board-col"><div id="board" class="board-host"></div></div>
          <aside class="panel" id="tk-panel" aria-live="polite"></aside>
        </section>`;
  }

  function panel(body) {
    const p = document.getElementById('tk-panel');
    if (!p || !s) return;
    const r = rec(s.kind);
    p.dataset.fen = (s.item && (s.item.fen || (s.item.p && s.item.p.fen) || (s.item.c && s.item.c.fen()))) || '';
    p.innerHTML = `
      <a class="back" href="${THINK[s.kind].back || '#drills'}">← ${THINK[s.kind].back ? 'What works for you' : 'Drills'}</a>
      <div class="panel-head">
        <p class="eyebrow">${s.kind === 'daily' ? `Daily challenge #${dailyNumber()}` : 'Thinking game'}</p>
        <h2 class="panel-title">${esc(s.kind === 'daily' ? "Today's puzzle" : THINK[s.kind].name)}</h2>
        <p class="meta" ${s.kind === 'daily' ? 'hidden' : ''}>${MAX[s.kind] > 1 ? `<span>Level ${level(s.kind)} of ${MAX[s.kind]}</span>` : ''}<span>${s.right} of ${s.tried} right this time</span>${r.tried ? `<span>${r.right || 0} of ${r.tried} all time</span>` : ''}</p>
      </div>
      <div class="dock tk-dock">
        <p class="tk-mini"><a href="${THINK[s.kind].back || '#drills'}" aria-label="Back">←</a><strong>${esc(s.kind === 'daily' ? "Today's puzzle" : THINK[s.kind].name)}</strong><span>${MAX[s.kind] > 1 ? `Level ${level(s.kind)}/${MAX[s.kind]} · ` : ''}${s.right}/${s.tried} right</span></p>
        ${withRank(body)}
        <details class="tk-how"><summary>How it works</summary><p class="hint">${esc(THINK[s.kind].text)}</p></details>
      </div>`;
  }

  // ------------------------------------------------------------ where your move ranks

  const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

  /** Stockfish scores every legal move; the result says where the move you tried ranks. Shown in the panel. */
  function rankMove(fen, u) {
    const tag = {};
    s.rank = { tag, html: null };
    const n = new Chess(fen).moves().length;
    analyse(fen, { multipv: n, depth: 10, movetime: Math.min(4000, 800 + n * 60) }).then((r) => {
      if (!s || !s.rank || s.rank.tag !== tag) return;
      const lines = (r.lines || []).filter((l) => l.pv && l.pv[0]);
      const mine = lines.find((l) => l.pv[0] === u);
      const best = lines[0];
      let html;
      if (!mine || !best) html = `Of the ${n} legal moves here, yours wasn't in Stockfish's list.`;
      else {
        const v = sc(mine);
        const rank = 1 + lines.filter((l) => sc(l) > v).length;
        const yours = esc(san(fen, u));
        html = rank === 1
          ? `<strong>${yours}</strong> is Stockfish's ${lines.filter((l) => sc(l) === v).length > 1 ? 'joint ' : ''}top choice of the ${n} legal moves (${esc(fmt(v))}).`
          : `<strong>${yours}</strong> ranks <strong>${ordinal(rank)} of ${n}</strong> legal moves (${esc(fmt(v))}). Stockfish's best: ${esc(san(fen, best.pv[0]))} (${esc(fmt(sc(best)))}).`;
      }
      // Why the move helps or hurts, what a mistake costs and the better move (only now, after the answer).
      html += afterMoveHtml(fen, u, lines);
      s.rank.html = html;
      const el = document.getElementById('tk-rank');
      if (el) el.innerHTML = html;
    }).catch(() => { if (s && s.rank && s.rank.tag === tag) { s.rank = null; document.getElementById('tk-rank')?.remove(); } });
  }

  /** The ranking line, just above the panel's buttons. */
  function withRank(body) {
    if (!s || !s.rank) return body;
    const line = `<div class="tk-rank" id="tk-rank">${s.rank.html || '<span class="spinner" aria-hidden="true"></span> Stockfish is ranking your move…'}</div>`;
    const at = body.indexOf('<div class="row dock-actions">');
    return at >= 0 ? body.slice(0, at) + line + body.slice(at) : body + line;
  }

  const status = (tone, title, text = '') => `<div class="status tone-${tone}"><p class="status-title">${title}</p>${text ? `<p class="status-text">${text}</p>` : ''}</div>`;
  const nextBtn = (label = 'Next →') => `<div class="row dock-actions"><button class="btn primary dock-next" type="button" data-tk="next">${label}</button></div>`;

  async function render(kind) {
    cleanup();
    const my = token;
    if (!THINK[kind]) return false;
    if (kind === 'strengths') { renderStrengths(); return true; }
    layout();
    const p = document.getElementById('tk-panel');
    p.innerHTML = '<p class="loading">Setting up…</p>';
    let data;
    try { data = await loadThink(); } catch { p.innerHTML = "<p class=\"empty\">The positions couldn't be loaded. Check your connection and reload.</p>"; return true; }
    if (my !== token) return true;
    s = { kind, data, right: 0, tried: 0, seen: new Set() };
    next();
    return true;
  }

  function next() {
    if (!s) return;
    s.rank = null;
    if (s.tick) clearInterval(s.tick);
    if (s.timer) clearTimeout(s.timer);
    ({ threat: nextThreat, winning: nextWinning, judge: nextJudge, blind: nextBlind, guess: nextGuess, plan: nextPlan, defend: nextDefend, count: nextCount, race: nextRace, scan: nextScan, knight: nextKnight, theirplan: nextTheirPlan, daily: startDaily, wopen: nextChoice, wtrade: nextChoice, wattack: nextChoice, wcand: nextCand })[s.kind]();
  }

  const fresh = (list) => {
    const out = list.filter((x) => !s.seen.has(x.fen || x.m));
    return out.length ? out : list;
  };

  // ------------------------------------------------------------ What's the threat?

  function nextThreat() {
    const min = [0, 400, 250, 140][level('threat')];
    const max = [0, 9999, 600, 320][level('threat')];
    // A real threat: a check or a capture that wins something, from a roughly level position
    // (when you're already winning big, "passing" costs you your own attack, not their threat).
    const concrete = (p) => {
      if (p.concrete === undefined) {
        try { const m = new Chess(passFen(p.fen)).move(uci(p.thr)); p.concrete = Boolean(m.captured || /[+#]/.test(m.san)); } catch { p.concrete = false; }
      }
      return p.concrete;
    };
    const pool = s.data.pos.filter((p) => p.thr && Math.abs(p.s) <= 350 && p.thrS + p.s >= min && p.thrS + p.s <= max && concrete(p));
    const p = pick(fresh(pool));
    s.seen.add(p.fen);
    const pass = new Chess(passFen(p.fen));
    s.item = { ...p, me: p.turn, pass: pass.fen() };
    s.answered = false;
    const b = new Board(document.getElementById('board'), {
      canMove: (c) => Boolean(s && !s.answered && !s.checking && c === other(s.item.me)),
      onMove: threatMove,
    });
    boards = [b];
    b.setOrientation(p.turn);
    b.setGame(pass, knownLast.get(posKey(p.fen))); // the move that led here, before your pass
    threatPanel();
  }

  function threatPanel(result = null) {
    const it = s.item;
    const them = colorName(other(it.me));
    let body;
    if (!result) {
      body = status('ask', `You're ${colorName(it.me)}. It's your move, but first:`, `What is ${them} threatening? Play ${them}'s threat on the board.`)
        + (s.checking ? '<p class="loading">Stockfish is checking…</p>' : '<div class="row dock-actions"><button class="btn ghost" type="button" data-tk="reveal">Show me</button></div>');
    } else {
      const threatSan = san(it.pass, it.thr);
      // The puzzle explainer speaks to the side that plays the move; here that's your opponent.
      const why = explainPuzzle({ fen: it.pass, lead: null, line: [it.thr] }).replace(/^The key move is .*$/, '')
        .replace(/\byou win\b/g, 'they win').replace(/\byour opponent has\b/g, 'you have').replace(/\byour opponent\b/g, 'you');
      const answer = `${them} threatens <strong>${esc(threatSan)}</strong>. ${esc(why)}`;
      const defend = `Your best reply, says Stockfish: <strong>${esc(san(it.fen, it.best))}</strong> (${fmt(it.s)} for you).`;
      body = status(result.ok ? 'good' : 'bad', result.ok ? (result.exact ? 'Yes, that is the threat' : 'Yes, that works too') : result.shown ? 'Here it is' : 'Not quite',
        `${result.ok && !result.exact ? `${esc(result.san)} is a real threat as well. ` : ''}${result.ok ? '' : result.san ? `${esc(result.san)} doesn't threaten much. ` : ''}${answer}<br>${defend}`) + nextBtn();
    }
    panel(body);
  }

  async function threatMove(m) {
    if (!s || s.answered || s.checking) return false;
    const it = s.item;
    const c = new Chess(it.pass);
    let mv;
    try { mv = c.move(m); } catch { return false; }
    boards[0].setGame(c, { from: mv.from, to: mv.to });
    const u = ucis(mv);
    let ok = u === it.thr;
    const exact = ok;
    if (!ok) {
      s.checking = true;
      threatPanel();
      const my = token;
      const r = await analyse(it.pass, { depth: 11, movetime: 500, searchmoves: [u] });
      if (my !== token || !s) return true;
      s.checking = false;
      const v = sc(r);
      ok = v >= it.thrS - 60 && v + it.s >= 120;
    }
    rankMove(it.pass, u);
    finishThreat({ ok, exact, san: mv.san });
    return true;
  }

  function finishThreat(result) {
    const it = s.item;
    s.answered = true;
    s.tried++;
    if (result.ok) s.right++;
    score('threat', result.ok);
    const b = boards[0];
    b.setGame(new Chess(it.fen));
    b.setArrows([{ ...uci(it.thr), kind: 'answer' }, { ...uci(it.best), kind: 'main' }]);
    threatPanel(result);
  }

  // ------------------------------------------------------------ Who's winning?

  function nextWinning() {
    // One position: is White or Black better? Level 1 is a big lead (7+ pawns); level 7 just half a pawn.
    const L = level('winning');
    const lo = GAPS[L];
    const hi = L === 1 ? 2400 : GAPS[L - 1] + 40;
    const ws = (p) => (p.turn === 'w' ? p.s : -p.s);
    // Levels 1–3: the material count points the right way. From level 4 the lead can come from a tactic
    // waiting to happen, the kings or active pieces.
    const mat = (p) => (p.mat ??= (() => { let d = 0; for (const row of new Chess(p.fen).board()) for (const x of row) if (x) d += (x.color === 'w' ? 1 : -1) * V[x.type]; return d; })());
    const range = s.data.pos.filter((p) => Math.abs(ws(p)) >= lo && Math.abs(ws(p)) <= hi);
    const agrees = range.filter((p) => mat(p) !== 0 && (mat(p) > 0) === (ws(p) > 0));
    const notAgainst = range.filter((p) => mat(p) === 0 || (mat(p) > 0) === (ws(p) > 0));
    const pool0 = L > 3 ? range : agrees.length >= 10 ? agrees : notAgainst;
    // Most of the time, a position where the lead isn't just a piece about to be taken: you learn to
    // weigh the king and the pieces too. About one in three can still be "something is hanging".
    const grab = (p) => { const c = new Chess(p.fen); const t = p.best && c.get(p.best.slice(2, 4)); return Boolean(t && V[t.type] >= 3) || Math.abs(p.s) >= 2900; };
    const quiet = pool0.filter((p) => !grab(p));
    const pool = Math.random() < 0.34 || quiet.length < 10 ? pool0 : quiet;
    const p = pick(fresh(pool.length ? pool : s.data.pos));
    s.seen.add(p.fen);
    s.item = { p, ws: ws(p), correct: ws(p) > 0 ? 'w' : 'b' };
    s.badges = false;
    s.answered = false;
    const b = new Board(document.getElementById('board'));
    boards = [b];
    b.setOrientation('w');
    b.setGame(new Chess(p.fen));
    winningPanel();
  }

  function winningPanel(choice = null) {
    const it = s.item;
    const L = level('winning');
    let body;
    if (choice === null) {
      body = status('ask', `${colorName(it.p.turn)} to move. Who's winning?`, `${lastMoveWords(it.p)}Count the material (and any capture still to come), then king safety and active pieces. Level ${L}: one side is at least ${(GAPS[L] / 100).toFixed(1)} pawns ahead.`)
        + `<div class="row dock-actions"><button class="btn" type="button" data-tk="win-pick" data-c="w">White</button><button class="btn" type="button" data-tk="win-pick" data-c="b">Black</button></div>`;
    } else {
      const ok = choice === it.correct;
      const best = it.p.best ? san(it.p.fen, it.p.best) : '';
      const lead = Math.abs(it.ws) >= 2900 ? 'has a forced mate' : `is ${(Math.abs(it.ws) / 100).toFixed(1)} pawns better`; // Stockfish's lead
      const why = `<ul class="win-why">${whyWinning(it, best).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
      body = `<div class="status tone-${ok ? 'good' : 'bad'}"><p class="status-title">${ok ? 'Right' : 'Not this time'}: ${colorName(it.correct)} ${lead}</p>${why}</div>`
        + `<div class="row dock-actions"><button class="btn ${s.badges ? 'primary' : ''}" type="button" data-tk="win-badges" aria-pressed="${Boolean(s.badges)}">Piece strength</button><a class="btn ghost" href="${lookHref(it.p.fen)}">Look deeper</a>${nextBtn().replace(/^<div class="row[^"]*">|<\/div>$/g, '')}</div>`;
      if (it.p.best) boards[0].setArrows([{ ...uci(it.p.best), kind: 'learn' }]);
    }
    panel(body);
  }

  /** The move that led here, in words ("Black's queen just moved from e8 to c6"), if it's known. */
  function lastMoveWords(p) {
    if (!p.lm) return '';
    const pc = new Chess(p.fen).get(p.lm.slice(2, 4));
    if (!pc) return '';
    const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
    return `${colorName(pc.color)}'s ${NAME[pc.type]} just moved from ${p.lm.slice(0, 2)} to ${p.lm.slice(2, 4)}. `;
  }

  /** Why one side is better, in up to three short points that explain the lead: material, the best
   * move, the pieces, the kings. A point that favours the other side is left out. */
  function whyWinning(it, best) {
    const out = [];
    const win = it.correct;
    const lose = win === 'w' ? 'b' : 'w';
    const W = colorName(win);
    const sign = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(1)}`;
    const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
    out.push(materialWins(it) ? `Material: ${materialText(it.p.fen)}.` : `Material: ${materialText(it.p.fen)}, so counting alone points the wrong way.`);
    if (best) {
      let r = null;
      try { r = reasonsFor(it.p.fen, it.p.best).good[0]; } catch { r = null; }
      const check = new Chess(it.p.fen).inCheck();
      const quiet = r && /^a quiet/i.test(r.txt);
      out.push(check ? `${colorName(it.p.turn)} is in check; the best reply is ${best}${r && !quiet ? `: ${lower(r.txt)}` : ''}.` : `Best move ${best}${r ? `: ${lower(r.txt)}` : ''}.`);
    }
    let sum = null;
    try { sum = sideSummary(it.p.fen); } catch { sum = null; }
    if (sum) {
      if (sum[win].act - sum[lose].act >= 0.5) out.push(`Pieces: ${W}'s are more active (${sign(sum[win].act)} against ${sign(sum[lose].act)}; see Piece strength).`);
      if (sum[win].king - sum[lose].king >= 0.3 && sum[lose].kingWhy) out.push(`King: ${colorName(lose)}'s is less safe: ${lower(sum[lose].kingWhy)}.`);
      const pp = sum[win].passed - sum[lose].passed;
      if (pp > 0) out.push(`Pawns: ${W} has ${pp === 1 ? 'an extra passed pawn' : `${pp} more passed pawns`}.`);
    }
    // Material explains little and nothing else was found: say so rather than pretend.
    const c = new Chess(it.p.fen);
    let d = 0;
    for (const row of c.board()) for (const x of row) if (x) d += (x.color === 'w' ? 1 : -1) * V[x.type];
    const matFor = (win === 'w' ? d : -d) * 100;
    if (out.length <= 2 && Math.abs(it.ws) < 2900 && matFor < Math.abs(it.ws) / 2) out.push(`The rest of the lead comes from what happens next: Look deeper shows Stockfish's line.`);
    return out.slice(0, 3); // three points fit under the board on a phone
  }

  /** Whether counting material points the right way. */
  function materialWins(it) {
    const c = new Chess(it.p.fen);
    let d = 0;
    for (const row of c.board()) for (const x of row) if (x) d += (x.color === 'w' ? 1 : -1) * V[x.type];
    return d === 0 || (d > 0) === (it.ws > 0);
  }

  // ------------------------------------------------------------ Good move or bad move?

  function nextJudge() {
    // A bad move is a real blunder: it costs at least 6 pawns (level 1) or 3.5 (level 2). The costliest
    // ones, and those that leave you worse off, come up most often.
    const T = [0, 600, 350][level('judge')];
    const blunder = Math.random() < 0.5;
    const ok = (p) => p.alt && Math.abs(p.s) < 1500 && p.s > -300;
    let item;
    if (blunder) {
      const pool = fresh(s.data.pos.filter((x) => ok(x) && x.s - x.altS >= T && x.s - x.altS < T * 2.5 + 400));
      const weight = (x) => (x.s - x.altS) * (x.altS <= -150 ? 2 : 1);
      let r = Math.random() * pool.reduce((a, x) => a + weight(x), 0);
      const p = pool.find((x) => (r -= weight(x)) <= 0) || pool[pool.length - 1];
      item = { p, move: p.alt, after: p.altS, good: false };
    } else {
      const pool = s.data.pos.filter((x) => ok(x));
      const p = pick(fresh(pool));
      const altOk = p.s - p.altS <= 40 && p.s - p.altS >= -400;
      item = altOk && Math.random() < 0.5 ? { p, move: p.alt, after: p.altS, good: true } : { p, move: p.best, after: p.s, good: true };
    }
    s.seen.add(item.p.fen);
    s.item = item;
    s.why = null;
    s.answered = false;
    if (!s.start || s.tried % 10 === 0) { s.start = Date.now(); s.roundRight = 0; }
    const b = new Board(document.getElementById('board'));
    boards = [b];
    b.setOrientation(item.p.turn);
    b.setGame(new Chess(item.p.fen));
    b.setArrows([{ ...uci(item.move), kind: 'learn' }]);
    judgePanel();
    s.tick = setInterval(() => { const t = document.getElementById('tk-clock'); if (t) t.textContent = clock(Date.now() - s.start); }, 1000);
  }

  /** Show why: play the move, then Stockfish's best line after it (up to 6 moves), one move at a time. */
  function judgeWhy() {
    const it = s.item;
    const tag = {};
    s.why = { tag, busy: true, html: '<span class="spinner" aria-hidden="true"></span> Stockfish is working out the line…' };
    judgePanel(s.lastChoice);
    const start = new Chess(it.p.fen);
    const first = start.move(uci(it.move));
    const afterFen = start.fen();
    analyse(afterFen, { depth: 14, movetime: 2500 }).then((r) => {
      if (!s || !s.why || s.why.tag !== tag) return;
      const c = new Chess(afterFen);
      const moves = [first];
      for (const u of (r.pv || []).slice(0, 6)) { try { moves.push(c.move(uci(u))); } catch { break; } }
      const num = (fen) => { const f = fen.split(' '); return { n: Number(f[5]), w: f[1] === 'w' }; };
      const t0 = num(it.p.fen);
      const text = moves.map((m, i) => {
        const w = t0.w ? i % 2 === 0 : i % 2 === 1;
        const n = t0.n + Math.floor((i + (t0.w ? 0 : 1)) / 2);
        return w ? `${n}. ${m.san}` : i === 0 ? `${n}... ${m.san}` : m.san;
      }).join(' ');
      const mat = (fen) => { let d = 0; for (const row of new Chess(fen).board()) for (const x of row) if (x) d += (x.color === it.p.turn ? 1 : -1) * V[x.type]; return d; };
      const swing = mat(c.fen()) - mat(it.p.fen);
      const mover = colorName(it.p.turn);
      const outcome = c.isCheckmate() ? `${c.turn() === it.p.turn ? mover : colorName(other(it.p.turn))} wins by checkmate.`
        : swing <= -2 ? `${mover} ends up ${-swing} points of material down.`
        : swing >= 2 ? `${mover} ends up ${swing} points of material up.`
        : it.good ? `${mover} keeps ${fmt(it.after)}.` : `Material is about even, but the position is worth ${fmt(it.after)} for ${mover}.`;
      s.why.html = `<p class="tk-line"><strong>${esc(text)}</strong></p><p class="hint">${esc(outcome)}</p>`;
      // Play it out on the board.
      const b = boards[0];
      const show = new Chess(it.p.fen);
      b.setGame(new Chess(show.fen()));
      b.setArrows([]);
      let i = 0;
      const step = () => {
        if (!s || !s.why || s.why.tag !== tag) return;
        if (i >= moves.length) { s.why.busy = false; s.why.done = true; judgePanel(s.lastChoice); return; }
        const m = moves[i++];
        show.move({ from: m.from, to: m.to, promotion: m.promotion });
        b.setGame(new Chess(show.fen()), [m.from, m.to]);
        b.setArrows(i < moves.length ? [{ from: moves[i].from, to: moves[i].to, kind: 'alt' }] : []);
        s.timer = setTimeout(step, 1100);
      };
      judgePanel(s.lastChoice);
      s.timer = setTimeout(step, 600);
    }).catch(() => { if (s && s.why && s.why.tag === tag) { s.why = { html: "Stockfish couldn't work out the line on this device." }; judgePanel(s.lastChoice); } });
  }

  const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

  function judgePanel(choice = null) {
    const it = s.item;
    const mover = colorName(it.p.turn);
    const mv = san(it.p.fen, it.move);
    const inRound = (s.tried % 10) || (choice === null ? 0 : 10);
    let body;
    if (choice === null) {
      body = status('ask', `${mover} plays ${esc(mv)}`, 'Good move or bad move?')
        + `<div class="row dock-actions tk-judge"><button class="btn good-btn" type="button" data-tk="judge" data-v="good">✓ Good move</button><button class="btn bad-btn" type="button" data-tk="judge" data-v="bad">✗ Bad move</button></div>`;
    } else {
      const ok = (choice === 'good') === it.good;
      const best = san(it.p.fen, it.p.best);
      const text = it.good
        ? `${esc(mv)} keeps ${fmt(it.after)} for ${mover}${it.move === it.p.best ? ", and it's Stockfish's top choice" : `. Stockfish's top choice was ${esc(best)} (${fmt(it.p.s)})`}.`
        : `${esc(mv)} drops ${mover} from ${fmt(it.p.s)} to ${fmt(it.after)}. Better was ${esc(best)}.`;
      body = status(ok ? 'good' : 'bad', `${ok ? 'Right' : 'Not quite'}: ${it.good ? 'a good move' : 'a blunder'}`, text)
        + `<div class="tk-why-line" id="tk-why-line">${s.why && s.why.html ? s.why.html : ''}</div>`
        + `<div class="row dock-actions"><button class="btn" type="button" data-tk="judge-why" ${s.why && s.why.busy ? 'disabled' : ''}>${s.why && s.why.done ? 'Show again' : 'Show why'}</button>${s.why && s.why.done ? '<button class="btn ghost" type="button" data-tk="judge-reset">Back to the position</button>' : ''}</div>`
        + (inRound === 10 ? status('done', `Round done: ${s.roundRight} of 10 in ${clock(Date.now() - s.start)}`, s.roundRight >= 8 ? 'Sharp eyes.' : 'Before each move in your games, ask: what does this leave undefended?') + nextBtn('Another round') : nextBtn());
    }
    panel(`<p class="tk-clock">Question ${choice === null ? (s.tried % 10) + 1 : inRound} of 10 · <span id="tk-clock">${clock(Date.now() - (s.start || Date.now()))}</span></p>${body}`);
  }

  // ------------------------------------------------------------ Blindfold boards

  function nextBlind() {
    const L = BLIND[level('blind')];
    const count = (fen) => fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;
    const lower = level('blind') > 1 ? BLIND[level('blind') - 1].n - 2 : 3;
    const pool = s.data.pos.filter((p) => count(p.fen) <= L.n && count(p.fen) >= Math.min(lower, L.n - 2));
    const p = pick(fresh(pool.length ? pool : s.data.pos));
    s.seen.add(p.fen);
    s.item = { fen: p.fen, qs: blindQuestions(p.fen), q: 0, right: 0, phase: 'look', left: L.secs };
    const b = new Board(document.getElementById('board'));
    boards = [b];
    b.setOrientation('w');
    b.setGame(new Chess(p.fen));
    blindPanel();
    s.tick = setInterval(() => {
      if (!s || s.item.phase !== 'look') return;
      s.item.left--;
      if (s.item.left <= 0) hideBlind();
      else { const t = document.getElementById('tk-look'); if (t) t.textContent = `${s.item.left}s`; const bar = document.getElementById('tk-look-bar'); if (bar) bar.style.width = `${(s.item.left / L.secs) * 100}%`; }
    }, 1000);
  }

  function blindQuestions(fen) {
    const c = new Chess(fen);
    const pieces = [];
    for (const row of c.board()) for (const x of row) if (x) pieces.push(x);
    const label = (x) => `${colorName(x.color).toLowerCase()} ${NAME[x.type]}`;
    const Label = (x) => `${colorName(x.color)} ${NAME[x.type]}`;
    const qs = [];
    // 1. What's on a square?
    const sqs = [];
    for (const f of 'abcdefgh') for (const r of '12345678') sqs.push(f + r);
    const target = Math.random() < 0.75 ? pick(pieces).square : pick(sqs.filter((q) => !c.get(q)));
    const here = c.get(target);
    const truth = here ? Label(here) : 'Empty';
    const names = shuffle(['White pawn', 'White knight', 'White bishop', 'White rook', 'White queen', 'White king', 'Black pawn', 'Black knight', 'Black bishop', 'Black rook', 'Black queen', 'Black king', 'Empty'].filter((n) => n !== truth));
    const near = pieces.map(Label).filter((n) => n !== truth);
    const opts = [...new Set([...shuffle(near), ...names])].slice(0, 3);
    qs.push({ text: `What's on ${target}?`, opts: shuffle([truth, ...opts]), answer: truth, square: target });
    // 2. Is a piece defended?
    const notKings = pieces.filter((x) => x.type !== 'k');
    if (notKings.length) {
      const x = pick(notKings);
      const yes = c.attackers(x.square, x.color).length > 0;
      qs.push({ text: `Is the ${label(x)} on ${x.square} defended?`, opts: ['Yes', 'No'], answer: yes ? 'Yes' : 'No', square: x.square });
    }
    // 3. Can a piece take anything?
    const movers = pieces.filter((x) => x.type !== 'p' && x.type !== 'k');
    if (movers.length) {
      const x = pick(movers);
      const can = pieces.some((y) => y.color !== x.color && y.type !== 'k' && c.attackers(y.square, x.color).includes(x.square));
      qs.push({ text: `Can the ${label(x)} on ${x.square} take anything?`, opts: ['Yes', 'No'], answer: can ? 'Yes' : 'No', square: x.square });
    }
    return qs;
  }

  function hideBlind() {
    const it = s.item;
    it.phase = 'ask';
    clearInterval(s.tick);
    boards[0].setPieces({});
    blindPanel();
  }

  function blindPanel(last = null) {
    const it = s.item;
    const L = BLIND[level('blind')];
    let body;
    if (it.phase === 'look') {
      body = status('ask', 'Study the position', `The pieces vanish in <span id="tk-look">${it.left}s</span>. Then answer ${it.qs.length} questions from memory.`)
        + `<div class="bar drill-clock" aria-hidden="true"><span id="tk-look-bar" style="width:100%"></span></div>`
        + '<div class="row dock-actions"><button class="btn" type="button" data-tk="blind-hide">I\'m ready</button></div>';
    } else if (it.phase === 'ask') {
      const q = it.qs[it.q];
      body = (last ? status(last.ok ? 'good' : 'bad', last.ok ? 'Right' : `No: ${esc(last.answer)}`) : '')
        + status('ask', `Question ${it.q + 1} of ${it.qs.length}`, esc(q.text))
        + `<div class="tk-opts">${q.opts.map((o) => `<button class="btn" type="button" data-tk="blind-ans" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
    } else {
      body = (last ? status(last.ok ? 'good' : 'bad', last.ok ? 'Right' : `No: ${esc(last.answer)}`) : '')
        + status(it.right === it.qs.length ? 'good' : 'done', `${it.right} of ${it.qs.length} from memory`, it.right === it.qs.length ? 'A clear picture of the board.' : 'Here are the pieces again. Green: right. Red: missed.') + nextBtn();
    }
    panel(`<p class="tk-clock">${L.n >= 32 ? 'Full board' : `Up to ${L.n} pieces`} · ${L.secs} seconds to look</p>${body}`);
  }

  function blindAnswer(v) {
    const it = s.item;
    const q = it.qs[it.q];
    const ok = v === q.answer;
    if (ok) it.right++;
    q.ok = ok;
    it.q++;
    if (it.q >= it.qs.length) {
      it.phase = 'done';
      const all = it.right === it.qs.length;
      s.tried++;
      if (all) s.right++;
      score('blind', all);
      boards[0].setGame(new Chess(it.fen));
      for (const x of it.qs) boards[0].mark(x.square, x.ok ? 'good' : 'bad');
    }
    blindPanel({ ok, answer: q.answer });
  }

  // ------------------------------------------------------------ Guess the move

  function nextGuess() {
    const g = pick(fresh(s.data.games));
    s.seen.add(g.m);
    const me = g.r === '1-0' ? 'w' : 'b';
    const moves = g.m.split(' ');
    const c = new Chess();
    const startPly = me === 'w' ? 16 : 17;
    let last = null;
    for (let i = 0; i < startPly && i < moves.length; i++) { const mv = c.move(moves[i]); last = { from: mv.from, to: mv.to }; }
    s.item = { g, me, moves, ply: startPly, c, points: 0, guesses: 0, last: null, busy: false };
    s.answered = false;
    const b = new Board(document.getElementById('board'), {
      canMove: (col) => Boolean(s && s.item && !s.item.busy && !s.item.done && col === s.item.me && s.item.c.turn() === s.item.me),
      onMove: guessMove,
    });
    boards = [b];
    b.setOrientation(me);
    b.setGame(c, last);
    guessPanel();
  }

  const GUESSES = 10;

  function guessPanel() {
    const it = s.item;
    const g = it.g;
    const head = `<p class="tk-clock">${colorName('w')} ${g.we} v ${colorName('b')} ${g.be} · Lichess ${g.tc} game · you're ${colorName(it.me)}, the side that won</p>
      <p class="tk-score"><strong>${it.points}</strong> of ${it.guesses * 3} points · move ${Math.min(it.guesses + 1, GUESSES)} of ${GUESSES}</p>`;
    let body = '';
    if (it.last) {
      const l = it.last;
      body += status(l.pts >= 2 ? 'good' : l.pts === 1 ? 'done' : 'bad', l.title, l.text);
    }
    if (it.done) {
      const r = rec('guess');
      body += status('done', `Game done: ${it.points} of ${it.guesses * 3} points`, `${r.bestScore === it.points && it.points ? 'Your best yet. ' : ''}3 points for the player's move, 2 for one just as good, 1 for a decent one.`) + nextBtn('Another game');
    } else if (it.busy) {
      body += '<p class="loading">Stockfish is comparing the moves…</p>';
    } else {
      body += status('ask', 'Your move', `What would you play here as ${colorName(it.me)}?`);
    }
    panel(head + body);
  }

  async function guessMove(m) {
    const it = s && s.item;
    if (!it || it.busy || it.done) return false;
    const fen = it.c.fen();
    const test = new Chess(fen);
    let mv;
    try { mv = test.move(m); } catch { return false; }
    const master = new Chess(fen).move(it.moves[it.ply]);
    const mu = ucis(master);
    const yu = ucis(mv);
    it.busy = true;
    boards[0].setGame(test, { from: mv.from, to: mv.to });
    let pts = 3;
    let title = `${master.san}: the player's move`;
    let text = 'Exactly what they played.';
    if (yu !== mu) {
      guessPanel();
      const my = token;
      const [a, b] = [await analyse(fen, { depth: 12, movetime: 500, searchmoves: [yu] }), await analyse(fen, { depth: 12, movetime: 500, searchmoves: [mu] })];
      if (my !== token || !s) return true;
      const diff = sc(b) - sc(a);
      pts = diff <= 30 ? 2 : diff <= 100 ? 1 : 0;
      title = pts === 2 ? `${mv.san}: just as good` : pts === 1 ? `${mv.san}: decent` : `${mv.san}: Stockfish prefers theirs`;
      text = `They played ${master.san} (${fmt(sc(b))}). Yours: ${fmt(sc(a))}.`;
    }
    rankMove(fen, yu);
    it.points += pts;
    it.guesses++;
    it.last = { pts, title: esc(title), text: esc(text) };
    s.tried++;
    if (pts >= 2) s.right++;
    score('guess', pts >= 2);
    // Play the real move, then their reply.
    it.c.move(master.san);
    it.ply++;
    boards[0].setGame(it.c, { from: master.from, to: master.to });
    boards[0].setArrows(yu !== mu ? [{ ...uci(yu), kind: 'alt' }] : []);
    const finish = () => {
      it.done = true;
      it.busy = false;
      const r = rec('guess');
      if (it.points > (r.bestScore || 0)) { r.bestScore = it.points; persist(); }
      guessPanel();
    };
    if (it.guesses >= GUESSES || it.ply + 1 >= it.moves.length) { finish(); return true; }
    guessPanel();
    const my = token;
    s.timer = setTimeout(() => {
      if (my !== token || !s) return;
      const reply = it.c.move(it.moves[it.ply]);
      it.ply++;
      boards[0].setArrows([]);
      boards[0].setGame(it.c, { from: reply.from, to: reply.to });
      it.busy = false;
      if (it.ply >= it.moves.length) finish();
      else guessPanel();
    }, 900);
    return true;
  }

  // ------------------------------------------------------------ Plan finder

  function nextPlan() {
    const L = level('plan');
    const pool = s.data.plans.filter((p) => L > 1 || p.opts.slice(1).every((o) => p.opts[0][2] - o[2] >= 200));
    const p = pick(fresh(pool.length ? pool : s.data.plans));
    s.seen.add(p.fen);
    s.item = { ...p, order: shuffle([0, 1, 2]), turn: p.fen.split(' ')[1] };
    s.answered = false;
    const b = new Board(document.getElementById('board'));
    boards = [b];
    b.setOrientation(s.item.turn);
    b.setGame(new Chess(p.fen));
    planPanel();
  }

  function planPanel(choice = null) {
    const it = s.item;
    const best = it.opts[0];
    const opt = (i) => {
      const [u, cat, v] = it.opts[i];
      const extra = choice === null ? '' : `<span class="tk-plan-val">${i === 0 ? `Stockfish's choice · ${fmt(v)}` : `${fmt(v)} (${((best[2] - v) / 100).toFixed(1)} worse)`}</span>`;
      return `<button class="tk-plan ${choice !== null && i === 0 ? 'right' : ''} ${choice === i && i !== 0 ? 'wrong' : ''}" type="button" data-tk="plan" data-i="${i}" ${choice !== null ? 'disabled' : ''}>
        <strong>${esc(PLAN_NAMES[cat] || cat)}</strong><span>with ${esc(san(it.fen, u))}</span>${extra}</button>`;
    };
    let body = status(choice === null ? 'ask' : choice === 0 ? 'good' : 'bad',
      choice === null ? `${colorName(it.turn)} to move. Which plan?` : choice === 0 ? 'Right: that\'s the plan Stockfish backs' : 'Stockfish backs another plan',
      choice === null ? 'No tactics here. Look at your worst-placed piece, the pawn breaks and the kings, then choose.' : '');
    body += `<div class="tk-plans">${it.order.map(opt).join('')}</div>`;
    if (choice !== null) body += nextBtn();
    panel(body);
  }

  // ------------------------------------------------------------ Find the defence

  function nextDefend() {
    const pool = s.data.defend.filter((p) => level('defend') > 1 || p.s - p.second >= 350);
    const p = pick(fresh(pool.length ? pool : s.data.defend));
    s.seen.add(p.fen);
    s.item = { ...p };
    s.answered = false;
    s.checking = false;
    const b = new Board(document.getElementById('board'), {
      canMove: (c) => Boolean(s && !s.answered && !s.checking && c === s.item.turn),
      onMove: defendMove,
    });
    boards = [b];
    b.setOrientation(p.turn);
    b.setGame(new Chess(p.fen));
    defendPanel();
  }

  function defendPanel(result = null) {
    const it = s.item;
    let body;
    if (!result) {
      body = status('ask', `You're ${colorName(it.turn)}, under attack`, 'Only one move holds the position. First work out what your opponent is threatening, then find the defence.')
        + (s.checking ? '<p class="loading">Stockfish is checking…</p>' : '<div class="row dock-actions"><button class="btn ghost" type="button" data-tk="defend-show">Show me</button></div>');
    } else {
      const best = san(it.fen, it.best);
      body = status(result.ok ? 'good' : 'bad', result.ok ? `${esc(result.san || best)} holds` : result.shown ? `The defence: ${esc(best)}` : `${esc(result.san)} doesn't hold`,
        result.ok ? `Stockfish: ${fmt(result.v)} for you. Every other move loses at least ${((it.s - it.second) / 100).toFixed(1)} pawns more.`
          : `${result.san ? `After ${esc(result.san)}: ${fmt(result.v)} for you. ` : ''}${esc(best)} keeps it at ${fmt(it.s)}; the next best move gets ${fmt(it.second)}.`) + nextBtn();
    }
    panel(body);
  }

  async function defendMove(m) {
    if (!s || s.answered || s.checking) return false;
    const it = s.item;
    const c = new Chess(it.fen);
    let mv;
    try { mv = c.move(m); } catch { return false; }
    boards[0].setGame(c, { from: mv.from, to: mv.to });
    const u = ucis(mv);
    let v = it.s;
    let ok = u === it.best;
    if (!ok) {
      s.checking = true;
      defendPanel();
      const my = token;
      const r = await analyse(it.fen, { depth: 12, movetime: 600, searchmoves: [u] });
      if (my !== token || !s) return true;
      s.checking = false;
      v = sc(r);
      ok = v >= it.s - 60;
    }
    rankMove(it.fen, u);
    finishDefend({ ok, san: mv.san, v });
    return true;
  }

  function finishDefend(result) {
    const it = s.item;
    s.answered = true;
    s.tried++;
    if (result.ok) s.right++;
    score('defend', result.ok);
    boards[0].setGame(new Chess(it.fen));
    boards[0].setArrows([{ ...uci(it.best), kind: 'main' }, ...(result.ok || !result.san ? [] : [{ ...uci(ucis(new Chess(it.fen).move(result.san))), kind: 'answer' }])]);
    defendPanel(result);
  }

  // ------------------------------------------------------------ Count the trades

  /** Everything that can take on `sq` does, cheapest piece first, until nothing can. */
  function exchange(fen, sq) {
    const c = new Chess(fen);
    const seq = [];
    for (let i = 0; i < 12; i++) {
      const caps = c.moves({ verbose: true }).filter((m) => m.to === sq && m.captured);
      if (!caps.length) break;
      caps.sort((a, b) => V[a.piece] - V[b.piece] || (b.promotion === 'q') - (a.promotion === 'q'));
      const m = c.move(caps[0]);
      seq.push(m);
    }
    return seq;
  }

  const COUNT = [null, { len: [2, 3], watch: true, ms: 1000 }, { len: [3, 4], watch: true, ms: 800 }, { len: [2, 4], watch: false, ms: 700 }, { len: [4, 6], watch: false, ms: 600 }, { len: [5, 12], watch: false, ms: 500 }];

  function nextCount() {
    const L = COUNT[level('count')];
    let item = null;
    for (let tries = 0; tries < 300 && !item; tries++) {
      const p = pick(s.data.pos);
      if (s.seen.has(p.fen)) continue;
      const c = new Chess(p.fen);
      if (c.inCheck()) continue;
      const targets = [...new Set(c.moves({ verbose: true }).filter((m) => m.captured && m.captured !== 'k').map((m) => m.to))];
      for (const sq of shuffle(targets)) {
        const seq = exchange(p.fen, sq);
        if (seq.length < L.len[0] || seq.length > L.len[1]) continue;
        let net = 0;
        for (const m of seq) net += (m.color === 'w' ? 1 : -1) * (V[m.captured] + (m.promotion ? V[m.promotion] - 1 : 0));
        item = { fen: p.fen, sq, seq, net, turn: p.turn };
        break;
      }
      s.seen.add(p.fen);
    }
    s.item = item;
    s.answered = false;
    const b = new Board(document.getElementById('board'));
    boards = [b];
    b.setOrientation('w');
    b.setGame(new Chess(item.fen));
    b.mark(item.sq, 'hint');
    if (L.watch) playTrades(() => { s.item.watched = true; countPanel(); });
    countPanel();
  }

  function playTrades(done) {
    const it = s.item;
    const L = COUNT[level('count')];
    const c = new Chess(it.fen);
    const my = token;
    it.playing = true;
    let i = 0;
    const step = () => {
      if (my !== token || !s) return;
      if (i >= it.seq.length) { it.playing = false; done(); return; }
      const m = c.move(it.seq[i].san);
      boards[0].setGame(c, { from: m.from, to: m.to });
      boards[0].mark(it.sq, 'hint');
      i++;
      s.timer = setTimeout(step, L.ms);
    };
    s.timer = setTimeout(step, 600);
  }

  const verdict = (net) => (net > 0 ? 'White' : net < 0 ? 'Black' : 'Level');

  function countPanel(choice = null) {
    const it = s.item;
    const L = COUNT[level('count')];
    let body;
    if (choice === null) {
      if (L.watch && !it.watched) body = status('ask', 'Watch the trades on the marked square', `${colorName(it.turn)} takes first. Count what each side wins.`) + '<p class="loading">Playing…</p>';
      else {
        body = status('ask', L.watch ? 'Who came out ahead?' : 'Who comes out ahead?',
          L.watch ? 'Count what each side took.' : `${colorName(it.turn)} takes first on the marked square, then every piece that can take there does, cheapest first. Work it out before you watch.`)
          + `<div class="tk-opts tk-three">${['White', 'Black', 'Level'].map((v) => `<button class="btn" type="button" data-tk="count" data-v="${v}">${v === 'Level' ? 'Even trade' : `${v} wins material`}</button>`).join('')}</div>`;
      }
    } else {
      const ok = choice === verdict(it.net);
      const line = it.seq.map((m) => m.san).join(' ');
      const w = it.seq.filter((m) => m.color === 'w').reduce((a, m) => a + V[m.captured], 0);
      const bl = it.seq.filter((m) => m.color === 'b').reduce((a, m) => a + V[m.captured], 0);
      body = status(ok ? 'good' : 'bad', ok ? 'Right' : 'Not quite', `${esc(line)}. White takes ${w} point${w === 1 ? '' : 's'}, Black takes ${bl}: ${it.net === 0 ? 'an even trade' : `${verdict(it.net)} is ${Math.abs(it.net)} ahead`}.`)
        + (it.playing ? '<p class="loading">Playing it out…</p>' : nextBtn());
    }
    panel(`<p class="tk-clock">${it.seq.length} captures · ${L.watch ? 'watch, then answer' : 'answer, then watch'}</p>${body}`);
  }

  // ------------------------------------------------------------ Endgame races

  const RACE = [null, { piece: 'Q', slack: (p) => Math.max(p * 2, p + 6) }, { piece: 'Q', slack: (p) => p + 3 }, { piece: 'R', slack: (p) => Math.ceil(p * 1.6) + 2 }, { piece: 'R', slack: (p) => p + 3 }, { piece: 'R', slack: (p) => p + 1 }];

  function randomMatePosition(piece) {
    const sqs = [];
    for (const f of 'abcdefgh') for (const r of '12345678') sqs.push(f + r);
    for (;;) {
      const [wk, wp, bk] = shuffle(sqs.slice()).slice(0, 3);
      const d = (a, b) => Math.max(Math.abs(a.charCodeAt(0) - b.charCodeAt(0)), Math.abs(a[1] - b[1]));
      if (d(wk, bk) < 2) continue;
      const c = new Chess();
      c.clear();
      c.put({ type: 'k', color: 'w' }, wk);
      c.put({ type: piece.toLowerCase(), color: 'w' }, wp);
      c.put({ type: 'k', color: 'b' }, bk);
      // Black mustn't be in check (it's White's move), and the piece mustn't be hanging.
      const fen = c.fen().replace(' b ', ' w ');
      let g;
      try { g = new Chess(fen); } catch { continue; }
      const asBlack = new Chess(fen.replace(' w ', ' b '));
      if (asBlack.inCheck() || g.isGameOver()) continue;
      if (d(wp, bk) <= 1 && d(wp, wk) > 1) continue;
      return fen;
    }
  }

  async function nextRace() {
    const L = RACE[level('race')];
    const my = token;
    panel(status('ask', 'Setting up a race…', 'Stockfish is working out the fastest mate.'));
    let fen;
    let par = null;
    for (let tries = 0; tries < 6 && !par; tries++) {
      fen = randomMatePosition(L.piece);
      const a = await analyse(fen, { movetime: L.piece === 'Q' ? 1500 : 3000 });
      if (my !== token || !s) return;
      if (a.mate && a.mate > 0 && a.mate >= (L.piece === 'Q' ? 5 : 9)) par = a.mate;
    }
    if (!par) { panel(status('bad', "Couldn't set up a race", 'Try again.') + nextBtn('Try again')); return; }
    const c = new Chess(fen);
    s.item = { fen, par, limit: L.slack(par), c, moves: 0, done: false, busy: false, result: null };
    const b = new Board(document.getElementById('board'), {
      canMove: (col) => Boolean(s && s.item && !s.item.done && !s.item.busy && col === 'w'),
      onMove: raceMove,
    });
    boards = [b];
    b.setOrientation('w');
    b.setGame(c);
    racePanel();
  }

  function racePanel() {
    const it = s.item;
    const L = RACE[level('race')];
    const left = it.limit - it.moves;
    let body;
    if (it.done) {
      const r = it.result;
      body = status(r.ok ? 'good' : 'bad', r.title, r.text) + nextBtn(r.ok ? 'Next race' : 'Try another');
    } else {
      body = status('ask', `Mate in ${it.limit} moves or fewer`, `${L.piece === 'Q' ? 'Queen' : 'Rook'} and king against a king. Stockfish's fastest mate is ${it.par}. Push the king to the edge, and leave it a square until the mate.`)
        + (it.busy ? '<p class="loading">Stockfish is moving…</p>' : '');
    }
    panel(`<p class="tk-clock tk-race-count"><strong>${it.moves}</strong> of ${it.limit} moves used${it.done ? '' : ` · ${left} left`}</p>
      <div class="bar drill-clock" aria-hidden="true"><span style="width:${(Math.max(0, left) / it.limit) * 100}%"></span></div>${body}`);
  }

  function endRace(ok, title, text) {
    const it = s.item;
    it.done = true;
    it.busy = false;
    it.result = { ok, title, text };
    s.tried++;
    if (ok) s.right++;
    const r = rec('race');
    if (ok) { r.won = (r.won || 0) + 1; r.bestWon = Math.max(r.bestWon || 0, level('race')); }
    score('race', ok);
    racePanel();
  }

  function raceMove(m) {
    const it = s && s.item;
    if (!it || it.done || it.busy) return false;
    let mv;
    try { mv = it.c.move(m); } catch { return false; }
    it.moves++;
    boards[0].setGame(it.c, { from: mv.from, to: mv.to });
    if (it.c.isCheckmate()) { endRace(true, `Checkmate in ${it.moves}`, it.moves <= it.par ? "As fast as Stockfish. That's perfect technique." : `${it.moves - it.par} more than the fastest. Inside the limit, so it counts.`); return true; }
    if (it.c.isStalemate()) { endRace(false, 'Stalemate', 'The king had no moves but was not in check, so it is a draw. Always leave it a square until the mate.'); return true; }
    if (it.c.isDraw()) { endRace(false, 'A draw', 'The position repeated or there is no longer enough to mate.'); return true; }
    if (it.moves >= it.limit) { endRace(false, 'Out of moves', `No mate within ${it.limit}. Box the king in step by step: each move should take a square away from it.`); return true; }
    it.busy = true;
    racePanel();
    const my = token;
    analyse(it.c.fen(), { depth: 10, movetime: 250 }).then((a) => {
      if (my !== token || !s || !a.best) return;
      const r = it.c.move(uci(a.best));
      boards[0].setGame(it.c, { from: r.from, to: r.to });
      it.busy = false;
      if (r.captured) { endRace(false, `The king took your ${NAME[r.captured]}`, 'Keep your piece protected by your king, or far from theirs.'); return; }
      if (it.c.isDraw()) { endRace(false, 'A draw', 'There is no longer enough to mate.'); return; }
      racePanel();
    });
    return true;
  }

  // ------------------------------------------------------------ Blunder check

  /** Squares where the side to move (and, with `both`, the other side) can capture or give check. */
  function scanTargets(fen, both) {
    const out = new Map();
    const add = (c) => { for (const m of c.moves({ verbose: true })) if (m.captured || /[+#]/.test(m.san)) (out.get(m.to) || out.set(m.to, []).get(m.to)).push(m); };
    add(new Chess(fen));
    if (both) { try { add(new Chess(passFen(fen))); } catch { /* the other side is in check: skip */ } }
    return out;
  }

  const SCAN = [null, { both: false, secs: 25, n: [2, 5] }, { both: true, secs: 25, n: [3, 8] }, { both: true, secs: 15, n: [4, 9] }];

  function nextScan() {
    const L = SCAN[level('scan')];
    let item = null;
    for (let i = 0; i < 300 && !item; i++) {
      const p = pick(s.data.pos);
      if (s.seen.has(p.fen) || new Chess(p.fen).inCheck()) continue;
      const t = scanTargets(p.fen, L.both);
      if (t.size >= L.n[0] && t.size <= L.n[1]) item = { fen: p.fen, turn: p.turn, targets: t };
      s.seen.add(p.fen);
    }
    s.item = { ...item, found: [], wrong: 0, flash: '', left: L.secs, checked: false };
    // Play each capture or check as a move; the piece goes back after each one.
    // On levels 2 and 3 either side's pieces move (their moves come from the same position, their turn).
    const mine = new Chess(item.fen);
    let theirs = null;
    if (L.both) { try { theirs = new Chess(passFen(item.fen)); } catch { theirs = null; } }
    const b = new Board(document.getElementById('board'), {
      noDests: true, // the dots would give the captures away
      onMove: scanMove,
    });
    b.canMovePiece = (sq) => { const p = b.pieces[sq]; return Boolean(p) && !s.item.checked && (p[0] === item.turn || Boolean(theirs)); };
    b.legalFrom = (sq) => {
      const p = sq && b.pieces[sq];
      if (!p) return [];
      const g = p[0] === item.turn ? mine : theirs;
      return g ? g.moves({ square: sq, verbose: true }) : [];
    };
    boards = [b];
    b.setOrientation(item.turn);
    b.setGame(mine);
    b.lastMove = null; // one less colour: the last move doesn't matter here
    b.render();
    scanPanel();
    s.tick = setInterval(() => {
      if (!s || s.item.checked) return;
      s.item.left--;
      const bar = document.getElementById('tk-scan-bar');
      if (bar) bar.style.width = `${(s.item.left / L.secs) * 100}%`;
      const t = document.getElementById('tk-scan-left');
      if (t) t.textContent = `${s.item.left}s`;
      if (s.item.left <= 0) checkScan();
    }, 1000);
  }

  /** A move entered on the board: a capture or check is found; anything else counts as one wrong. */
  function scanMove(m) {
    const it = s && s.item;
    if (!it || it.checked) return false;
    const b = boards[0];
    const hit = scanMoves(it).find((x) => x.from === m.from && x.to === m.to);
    if (hit) {
      if (!it.found.includes(hit)) { it.found.push(hit); play('correct'); }
      it.flash = `✓ ${saySan(hit)}`;
    } else {
      it.wrong++;
      play('wrong');
      const mv = b.legalFrom(m.from).find((x) => x.to === m.to);
      it.flash = `✗ ${mv ? mv.san : `${m.from}–${m.to}`} isn't a capture or a check`;
    }
    scanDraw();
    // The message goes where the instructions were, so the Check button stays on screen.
    const f = document.querySelector('.tk-dock .status .status-text');
    if (f) { f.textContent = it.flash; f.className = `status-text tk-scan-flash ${hit ? 'ok' : 'no'}`; f.setAttribute('aria-live', 'polite'); }
    const n = document.getElementById('tk-scan-n');
    if (n) n.textContent = it.found.length;
    return false; // never play it: the position stays as it was
  }

  /** Found moves as green arrows with a tick where they land; after Check, missed ones in orange. */
  function scanDraw() {
    const it = s.item;
    const b = boards[0];
    b.marks = {};
    b.selected = null;
    const missed = it.checked ? scanMoves(it).filter((m) => !it.found.includes(m)) : [];
    for (const m of missed) b.marks[m.to] = 'scan-miss';
    for (const m of it.found) b.marks[m.to] = 'scan-found';
    b.setArrows([...it.found.map((m) => ({ from: m.from, to: m.to, kind: 'found' })), ...missed.slice(0, 10).map((m) => ({ from: m.from, to: m.to, kind: 'learn' }))]);
    b.render();
  }

  /** Each capture or check once (a pawn that can promote four ways is one move). */
  const scanMoves = (it) => {
    const seen = new Map();
    for (const m of [...it.targets.values()].flat()) if (!seen.has(m.from + m.to)) seen.set(m.from + m.to, m);
    return [...seen.values()];
  };
  const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
  const saySan = (m) => `${m.san}${m.captured ? ` takes a ${PIECE[m.captured]}` : ''}${/#/.test(m.san) ? ', mate' : /\+/.test(m.san) ? (m.captured ? ', check' : ' gives check') : ''}`;

  function checkScan() {
    const it = s.item;
    it.checked = true;
    clearInterval(s.tick);
    scanDraw();
    const moves = scanMoves(it);
    const found = it.found;
    const missed = moves.filter((m) => !found.includes(m));
    const ok = !missed.length && !it.wrong;
    s.tried++;
    if (ok) s.right++;
    it.result = { ok, found, missed, wrong: it.wrong, total: moves.length };
    score('scan', ok);
    scanPanel();
  }

  function scanPanel() {
    const it = s.item;
    const L = SCAN[level('scan')];
    let body;
    if (!it.checked) {
      body = status('ask', `${colorName(it.turn)} to move. ${L.both ? 'Both sides' : 'Your side only'}`, `Play every capture and check for ${L.both ? 'either side' : colorName(it.turn)}, one at a time. Each piece goes back after its move.`)
        + `<div class="bar drill-clock" aria-hidden="true"><span id="tk-scan-bar" style="width:${(it.left / L.secs) * 100}%"></span></div>`
        + `<p class="tk-clock"><span id="tk-scan-n">${it.found.length}</span> found · <span id="tk-scan-left">${it.left}s</span> left</p>`

        + '<div class="row dock-actions"><button class="btn primary" type="button" data-tk="scan-check">Check</button></div>';
    } else {
      const r = it.result;
      const all = r.found.length === r.total;
      const head = all ? (r.total === 1 ? 'Found it' : r.total === 2 ? 'Found both' : `All ${r.total} found`) : `${r.found.length} of ${r.total} found`;
      const side = (m) => (L.both && m.color !== it.turn ? ' (theirs)' : '');
      const list = (ms) => ms.map((m) => saySan(m) + side(m)).join(', ');
      const text = [
        r.found.length && !r.missed.length ? `✓ ${list(r.found)}.` : '', // the green arrows already show what you found
        r.missed.length <= 3 ? (r.missed.length ? `? Missed: ${list(r.missed)}.` : '')
          : L.both ? `? Missed ${r.missed.length}. Yours: ${r.missed.filter((m) => m.color === it.turn).map((m) => m.san).join(', ') || 'none'}. Theirs: ${r.missed.filter((m) => m.color !== it.turn).map((m) => m.san).join(', ') || 'none'}.`
            : `? Missed ${r.missed.length}: ${r.missed.map((m) => m.san).join(', ')}.`,
        r.wrong ? `✗ ${r.wrong === 1 ? "One move wasn't" : `${r.wrong} moves weren't`} a capture or a check.` : '',
      ].filter(Boolean).join(' ');
      body = status(r.ok ? 'good' : 'bad', r.wrong ? `${head}, ${r.wrong} wrong` : head, text) + nextBtn();
    }
    panel(body);
  }

  // ------------------------------------------------------------ Knight routes

  const KNIGHT = [null, { pawns: 0, d: [3, 4] }, { pawns: 2, d: [3, 5] }, { pawns: 4, d: [3, 5] }, { pawns: 6, d: [4, 6] }];
  const sqName = (f, r) => String.fromCharCode(97 + f) + (r + 1);
  const knightSteps = (sq) => {
    const f = sq.charCodeAt(0) - 97;
    const r = Number(sq[1]) - 1;
    return [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]].map(([a, b]) => [f + a, r + b]).filter(([x, y]) => x >= 0 && x < 8 && y >= 0 && y < 8).map(([x, y]) => sqName(x, y));
  };

  function knightRoute(from, to, bad) {
    const prev = new Map([[from, null]]);
    const q = [from];
    while (q.length) {
      const x = q.shift();
      if (x === to) break;
      for (const y of knightSteps(x)) if (!prev.has(y) && !bad.has(y)) { prev.set(y, x); q.push(y); }
    }
    if (!prev.has(to)) return null;
    const path = [];
    for (let x = to; x; x = prev.get(x)) path.unshift(x);
    return path;
  }

  function nextKnight() {
    const L = KNIGHT[level('knight')];
    const all = [];
    for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) all.push(sqName(f, r));
    let item = null;
    while (!item) {
      const pawns = shuffle(all.filter((q) => q[1] !== '1' && q[1] !== '8')).slice(0, L.pawns);
      const bad = new Set(pawns);
      for (const p of pawns) { const f = p.charCodeAt(0) - 97; const r = Number(p[1]) - 1; for (const df of [-1, 1]) if (f + df >= 0 && f + df < 8 && r > 0) bad.add(sqName(f + df, r - 1)); }
      const free = all.filter((q) => !bad.has(q));
      const from = pick(free);
      const to = pick(free);
      const path = from !== to && knightRoute(from, to, bad);
      if (path && path.length - 1 >= L.d[0] && path.length - 1 <= L.d[1]) item = { from, to, pawns, bad, best: path, at: from, moves: 0, trail: [from], done: false };
    }
    s.item = item;
    const b = new Board(document.getElementById('board'), { onSquareClick: knightTap });
    boards = [b];
    b.setOrientation('w');
    knightDraw();
    knightPanel();
  }

  function knightDraw() {
    const it = s.item;
    const map = { [it.at]: 'wN' };
    for (const p of it.pawns) map[p] = 'bP';
    const b = boards[0];
    b.setPieces(map);
    b.marks = { [it.to]: 'hint' };
    if (it.done && it.result.taken) b.marks[it.at] = 'bad';
    b.render();
  }

  function knightTap(sq) {
    const it = s && s.item;
    if (!it || it.done || !knightSteps(it.at).includes(sq) || it.pawns.includes(sq)) return;
    it.at = sq;
    it.moves++;
    it.trail.push(sq);
    if (it.bad.has(sq)) finishKnight({ ok: false, taken: true });
    else if (sq === it.to) finishKnight({ ok: it.moves === it.best.length - 1 });
    else { knightDraw(); knightPanel(); }
  }

  function finishKnight(result) {
    const it = s.item;
    it.done = true;
    it.result = result;
    s.tried++;
    if (result.ok) s.right++;
    score('knight', result.ok);
    knightDraw();
    const arrows = [];
    for (let i = 1; i < it.best.length; i++) arrows.push({ from: it.best[i - 1], to: it.best[i], kind: 'main' });
    if (!result.ok) boards[0].setArrows(arrows);
    knightPanel();
  }

  function knightPanel() {
    const it = s.item;
    const fewest = it.best.length - 1;
    let body;
    if (!it.done) {
      body = status('ask', `Knight to ${it.to} in ${fewest} moves`, `Tap a square to jump there.${it.pawns.length ? " Don't land where a pawn can take the knight (pawns take diagonally forward, down the board)." : ''}`)
        + `<p class="tk-clock"><strong>${it.moves}</strong> move${it.moves === 1 ? '' : 's'} so far</p>`;
    } else {
      const r = it.result;
      body = status(r.ok ? 'good' : 'bad', r.taken ? 'Taken by a pawn' : r.ok ? `There in ${it.moves}: the fewest` : `There in ${it.moves}; ${fewest} was possible`,
        r.ok ? 'Quick knight vision. It pays off every time you look for forks.' : `A shortest route: ${it.best.join(' → ')}.`) + nextBtn();
    }
    panel(body);
  }

  // ------------------------------------------------------------ What's their plan?

  /** What kind of plan a quiet move is: the same labels as Plan finder (null for checks and odd captures). */
  function planCategory(c, m) {
    const me = c.turn();
    const them = other(me);
    const fileOf = (sq) => sq.charCodeAt(0) - 97;
    const rankOf = (sq) => Number(sq[1]) - 1;
    let ek = null;
    for (const row of c.board()) for (const x of row) if (x && x.type === 'k' && x.color === them) ek = x.square;
    if (m.san.startsWith('O-O')) return 'castle';
    if (/[+#]/.test(m.san)) return null;
    if (m.captured) return V[m.captured] === V[m.piece] && m.piece !== 'p' ? 'trade' : null;
    if (m.piece === 'p') {
      if ('cdef'.includes(m.to[0]) && [3, 4].includes(rankOf(m.to))) return 'centre';
      if (Math.abs(fileOf(m.to) - fileOf(ek)) <= 1) return 'storm';
      return 'space';
    }
    if (m.piece === 'r') {
      let own = false;
      for (const row of c.board()) for (const x of row) if (x && x.type === 'p' && x.color === me && x.square[0] === m.to[0]) own = true;
      if (!own && m.from[0] !== m.to[0]) return 'file';
    }
    if (m.piece === 'k') return null;
    if (Math.max(Math.abs(fileOf(m.to) - fileOf(ek)), Math.abs(rankOf(m.to) - rankOf(ek))) <= 2) return 'king';
    return 'improve';
  }

  function nextTheirPlan() {
    let item = null;
    for (let tries = 0; tries < 200 && !item; tries++) {
      const g = pick(s.data.games);
      const moves = g.m.split(' ');
      const ply = 14 + Math.floor(Math.random() * Math.min(26, moves.length - 20));
      const c = new Chess();
      let last = null;
      for (let i = 0; i < ply; i++) { const mv = c.move(moves[i]); last = { from: mv.from, to: mv.to }; }
      if (c.inCheck()) continue;
      const legal = c.moves({ verbose: true });
      const real = legal.find((m) => m.san === moves[ply]);
      const cat = real && planCategory(c, real);
      if (!cat) continue;
      const byCat = {};
      for (const m of legal) { const k = planCategory(c, m); if (k && k !== cat) (byCat[k] ||= []).push(m); }
      const cats = shuffle(Object.keys(byCat)).slice(0, 2);
      if (cats.length < 2) continue;
      const opts = shuffle([{ m: real, cat, real: true }, ...cats.map((k) => ({ m: pick(byCat[k]), cat: k }))]);
      item = { fen: c.fen(), c, g, moves, ply, last, opts, them: c.turn(), real: moves[ply] };
    }
    s.item = item;
    s.answered = false;
    const b = new Board(document.getElementById('board'));
    boards = [b];
    b.setOrientation(other(item.them));
    b.setGame(item.c, item.last);
    theirPlanPanel();
  }

  function theirPlanPanel(choice = null) {
    const it = s.item;
    const them = colorName(it.them);
    let body = status(choice === null ? 'ask' : it.opts[choice].real ? 'good' : 'bad',
      choice === null ? `You're ${colorName(other(it.them))}. ${them} is about to move.` : it.opts[choice].real ? 'Right: that was their plan' : `They had another plan`,
      choice === null ? `What is ${them} planning? Think about their worst piece, their pawn breaks and your king.` : `${them} played ${esc(it.real)}. ${it.playing ? 'Watch the next few moves of the game.' : 'That was the game.'}`);
    body += `<div class="tk-plans">${it.opts.map((o, i) => `<button class="tk-plan ${choice !== null && o.real ? 'right' : ''} ${choice === i && !o.real ? 'wrong' : ''}" type="button" data-tk="theirplan" data-i="${i}" ${choice !== null ? 'disabled' : ''}>
      <strong>${esc(PLAN_NAMES[o.cat])}</strong><span>with ${esc(o.m.san)}</span></button>`).join('')}</div>`;
    if (choice !== null) body += it.playing ? '<p class="loading">Playing on…</p>' : nextBtn();
    panel(body);
  }

  function playOn(n, done) {
    const it = s.item;
    const my = token;
    it.playing = true;
    let k = 0;
    const step = () => {
      if (my !== token || !s) return;
      if (k >= n || it.ply >= it.moves.length) { it.playing = false; done(); return; }
      const mv = it.c.move(it.moves[it.ply]);
      it.ply++;
      k++;
      boards[0].setGame(it.c, { from: mv.from, to: mv.to });
      s.timer = setTimeout(step, 1100);
    };
    step();
  }

  // ------------------------------------------------------------ Daily challenge

  const DAILY_START = '2026-12-24';
  const dayKeyOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function dailyNumber(day = dayKeyOf(Date.now())) {
    return Math.max(1, Math.round((new Date(`${day}T12:00:00`) - new Date(`${DAILY_START}T12:00:00`)) / 864e5) + 1);
  }

  let puzzlePromise = null;
  async function dailyPuzzle(day) {
    if (!puzzlePromise) puzzlePromise = fetch(new URL('../data/puzzles.json', import.meta.url)).then((r) => r.json()).catch((e) => { puzzlePromise = null; throw e; });
    const d = await puzzlePromise;
    const all = [];
    const seen = new Set();
    for (const c of d.categories) for (const p of c.puzzles) if (!seen.has(p.id) && p.rating >= 900 && p.rating <= 1600) { seen.add(p.id); all.push(p); }
    all.sort((a, b) => (a.id < b.id ? -1 : 1));
    // The same puzzle for everyone on the same day: a fixed shuffle of the list, stepped through day by day.
    const n = dailyNumber(day);
    return all[(n * 7919) % all.length];
  }

  async function startDaily() {
    const day = dayKeyOf(Date.now());
    const my = token;
    const p = await dailyPuzzle(day);
    if (my !== token || !s) return;
    const moves = p.moves.split(' ');
    const c = new Chess(p.fen);
    const rec2 = ((getData().drills ||= {}).daily ||= { days: {} });
    const prev = rec2.days[day];
    s.item = { p, day, moves, c, idx: 0, tries: 0, hint: false, shown: false, start: 0, done: false, prev, me: other(c.turn()) };
    const b = new Board(document.getElementById('board'), {
      canMove: (col) => Boolean(s && s.item && !s.item.done && !s.item.busy && col === s.item.me && s.item.idx % 2 === 1),
      onMove: dailyMove,
    });
    boards = [b];
    b.setOrientation(s.item.me);
    b.setGame(c);
    dailyPanel();
    s.item.busy = true;
    s.timer = setTimeout(() => { dailyReply(); s.item.start = Date.now(); }, 700);
  }

  function dailyReply() {
    const it = s.item;
    const mv = it.c.move(uci(it.moves[it.idx]));
    it.idx++;
    boards[0].setGame(it.c, { from: mv.from, to: mv.to });
    it.busy = false;
    dailyPanel();
  }

  function dailyMove(m) {
    const it = s && s.item;
    if (!it || it.done || it.busy) return false;
    const fen = it.c.fen();
    const want = it.moves[it.idx];
    const test = new Chess(fen);
    let mv;
    try { mv = test.move(m); } catch { return false; }
    rankMove(fen, ucis(mv));
    if (ucis(mv) === want || test.isCheckmate()) {
      it.c.move(m);
      it.idx++;
      boards[0].marks = {};
      boards[0].setGame(it.c, { from: mv.from, to: mv.to });
      if (it.idx >= it.moves.length || it.c.isCheckmate()) { finishDaily(); return true; }
      it.busy = true;
      dailyPanel('good');
      s.timer = setTimeout(dailyReply, 600);
      return true;
    }
    it.tries++;
    boards[0].mark(mv.to, 'bad', 700);
    dailyPanel('bad');
    return false;
  }

  function finishDaily() {
    const it = s.item;
    it.done = true;
    const ms = Date.now() - (it.start || Date.now());
    const result = { first: !it.tries && !it.hint && !it.shown, tries: it.tries, hint: it.hint, shown: it.shown, ms };
    it.result = result;
    const r = (getData().drills.daily ||= { days: {} });
    if (!it.prev) { r.days[it.day] = result; logActivity(getData(), 'drill:daily'); persist(); }
    dailyPanel();
  }

  function dailyStreak() {
    const days = ((getData().drills || {}).daily || {}).days || {};
    let n = 0;
    let t = Date.now();
    if (!days[dayKeyOf(t)]) t -= 864e5;
    while (days[dayKeyOf(t)]) { n++; t -= 864e5; }
    return n;
  }

  function dailyShareText(res, n) {
    const squares = `${'🟥'.repeat(Math.min(res.tries, 5))}${res.shown ? '⬛' : '🟩'}${res.hint ? ' 💡' : ''}`;
    const link = `${location.origin}${location.pathname}#daily`;
    return `Book Moves daily #${n}\n${squares}${res.shown ? ' looked at the solution' : ` ${clock(res.ms)}${res.first ? ' · first try' : ''}`}\n${link}`;
  }

  function dailyPanel(flash = null) {
    const it = s.item;
    const n = dailyNumber(it.day);
    const res = it.prev || (it.done ? it.result : null);
    let body = '';
    if (it.prev && !it.done) body += status('done', `You've done today's challenge`, `${it.prev.shown ? 'You looked at the solution.' : it.prev.first ? `✓ First try in ${clock(it.prev.ms)}.` : `Solved after ${it.prev.tries} wrong move${it.prev.tries === 1 ? '' : 's'}${it.prev.hint ? ' and a hint' : ''} in ${clock(it.prev.ms)}.`} Play it again for practice (it won't change your result), or come back tomorrow.`);
    if (it.done) {
      const r = it.result;
      body += status(r.shown ? 'bad' : r.first ? 'good' : 'done', r.shown ? 'Here is the solution' : r.first ? 'Solved, first try' : 'Solved', `${r.shown ? 'Look back through it and see why each move works.' : r.first ? 'No wrong moves, no hints.' : `${r.tries} wrong move${r.tries === 1 ? '' : 's'}${r.hint ? ', one hint' : ''}.`} ${r.shown ? '' : `${clock(r.ms)}. `}A new puzzle tomorrow.`);
    } else if (!it.prev || it.idx) {
      body += status(flash === 'bad' ? 'bad' : flash === 'good' ? 'good' : 'ask', flash === 'bad' ? 'Not that one. Try again' : flash === 'good' ? 'Good. Keep going' : `${colorName(it.me)} to move`, "Find the best move. Take your time: your time only shows when you're done, for sharing.");
    }
    const actions = it.done || it.prev
      ? `<div class="row dock-actions"><button class="btn primary" type="button" data-tk="daily-share">Share my result</button>${it.done ? '' : ''}</div>`
      : `<div class="row dock-actions"><button class="btn ghost" type="button" data-tk="daily-hint" ${it.hint ? 'disabled' : ''}>Hint</button><button class="btn ghost" type="button" data-tk="daily-show">Show solution</button></div>`;
    body += actions;
    if (res) body += `<p class="tk-clock">Daily streak: <strong>${dailyStreak()}</strong> day${dailyStreak() === 1 ? '' : 's'}</p>`;
    panel(`<p class="tk-clock">Puzzle ${esc(it.p.id)} · rated ${it.p.rating} · from the Lichess puzzle database</p>${body}`);
    s.shareText = res ? dailyShareText(res, n) : '';
  }

  async function shareDaily() {
    const text = s.shareText;
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(text);
      toast('Copied. Paste it to your mates.');
    } catch (err) { if (!err || err.name !== 'AbortError') toast("Sharing isn't available here."); }
  }

  function showDaily() {
    const it = s.item;
    it.shown = true;
    const step = () => {
      if (!s || s.item !== it || it.done) return;
      if (it.idx >= it.moves.length) { finishDaily(); return; }
      const mv = it.c.move(uci(it.moves[it.idx]));
      it.idx++;
      boards[0].setGame(it.c, { from: mv.from, to: mv.to });
      s.timer = setTimeout(step, 800);
    };
    it.busy = true;
    step();
  }

  // ------------------------------------------------------------ What works for you

  /** Your strengths, from My Coach's report or manual ratings, your puzzles and your thinking games. */
  function strengthsOf() {
    const d = getData();
    const c = d.coach || {};
    const out = [];
    const a = c.report && c.report.analysis;
    let bestOpening = null;
    if (a && a.openings) {
      for (const col of ['w', 'b']) for (const o of a.openings[col] || []) {
        if (o.n >= 5 && o.family !== 'Unknown opening' && (!bestOpening || o.score > bestOpening.score)) bestOpening = { ...o, color: col };
      }
      if (bestOpening && bestOpening.score >= 0.5) out.push({ id: 'opening', text: `You score ${Math.round(bestOpening.score * 100)}% with the ${bestOpening.family} as ${bestOpening.color === 'w' ? 'White' : 'Black'} (${bestOpening.n} games).` });
    }
    const r = (c.mode === 'manual' && c.manual ? c.manual.ratings : c.report && c.report.ratings) || {};
    const live = r.Rapid || r.Blitz;
    if (r.Daily && live && r.Daily - live >= 100) out.push({ id: 'time', text: `You play about ${Math.round((r.Daily - live) / 10) * 10} points stronger with time to think (Daily ${r.Daily}, ${r.Rapid ? 'Rapid' : 'Blitz'} ${live}).` });
    const byW = {};
    for (const h of Object.values(d.history || {})) for (const [w, [dc, dn]] of Object.entries(h.w || {})) { const x = (byW[w] ||= [0, 0]); x[0] += dc; x[1] += dn; }
    const top = Object.entries(byW).filter(([, [, n]]) => n >= 10).map(([w, [c2, n]]) => [w, c2 / n]).sort((x, y) => y[1] - x[1])[0];
    if (top && top[1] >= 0.6) out.push({ id: 'puzzles', text: `Your best puzzle area: ${(WEAKNESSES[top[0]] || {}).name || top[0]} (${Math.round(top[1] * 100)}% first try).` });
    const games = Object.entries(THINK).filter(([k, x]) => !x.page && (d.drills || {})[k] && d.drills[k].tried >= 10).map(([k]) => [k, d.drills[k].right / d.drills[k].tried]).sort((x, y) => y[1] - x[1])[0];
    if (games && games[1] >= 0.6) out.push({ id: 'game', text: `Your best thinking game: ${THINK[games[0]].name} (${Math.round(games[1] * 100)}% right).` });
    return { list: out, bestOpening };
  }

  /** The repertoire for your best opening, else your most-practised one. */
  function bestRep() {
    const d = getData();
    const reps = d.repertoires || [];
    if (!reps.length) return null;
    const { bestOpening: o } = strengthsOf();
    if (o) {
      const r = reps.find((x) => x.presetId === `coach:${o.color}:${o.family}`) || reps.find((x) => x.color === o.color && x.name.startsWith(o.family.split(' ')[0]));
      if (r) return r;
    }
    const known = (x) => Object.values(x.cards || {}).filter((cd) => cd && cd.state !== 'new').length;
    const own = (x) => (String(x.presetId || '').startsWith('coach:') ? 1 : 0); // a tie goes to one My Coach built for you
    return [...reps].sort((x, y) => known(y) - known(x) || own(y) - own(x))[0];
  }

  function renderStrengths() {
    cleanup();
    const st = strengthsOf();
    const rep = bestRep();
    const d = getData().drills || {};
    const acts = ['wopen', 'wtrade', 'wattack', 'wcand'];
    // Lead with the activity that fits your biggest strength.
    if (st.list.some((x) => x.id === 'time')) acts.sort((x) => (x === 'wcand' ? -1 : 0));
    const line = (k) => (d[k] && d[k].tried ? `${d[k].right || 0} of ${d[k].tried} right · level ${d[k].level || 1}` : 'Not tried yet');
    app.innerHTML = `
    <section class="home">
      <a class="back" href="#drills">← Drills</a>
      <div class="section-head"><h1 class="panel-title">What works for you</h1>
        <p class="sub">Practise the choices you're already good at in your games, so you make them more often.</p></div>
      <div class="card strengths">
        <h2 class="label">Your strengths</h2>
        ${st.list.length ? `<ul class="strength-list">${st.list.map((x) => `<li>💪 ${esc(x.text)}</li>`).join('')}</ul>`
          : '<p class="hint">Scan your games on My Coach, solve some puzzles or play the thinking games, and your strengths show here.</p>'}
      </div>
      <ul class="theme-grid drill-grid">${acts.map((k) => `
        <li><a class="theme-card" href="#drill-${k}"><strong>${esc(THINK[k].name)}</strong><span>${esc(k === 'wopen' && rep ? `${THINK[k].text} From your ${rep.name}.` : THINK[k].text)}</span><span class="hint">${esc(line(k))}</span></a></li>`).join('')}
      </ul>
      <p class="hint">Stockfish 17.1 judges every choice, on this device. Each position takes a few seconds to check.</p>
    </section>`;
  }

  const GAP = [0, 150, 80, 40]; // how much worse the other choices are, by level (centipawns)
  // ...and at most this much worse: a choice that just gives a piece away is no plan at all.
  const MAXGAP = [0, 400, 250, 150];

  /** Each move's score for the side to move, checked one at a time. */
  async function scoreMoves(fen, moves, depth = 10) {
    const out = [];
    for (const m of moves) {
      const r = await analyse(fen, { depth, movetime: 700, searchmoves: [ucis(m)] });
      out.push({ m, v: sc(r) });
    }
    return out;
  }

  /** A position from your best repertoire's last move, with you to move. */
  async function openingPosition() {
    const rep = bestRep();
    if (!rep) return null;
    const ls = R.lines(rep).filter((l) => l.moves && l.moves.length >= 4);
    if (!ls.length) return null;
    const l = pick(ls);
    const c = new Chess(R.keyToFen(rep.root));
    let last = null;
    for (const m of l.moves) { const mv = c.move(m); last = { from: mv.from, to: mv.to }; }
    if (c.turn() !== rep.color) {
      const r = await analyse(c.fen(), { depth: 10, movetime: 500 });
      if (!r.best) return null;
      const mv = c.move(uci(r.best));
      last = { from: mv.from, to: mv.to };
    }
    if (c.isGameOver()) return null;
    return { fen: c.fen(), last, me: rep.color, line: l.moves, rep: rep.name };
  }

  async function buildChoice(kind) {
    const L = level(kind);
    for (let tries = 0; tries < 14; tries++) {
      if (!s || s.kind !== kind) return null;
      let base;
      if (kind === 'wopen') {
        base = await openingPosition();
        if (!base) return { none: true };
      } else {
        // Trade or keep? needs a position where you're better and a like-for-like trade is on offer.
        const V2 = V;
        const pool = kind === 'wtrade'
          ? s.data.pos.filter((x) => x.s >= 100 && new Chess(x.fen).moves({ verbose: true }).some((m) => m.captured && m.piece !== 'p' && m.piece !== 'k' && V2[m.captured] === V2[m.piece]))
          : s.data.pos;
        const p = pick(fresh(pool));
        s.seen.add(p.fen);
        const c0 = new Chess(p.fen);
        if (c0.inCheck()) continue;
        base = { fen: p.fen, me: p.turn, last: null };
      }
      const c = new Chess(base.fen);
      const legal = c.moves({ verbose: true });
      let opts = null;
      if (kind === 'wopen') {
        const best = await analyse(base.fen, { depth: 12, movetime: 900 });
        const bm = legal.find((m) => ucis(m) === best.best);
        if (!bm) continue;
        const bestCat = planCategory(c, bm) || 'other';
        const label = (m) => PLAN_NAMES[planCategory(c, m)] || (m.captured ? `Take on ${m.to}` : /[+#]/.test(m.san) ? 'Give check' : 'Improve a piece');
        const others = shuffle(legal.filter((m) => m !== bm && planCategory(c, m) && planCategory(c, m) !== bestCat)).slice(0, 8);
        const scored = (await scoreMoves(base.fen, others, 9)).filter((x) => x.v <= sc(best) - GAP[L] && x.v >= sc(best) - MAXGAP[L]);
        const byCat = new Map();
        for (const x of scored) { const k = planCategory(c, x.m); if (!byCat.has(k)) byCat.set(k, x); }
        const two = [...byCat.values()].slice(0, 2);
        if (two.length < 2) continue;
        opts = [{ m: bm, v: sc(best), label: label(bm) }, ...two.map((x) => ({ ...x, label: label(x.m) }))];
      } else if (kind === 'wtrade') {
        const trades = legal.filter((m) => m.captured && m.piece !== 'p' && m.piece !== 'k' && V[m.captured] === V[m.piece]);
        const keeps = legal.filter((m) => !m.captured && !/[+#]/.test(m.san));
        if (!trades.length || keeps.length < 3) continue;
        const tr = (await scoreMoves(base.fen, trades.slice(0, 3), 10)).sort((x, y) => y.v - x.v)[0];
        const kr = await analyse(base.fen, { depth: 10, movetime: 900, searchmoves: keeps.map(ucis) });
        const km = keeps.find((m) => ucis(m) === kr.best);
        if (!km) continue;
        const kv = sc(kr);
        if (Math.abs(tr.v - kv) < [0, 100, 50, 20][L] || Math.max(tr.v, kv) < 80) continue;
        opts = [{ m: tr.m, v: tr.v, label: 'Trade pieces' }, { m: km, v: kv, label: 'Keep the pieces on' }];
      } else {
        const attacks = legal.filter((m) => /\+/.test(m.san) || ['king', 'storm'].includes(planCategory(c, m)));
        const safes = legal.filter((m) => !/[+#]/.test(m.san) && !m.captured && ['improve', 'castle'].includes(planCategory(c, m)) && !attacks.includes(m));
        if (attacks.length < 1 || safes.length < 2) continue;
        const ar = await analyse(base.fen, { depth: 10, movetime: 900, searchmoves: attacks.map(ucis) });
        const sr = await analyse(base.fen, { depth: 10, movetime: 900, searchmoves: safes.map(ucis) });
        const am = attacks.find((m) => ucis(m) === ar.best);
        const sm = safes.find((m) => ucis(m) === sr.best);
        if (!am || !sm) continue;
        if (Math.abs(sc(ar) - sc(sr)) < [0, 120, 60, 20][L]) continue;
        opts = [{ m: am, v: sc(ar), label: 'Attack' }, { m: sm, v: sc(sr), label: 'Make safe' }];
      }
      return { ...base, opts: shuffle(opts), best: Math.max(...opts.map((o) => o.v)) };
    }
    return null;
  }

  async function nextChoice() {
    const kind = s.kind;
    const my = token;
    s.item = { loading: true };
    s.answered = false;
    boards = [new Board(document.getElementById('board'))];
    panel(`${status('wait', 'Finding a position…', 'Stockfish is checking each choice. This takes a few seconds.')}<p class="loading">Thinking…</p>`);
    const it = await buildChoice(kind);
    if (my !== token || !s) return;
    if (!it || it.none) {
      panel(status('ask', it && it.none ? 'No repertoire yet' : "Couldn't find a position", it && it.none ? 'Add or build a repertoire first (Repertoires, or My Coach), then come back.' : 'Try again in a moment.') + nextBtn('Try again'));
      return;
    }
    s.item = it;
    boards[0].setOrientation(it.me);
    boards[0].setGame(new Chess(it.fen), it.last);
    choicePanel();
  }

  function choicePanel(pickI = null) {
    const it = s.item;
    const kind = s.kind;
    const ask = {
      wopen: [`Your ${it.rep || 'repertoire'} ends here`, `You're ${colorName(it.me)}. Which plan is best now?`],
      wtrade: [`You're ${colorName(it.me)} and better here`, 'Trade a pair of pieces, or keep them on the board?'],
      wattack: [`You're ${colorName(it.me)} to move`, 'Go for the attack, or make your position safe first?'],
    }[kind];
    const tol = [0, 60, 40, 25][level(kind)];
    let body;
    if (pickI === null) {
      body = status('ask', ask[0], ask[1]);
    } else {
      const o = it.opts[pickI];
      const ok = o.v >= it.best - tol;
      const close = it.opts.every((x) => x.v >= it.best - tol);
      body = status(ok ? 'good' : 'bad', close ? 'Both are fine here' : ok ? 'Good choice' : 'Not the best choice',
        close ? 'Stockfish rates them almost the same. Pick the one you understand better.' : `${ok ? 'Stockfish agrees.' : `Stockfish prefers ${esc(it.opts.find((x) => x.v === it.best).m.san)}.`} ${kind === 'wtrade' ? (it.opts.find((x) => x.v === it.best).label === 'Trade pieces' ? 'Trading when ahead leaves fewer pieces to defend with, and your extra material counts for more.' : 'Keeping pieces on is better here: a trade would let your opponent off the hook.') : kind === 'wattack' ? (it.opts.find((x) => x.v === it.best).label === 'Attack' ? 'The attack works because your pieces are ready for it.' : 'Making safe first is better: the attack doesn\'t quite work yet.') : ''}`);
    }
    body += `<div class="tk-plans">${it.opts.map((o, i) => {
      const why = pickI === null ? '' : `<span class="tk-why">${esc(fmt(o.v))} · ${esc(explainMove(it.fen, o.m.san, { mine: true }))}</span>`;
      const cls = pickI === null ? '' : o.v === it.best ? 'right' : i === pickI ? 'wrong' : '';
      return `<button class="tk-plan ${cls}" type="button" data-tk="choice" data-i="${i}" ${pickI !== null ? 'disabled' : ''}><strong>${esc(o.label)}</strong><span>with ${esc(o.m.san)}</span>${why}</button>`;
    }).join('')}</div>`;
    if (pickI !== null) body += nextBtn();
    panel(body);
  }

  function answerChoice(i) {
    const it = s.item;
    if (!it || it.loading || s.answered) return;
    s.answered = true;
    const tol = [0, 60, 40, 25][level(s.kind)];
    const ok = it.opts[i].v >= it.best - tol;
    s.tried++;
    if (ok) s.right++;
    score(s.kind, ok);
    boards[0].setArrows(it.opts.map((o, j) => ({ from: o.m.from, to: o.m.to, kind: o.v === it.best ? 'main' : j === i ? 'answer' : 'alt' })));
    choicePanel(i);
  }

  // Candidate moves: pick up to three moves on the board (they aren't played), then choose one.
  async function nextCand() {
    const p = pick(fresh(s.data.pos.filter((x) => !new Chess(x.fen).inCheck())));
    s.seen.add(p.fen);
    s.item = { fen: p.fen, me: p.turn, cands: [], stage: 'pick' };
    s.answered = false;
    const b = new Board(document.getElementById('board'), {
      canMove: (col) => Boolean(s && s.item.stage === 'pick' && col === s.item.me),
      onMove: (m) => {
        const it = s.item;
        let mv;
        try { mv = new Chess(it.fen).move(m); } catch { return false; }
        const at = it.cands.findIndex((x) => x.san === mv.san);
        if (at >= 0) it.cands.splice(at, 1); else if (it.cands.length < 3) it.cands.push(mv);
        candDraw();
        candPanel();
        return false; // the move isn't played: it's only a candidate
      },
    });
    boards = [b];
    b.setOrientation(p.turn);
    b.setGame(new Chess(p.fen));
    candPanel();
  }

  function candDraw() {
    const it = s.item;
    const b = boards[0];
    b.setGame(new Chess(it.fen));
    b.setArrows(it.stage === 'done'
      ? [{ ...uci(it.best), kind: 'main' }, ...it.cands.filter((m) => ucis(m) !== it.best).map((m) => ({ from: m.from, to: m.to, kind: m === it.chosen ? 'answer' : 'alt' }))]
      : it.cands.map((m) => ({ from: m.from, to: m.to, kind: 'learn' })));
  }

  function candPanel() {
    const it = s.item;
    const tol = [0, 80, 50, 30][level('wcand')];
    let body;
    if (it.stage === 'pick') {
      body = status('ask', `You're ${colorName(it.me)}. Pick up to three candidate moves`, 'Make each move on the board: it shows as an arrow but isn\'t played. Look at checks, captures and threats for both sides first. Make a move again to remove it.')
        + `<p class="tk-clock"><strong>${it.cands.length}</strong> of 3 picked${it.cands.length ? `: ${it.cands.map((m) => esc(m.san)).join(', ')}` : ''}</p>`
        + `<div class="row dock-actions"><button class="btn primary" type="button" data-tk="cand-done" ${it.cands.length ? '' : 'disabled'}>Choose one →</button></div>`;
    } else if (it.stage === 'checking') {
      body = status('wait', 'Stockfish is checking…', 'Comparing your candidates with its best move.') + '<p class="loading">Thinking…</p>';
    } else if (it.stage === 'choose') {
      body = status('ask', 'Now choose your move', 'Of your candidates, which would you play?')
        + `<div class="tk-plans">${it.cands.map((m, i) => `<button class="tk-plan" type="button" data-tk="cand-pick" data-i="${i}"><strong>${esc(m.san)}</strong></button>`).join('')}</div>`;
    } else {
      const found = it.cands.some((m) => it.scores[ucis(m)] >= it.bestV - tol);
      const ok = it.scores[ucis(it.chosen)] >= it.bestV - tol;
      body = status(ok ? 'good' : found ? 'ok' : 'bad', ok ? 'Good: that\'s a top move' : found ? 'You found it, then chose another' : 'The best move wasn\'t on your list',
        `Stockfish's best: ${esc(san(it.fen, it.best))} (${fmt(it.bestV)}). ${ok ? '' : found ? 'Next time, compare your candidates more carefully before choosing.' : 'Look wider: checks, captures and threats first, then quiet moves.'}`)
        + `<ul class="cand-list">${it.cands.map((m) => `<li${m === it.chosen ? ' class="chosen"' : ''}><strong>${esc(m.san)}</strong> ${fmt(it.scores[ucis(m)])}</li>`).join('')}</ul>` + nextBtn();
    }
    panel(body);
  }

  async function candDone() {
    const it = s.item;
    it.stage = 'checking';
    candPanel();
    const my = token;
    const best = await analyse(it.fen, { depth: 12, movetime: 1200 });
    const scored = await scoreMoves(it.fen, it.cands, 11);
    if (my !== token || !s) return;
    it.best = best.best;
    it.bestV = sc(best);
    it.scores = Object.fromEntries(scored.map((x) => [ucis(x.m), Math.min(x.v, it.bestV)]));
    if (it.cands.length === 1) return candChoose(0);
    it.stage = 'choose';
    candPanel();
  }

  function candChoose(i) {
    const it = s.item;
    it.chosen = it.cands[i];
    it.stage = 'done';
    const tol = [0, 80, 50, 30][level('wcand')];
    const ok = it.scores[ucis(it.chosen)] >= it.bestV - tol;
    s.tried++;
    if (ok) s.right++;
    score('wcand', ok);
    candDraw();
    candPanel();
  }

  // ------------------------------------------------------------ clicks

  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-tk]');
    if (!el || !s || el.disabled) return;
    const act = el.dataset.tk;
    if (act === 'next') return next();
    if (act === 'reveal' && s.kind === 'threat' && !s.answered && !s.checking) return finishThreat({ ok: false, shown: true });
    if (act === 'win-badges' && s.kind === 'winning' && s.answered) {
      s.badges = !s.badges;
      boards[0].setBadges(s.badges ? badgesFor(s.item.p.fen) : {});
      return winningPanel(s.item.choice);
    }
    if (act === 'win-pick' && s.kind === 'winning' && !s.answered) {
      const c = el.dataset.c;
      s.answered = true;
      s.tried++;
      const ok = c === s.item.correct;
      if (ok) s.right++;
      score('winning', ok);
      s.item.choice = c;
      return winningPanel(c);
    }
    if (act === 'judge' && s.kind === 'judge' && !s.answered) {
      s.answered = true;
      const v = el.dataset.v;
      const ok = (v === 'good') === s.item.good;
      s.tried++;
      if (ok) { s.right++; s.roundRight++; }
      if (s.tried % 10 === 0) {
        const r = rec('judge');
        const ms = Date.now() - s.start;
        const b = r.bestRound;
        if (!b || s.roundRight > b.right || (s.roundRight === b.right && ms < b.ms)) r.bestRound = { right: s.roundRight, ms };
      }
      score('judge', ok);
      if (!ok || !s.item.good) boards[0].setArrows([{ ...uci(s.item.move), kind: s.item.good ? 'learn' : 'answer' }, ...(s.item.good ? [] : [{ ...uci(s.item.p.best), kind: 'main' }])]);
      if (s.tried % 10 === 0) clearInterval(s.tick);
      s.lastChoice = v;
      return judgePanel(v);
    }
    if (act === 'judge-why' && s.kind === 'judge' && s.answered && !(s.why && s.why.busy)) return judgeWhy();
    if (act === 'judge-reset' && s.kind === 'judge' && s.answered) {
      if (s.why) s.why.tag = {};
      boards[0].setGame(new Chess(s.item.p.fen));
      boards[0].setArrows([{ ...uci(s.item.move), kind: s.item.good ? 'learn' : 'answer' }, ...(s.item.good ? [] : [{ ...uci(s.item.p.best), kind: 'main' }])]);
      return;
    }
    if (act === 'blind-hide' && s.kind === 'blind' && s.item.phase === 'look') return hideBlind();
    if (act === 'blind-ans' && s.kind === 'blind' && s.item.phase === 'ask') return blindAnswer(el.dataset.v);
    if (act === 'choice' && ['wopen', 'wtrade', 'wattack'].includes(s.kind)) return answerChoice(Number(el.dataset.i));
    if (act === 'cand-done' && s.kind === 'wcand' && s.item.stage === 'pick') return candDone();
    if (act === 'cand-pick' && s.kind === 'wcand' && s.item.stage === 'choose') return candChoose(Number(el.dataset.i));
    if (act === 'scan-check' && s.kind === 'scan' && !s.item.checked) return checkScan();
    if (act === 'theirplan' && s.kind === 'theirplan' && !s.answered) {
      const i = Number(el.dataset.i);
      const ok = s.item.opts[i].real;
      s.answered = true;
      s.tried++;
      if (ok) s.right++;
      score('theirplan', ok);
      const o = s.item.opts[i];
      if (!ok) boards[0].setArrows([{ from: o.m.from, to: o.m.to, kind: 'answer' }]);
      playOn(4, () => theirPlanPanel(i));
      return theirPlanPanel(i);
    }
    if (act === 'daily-hint' && s.kind === 'daily' && !s.item.done && !s.item.busy) {
      s.item.hint = true;
      boards[0].mark(s.item.moves[s.item.idx].slice(0, 2), 'hint');
      return dailyPanel();
    }
    if (act === 'daily-show' && s.kind === 'daily' && !s.item.done) return showDaily();
    if (act === 'daily-share' && s.kind === 'daily') return shareDaily();
    if (act === 'defend-show' && s.kind === 'defend' && !s.answered && !s.checking) return finishDefend({ ok: false, shown: true, v: s.item.s });
    if (act === 'count' && s.kind === 'count' && !s.answered && !s.item.playing) {
      const v = el.dataset.v;
      const ok = v === verdict(s.item.net);
      const watched = COUNT[level('count')].watch && s.item.watched; // before the level can change
      s.answered = true;
      s.tried++;
      if (ok) s.right++;
      score('count', ok);
      if (!watched) { boards[0].setGame(new Chess(s.item.fen)); playTrades(() => countPanel(v)); }
      return countPanel(v);
    }
    if (act === 'plan' && s.kind === 'plan' && !s.answered) {
      const i = Number(el.dataset.i);
      s.answered = true;
      s.tried++;
      if (i === 0) s.right++;
      score('plan', i === 0);
      const it = s.item;
      boards[0].setArrows([{ ...uci(it.opts[0][0]), kind: 'main' }, ...(i ? [{ ...uci(it.opts[i][0]), kind: 'answer' }] : [])]);
      return planPanel(i);
    }
    return undefined;
  });

  return { render, cleanup, handles: (kind) => Boolean(THINK[kind]) };
}
