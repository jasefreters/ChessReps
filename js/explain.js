// A one or two sentence explanation of a puzzle's key move, shown after a miss.
// Plain checks only (mate, fork, pin, an undefended piece, material won), so it never claims too much.

import { Chess } from './chesslib.js';
import { findForks, findPins } from './drills.js';

const V = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const uci = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

function material(c, color) {
  let n = 0;
  for (const row of c.board()) for (const x of row) if (x && x.color === color) n += V[x.type];
  return n;
}

function worth(n) {
  if (n >= 9) return "a queen's worth of material";
  if (n >= 5) return "a rook's worth of material";
  if (n >= 3) return 'a piece';
  return n === 1 ? 'a pawn' : `${n} pawns`;
}

/** p: { fen, lead (opponent's first move, uci, or null), line: [uci...] } */
export function explainPuzzle(p) {
  try {
    const c = new Chess(p.fen);
    if (p.lead) c.move(uci(p.lead));
    const start = c.fen();
    const me = c.turn();
    const them = me === 'w' ? 'b' : 'w';
    const before = material(c, me) - material(c, them);
    const defendedBefore = (sq) => new Chess(start).attackers(sq, them).length > 0;
    const first = c.move(uci(p.line[0]));
    const key = first.san;
    if (c.isCheckmate()) return `${key} is checkmate.`;

    const end = new Chess(start);
    let last = null;
    for (const u of p.line) last = end.move(uci(u));

    const parts = [];
    const fork = findForks(start).get(first.to);
    const pins = findPins(c.fen()).filter((x) => x.by === first.to);
    if (fork && fork.from === first.from) {
      parts.push(`${key} attacks ${fork.targets.length === 2 ? 'two' : 'three'} pieces at once: ${and(fork.targets.map((sq) => `the ${NAME[c.get(sq).type]} on ${sq}`))}.`);
    } else if (pins.length) {
      const pin = pins[0];
      parts.push(`${key} pins the ${NAME[c.get(pin.pinned).type]} on ${pin.pinned} to the ${NAME[c.get(pin.to).type]} behind it.`);
    } else if (first.captured && !defendedBefore(first.to)) {
      parts.push(`${key} takes the undefended ${NAME[first.captured]} on ${first.to}.`);
    } else if (first.captured) {
      parts.push(`${key} starts by taking the ${NAME[first.captured]} on ${first.to}.`);
    } else if (first.san.includes('+')) {
      parts.push(`${key} starts with a check, so your opponent has no time for anything else.`);
    }

    if (end.isCheckmate()) {
      parts.push(parts.length ? 'It leads to checkmate.' : `${key} starts a forced checkmate.`);
    } else if (last && !end.attackers(last.to, them).length) {
      // Only claim material when the last piece to move can't simply be taken back.
      const gain = material(end, me) - material(end, them) - before;
      if (gain >= 1) parts.push(`${parts.length ? 'By the end' : `After ${key}, by the end`} you win ${worth(gain)}.`);
    }
    return parts.length ? parts.join(' ') : `The key move is ${key}.`;
  } catch {
    return '';
  }
}
