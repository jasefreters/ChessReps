// Why a move makes sense: a short reason for any move in a repertoire.
// Written notes for the big ideas in the site's library openings come first; otherwise the
// reason is worked out from the position. Those reasons only say what is plainly true on the
// board (develops, takes, attacks, pins, opens a line), so they never invent a plan.

import { Chess } from './chesslib.js';
import { posKey } from './repertoire.js';

const V = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const CENTRE = ['d4', 'e4', 'd5', 'e5'];
const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// ------------------------------------------------------------ written notes
// Each note: the moves from the start, the last one being the move explained. Our own words.

const NOTES = [
  // Caro-Kann as White: the Exchange and Panov Attack
  ['e4', 'Takes a share of the centre and opens lines for the queen and the light-squared bishop.'],
  ['e4 c6 d4', 'Builds the ideal centre: pawns side by side on d4 and e4.'],
  ['e4 c6 d4 d5 exd5', 'Takes on d5 to open the position. After ...cxd5, c4 starts the Panov Attack.'],
  ['e4 c6 d4 d5 exd5 cxd5 c4', 'The Panov Attack: hits d5 a second time. White often ends up with an isolated pawn on d4, and gets quick development and open lines in return.'],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3', 'Develops and adds a third attacker on d5, so Black must keep defending it.'],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nc6 Nc3', 'Develops and adds a third attacker on d5, so Black must keep defending it.'],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 Nc6 Bg5', "Goes after the knight on f6, the piece holding d5. If Black isn't careful, d5 falls or Black's pawns get broken up."],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nc6 Nc3 Nf6 Bg5', "Goes after the knight on f6, the piece holding d5. If Black isn't careful, d5 falls or Black's pawns get broken up."],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 Nc6 Bg5 dxc4 d5', "Pushes past instead of taking back: the pawn on d5 hits the knight on c6 and cramps Black. White wins the c4 pawn back later."],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nc6 Nc3 Nf6 Bg5 dxc4 d5', "Pushes past instead of taking back: the pawn on d5 hits the knight on c6 and cramps Black. White wins the c4 pawn back later."],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3', 'Develops and guards d4. After ...Bb4 the game looks like a Nimzo-Indian, with White\'s pieces more active.'],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 g6 cxd5', "Takes on d5 straight away. Black has to spend time winning the pawn back while White develops."],
  ['e4 c6 d4 Na6 Nc3', "Develops and keeps the big centre. Black's knight on a6 is a long way from the action."],

  // Caro-Kann as Black
  ['e4 c6', 'Prepares ...d5 to challenge e4 with a pawn that is backed up. Unlike the French, the light-squared bishop can still get out.'],
  ['e4 c6 d4 d5', 'Strikes at the centre: e4 is attacked, so White must defend it, trade it or push past with e5.'],
  ['e4 c6 d4 d5 Nc3 dxe4', 'Gives up the centre pawn for quick, easy development. Next the bishop comes out to f5.'],
  ['e4 c6 d4 d5 Nd2 dxe4', 'Gives up the centre pawn for quick, easy development. Next the bishop comes out to f5.'],
  ['e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5', 'The Classical: gets the light-squared bishop outside the pawns before ...e6, and hits the knight on e4.'],
  ['e4 c6 d4 d5 Nd2 dxe4 Nxe4 Bf5', 'The Classical: gets the light-squared bishop outside the pawns before ...e6, and hits the knight on e4.'],
  ['e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6', 'Keeps the bishop on its best diagonal, aiming at White\'s kingside.'],
  ['e4 c6 d4 d5 Nd2 dxe4 Nxe4 Bf5 Ng3 Bg6', 'Keeps the bishop on its best diagonal, aiming at White\'s kingside.'],
  ['e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6', 'Gives the bishop a safe square on h7, so h5 can\'t trap it.'],
  ['e4 c6 d4 d5 Nd2 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6', 'Gives the bishop a safe square on h7, so h5 can\'t trap it.'],
  ['e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7', 'Stops Ne5, which would hit the bishop, and gets ready for ...Ngf6.'],
  ['e4 c6 d4 d5 Nd2 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7', 'Stops Ne5, which would hit the bishop, and gets ready for ...Ngf6.'],
  ['e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3', "Trades off White's best attacking bishop. Fewer attackers means a safer king."],
  ['e4 c6 d4 d5 Nd2 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3', "Trades off White's best attacking bishop. Fewer attackers means a safer king."],
  ['e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3 e6', 'Frees the dark-squared bishop and keeps d5 covered. Black is solid and nearly developed.'],
  ['e4 c6 d4 d5 Nd2 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3 e6', 'Frees the dark-squared bishop and keeps d5 covered. Black is solid and nearly developed.'],
  ['e4 c6 d4 d5 e5 Bf5', 'Against the Advance: the bishop comes out before ...e6 shuts it in.'],
  ['e4 c6 d4 d5 e5 Bf5 Nf3 e6', 'Completes the pawn chain. The plan is ...c5, hitting the base of White\'s chain on d4.'],
  ['e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5', "Hits the base of White's pawn chain on d4, the usual way to fight back against the Advance."],
  ['e4 c6 d4 d5 e5 Bf5 Nc3 e6 g4 Bg6', 'The bishop stays on its diagonal. White has gone for an attack, so Black hits back with ...c5.'],
  ['e4 c6 d4 d5 e5 Bf5 Nc3 e6 g4 Bg6 Nge2 c5', 'Counterattacks in the centre, the best answer to an attack on the wing.'],
  ['e4 c6 d4 d5 exd5 cxd5', 'Takes back with the c-pawn: Black keeps a pawn in the centre and gets the open c-file.'],
  ['e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6', 'Develops and puts pressure on d4.'],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nf6', 'Develops and defends d5, the pawn White is attacking.'],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 Nc6', 'Develops and hits d4 back, so White has to look after it too.'],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 Nc6 Bg5 e6', 'Defends d5 a second time and frees the dark-squared bishop. Black is solid.'],
  ['e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 Nc6 Nf3 e6', 'Defends d5 a second time and frees the dark-squared bishop. Black is solid.'],
  ['e4 c6 Nc3 d5 Nf3 Bg4', 'Pins the knight to the queen and gets the light-squared bishop out before ...e6.'],
  ['e4 c6 Nc3 d5 Nf3 Bg4 h3 Bxf3', 'Gives up the bishop for the knight. White gets the two bishops; Black gets a solid game with ...e6 next.'],

  // King's Gambit
  ['e4 e5 f4', "Offers a pawn to pull Black's e-pawn away from the centre and open the f-file for an attack."],
  ['e4 e5 f4 exf4 Nf3', 'Develops and stops ...Qh4+.'],
  ['e4 e5 f4 exf4 Nf3 g5 h4', 'Attacks the g5 pawn before Black can support it with ...h6 or ...Bg7.'],
  ['e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5', 'The Kieseritzky: the knight jumps to a strong central square, eyeing g4 and f7.'],
  ['e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5 Nf6 Bc4', 'Develops and aims straight at f7, the weakest point in Black\'s camp.'],
  ['e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5 Nf6 Bc4 d5 exd5 Bd6 d4', 'Builds the centre and opens the dark-squared bishop, ready to win back the pawn on f4.'],
  ['e4 e5 f4 exf4 Nf3 d6 d4', 'Takes the centre. With pawns on d4 and e4, White plans to win back f4 later.'],
  ['e4 e5 f4 exf4 Nf3 d5 exd5', 'Takes the pawn Black offered and opens the position for White\'s pieces.'],
  ['e4 e5 f4 exf4 Nf3 d5 exd5 Nf6 Bb5+', 'A check that gains time before Black can take back on d5.'],
  ['e4 e5 f4 d5 exd5', 'Against the Falkbeer: takes the pawn Black offered.'],
  ['e4 e5 f4 d5 exd5 e4 d3', 'Hits the pawn on e4 at once, before Black can support it.'],
  ['e4 e5 f4 Bc5 Nf3', 'Develops and gets ready to castle. The bishop on c5 stops White castling for now.'],
  ['e4 e5 f4 Bc5 Nf3 d6 c3', 'Prepares d4 to push the bishop on c5 back and build a big centre.'],
  ['e4 e5 f4 Qh4+ g3', "Blocks the check. Black's queen is out early and will be chased."],
  ['e4 e5 f4 exf4 Nf3 Be7 Bc4', 'Develops and aims at f7. If ...Bh4+, the king can step aside.'],

  // Italian Game and friends
  ['e4 e5 Nf3', 'Develops with an attack on the e5 pawn.'],
  ['e4 e5 Nf3 Nc6 Bc4', "Develops and aims at f7, the weakest square in Black's position."],
  ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3', 'Prepares d4 to build a big centre.'],
  ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3', 'Protects e4 calmly. White builds slowly and keeps a small, lasting edge.'],
  ['e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1', 'Puts the rook behind the e-pawn: it protects e4 and backs up a later d4.'],
  ['e4 e5 Nf3 Nc6 Bc4 Nf6 d3', 'Protects e4 calmly. White builds slowly and keeps a small, lasting edge.'],
  ['e4 e5 Nf3 Nf6 Nxe5', 'Takes the pawn. Black usually plays ...d6 to chase the knight before taking back on e4.'],
  ['e4 e5 Nf3 Nf6 Nxe5 d6 Nf3', 'The knight is attacked, so it goes back. Now ...Nxe4 regains the pawn.'],
  ['e4 e5 Nf3 d6 d4', 'Claims the centre. Black\'s ...d6 is passive, so White takes space.'],
  ['e4 e5 Nf3 d6 d4 exd4 Nxd4', 'Takes back with a knight in the centre.'],
  ['e4 c5 Nf3 d6 d4', "The Open Sicilian: trades White's d-pawn for Black's c-pawn to open lines for a lead in development."],
  ['e4 c5 Nf3 d6 d4 cxd4 Nxd4', 'Takes back with a knight in the centre.'],
  ['e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3', 'Develops and protects e4.'],
];

let noteMap = null;
function notes() {
  if (noteMap) return noteMap;
  noteMap = new Map();
  for (const [line, text] of NOTES) {
    const c = new Chess();
    const sans = line.split(' ');
    try {
      for (const m of sans.slice(0, -1)) c.move(m);
      const key = posKey(c.fen());
      const mv = c.move(sans[sans.length - 1]);
      noteMap.set(`${key}|${mv.san}`, text);
    } catch { /* a typo in a note: skipped, and the data test catches it */ }
  }
  return noteMap;
}

/** The written note for this move, or ''. key is the repertoire position key before the move. */
export function writtenNote(key, san) {
  return notes().get(`${key}|${san}`) || '';
}

/** For the tests: every written note's line must be legal. */
export function noteLines() {
  return NOTES.map(([line]) => line);
}

// ------------------------------------------------------------ reasons from the position

const other = (c) => (c === 'w' ? 'b' : 'w');
const ALL = [];
for (const f of 'abcdefgh') for (let r = 1; r <= 8; r++) ALL.push(f + r);

/** Squares the piece on sq attacks. */
function attacksFrom(c, sq) {
  const p = c.get(sq);
  if (!p) return [];
  return ALL.filter((t) => t !== sq && c.attackers(t, p.color).includes(sq));
}

function pieceAt(c, sq, mine) {
  const p = c.get(sq);
  return `${mine === null ? 'the' : mine ? 'your' : 'their'} ${p.type === 'p' ? `${sq} pawn` : `${NAME[p.type]} on ${sq}`}`;
}

/** Slider pins: the moved piece attacks an enemy piece with a more valuable one (or the king) behind it. */
function pinsBy(c, sq) {
  const p = c.get(sq);
  if (!p || !'brq'.includes(p.type)) return null;
  const dirs = [];
  if (p.type !== 'r') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
  if (p.type !== 'b') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
  const f0 = sq.charCodeAt(0) - 97;
  const r0 = Number(sq[1]) - 1;
  for (const [df, dr] of dirs) {
    let first = null;
    for (let f = f0 + df, r = r0 + dr; f >= 0 && f < 8 && r >= 0 && r < 8; f += df, r += dr) {
      const s = String.fromCharCode(97 + f) + (r + 1);
      const x = c.get(s);
      if (!x) continue;
      if (x.color === p.color) break;
      if (!first) { first = { s, x }; continue; }
      if (V[x.type] > V[first.x.type] && first.x.type !== 'k') return { pinned: first.s, piece: first.x.type, to: x.type, toSq: s };
      break;
    }
  }
  return null;
}

/** A bishop, rook or queen of the mover that now reaches at least two more squares. */
function opensLine(before, after, color, movedTo) {
  for (const sq of ALL) {
    const p = after.get(sq);
    if (!p || p.color !== color || !'bqr'.includes(p.type) || sq === movedTo) continue;
    const gain = attacksFrom(after, sq).length - attacksFrom(before, sq).length;
    if (gain >= 2) return `${p.type === 'b' ? 'the diagonal' : 'a line'} for the ${NAME[p.type]} on ${sq}`;
  }
  return '';
}

function castlePathClear(c, color) {
  const r = color === 'w' ? '1' : '8';
  const k = c.get(`e${r}`);
  const rook = c.get(`h${r}`);
  return Boolean(k && k.type === 'k' && k.color === color && rook && rook.type === 'r' && rook.color === color && !c.get(`f${r}`) && !c.get(`g${r}`));
}

/**
 * Reasons for a move, worked out from the position.
 * fen: the position before the move; san: the move; prevSan: the move before it (to spot a recapture);
 * mine: true when it's the trainee's own move (for "your" and "their").
 */
export function explainMove(fen, san, { prev = null, mine = true } = {}) {
  let before;
  let mv;
  let after;
  try {
    before = new Chess(fen);
    after = new Chess(fen);
    mv = after.move(san);
  } catch { return ''; }
  const me = mv.color;
  const them = other(me);
  const kind = NAME[mv.piece];
  const parts = [];
  let second = '';

  if (mv.flags.includes('k') || mv.flags.includes('q')) {
    return `Castles${mv.flags.includes('q') ? ' long' : ''}: the king gets to safety and a rook joins the game.`;
  }

  const homeRank = me === 'w' ? '1' : '8';
  if (mv.captured) {
    const recapture = prev && prev.captured && prev.to === mv.to;
    const safe = !after.attackers(mv.to, them).length;
    parts.push(recapture ? `takes back on ${mv.to}` : `takes the ${NAME[mv.captured]} on ${mv.to}${safe && V[mv.captured] >= 1 ? ', winning it for free' : ''}`);
  } else if (mv.piece === 'p') {
    const file = mv.to[0];
    if (CENTRE.includes(mv.to)) parts.push('takes space in the centre');
    else if ('cf'.includes(file) && ['4', '5'].includes(mv.to[1])) parts.push('challenges the centre from the side');
    else if ('gh'.includes(file)) parts.push('gains space on the kingside');
    else if ('ab'.includes(file)) parts.push('gains space on the queenside');
    else parts.push(`supports the centre`);
  } else if ('nb'.includes(mv.piece) && mv.from[1] === homeRank) {
    parts.push(`brings the ${kind} out`);
  } else if (mv.piece === 'k') {
    parts.push('moves the king to safety');
  } else {
    parts.push(`moves the ${kind} to ${mv.to}`);
  }

  if (mv.san.includes('#')) return 'Checkmate.';
  if (mv.san.includes('+')) parts.push('gives check');

  const pin = pinsBy(after, mv.to);
  const hits = attacksFrom(after, mv.to).filter((s) => {
    const x = after.get(s);
    if (!x || x.color !== them || x.type === 'k') return false;
    if (pin && s === pin.pinned) return false;
    return x.type !== 'p' || !after.attackers(s, them).length; // pawns only when undefended
  });
  if (pin) parts.push(`pins the ${NAME[pin.piece]} on ${pin.pinned} to the ${NAME[pin.to]}`);
  else if (hits.length) {
    const target = hits.sort((a, b) => V[after.get(b).type] - V[after.get(a).type])[0];
    const x = after.get(target);
    parts.push(`attacks the ${NAME[x.type]} on ${target}`);
    // Attacks the defender of something already under fire.
    for (const def of attacksFrom(after, target)) {
      const y = after.get(def);
      if (!y || y.color !== them || y.type === 'k') continue;
      const ours = after.attackers(def, me).filter((s) => s !== mv.to);
      if (!ours.length) continue;
      second = `That ${NAME[x.type]} guards ${def}, which ${and(ours.slice(0, 2).map((s) => pieceAt(after, s, mine)))} already ${ours.length > 1 ? 'attack' : 'attacks'}, so ${them === 'w' ? "White's" : "Black's"} position there gets harder to hold.`;
      break;
    }
  }

  // Protects one of the mover's pieces that was attacked and not defended.
  if (parts.length < 3) {
    for (const s of attacksFrom(after, mv.to)) {
      const x = after.get(s);
      if (!x || x.color !== me || x.type === 'k' || s === mv.to) continue;
      if (before.attackers(s, them).length && !before.attackers(s, me).length) { parts.push(`protects the ${NAME[x.type]} on ${s}`); break; }
    }
  }
  if (parts.length < 3 && mv.piece === 'p') {
    const line = opensLine(before, after, me, mv.to);
    if (line) parts.push(`opens ${line}`);
  }
  if (parts.length < 3 && !castlePathClear(before, me) && castlePathClear(after, me) && after.fen().split(' ')[2].includes(me === 'w' ? 'K' : 'k')) parts.push('clears the way to castle');
  if (parts.length < 2 && mv.piece !== 'p') {
    const centre = attacksFrom(after, mv.to).filter((s) => CENTRE.includes(s));
    if (centre.length) parts.push(`aims at the centre (${and(centre)})`);
  }

  const first = cap(parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]);
  return `${first}.${second ? ` ${second}` : ''}`;
}

/** The reason to show: your own note, a written note, then the worked-out reason. */
export function whyText(rep, key, san, opts = {}) {
  const own = rep && rep.notes && rep.notes[`${key}|${san}`];
  const note = writtenNote(key, san);
  return { own: own || '', note, auto: explainMove(opts.fen, san, opts) };
}
