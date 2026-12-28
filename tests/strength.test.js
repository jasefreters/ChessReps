import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.performance ||= { now: () => Date.now() };
const { PS } = await import('../js/strength.js');
const L = await import('../js/look.js');

test('Piece strength: d4 is not called threatened when taking it loses the queen to Bxh7+', () => {
  const p = PS.fromFen('r1bq1rk1/pp2bppp/2n1pn2/8/3P4/2NB1N2/PP3PPP/R1BQR1K1 w - - 6 11');
  assert.ok(!(PS.sqi('d4') in PS.threats(p, -1)));
  const d4 = PS.strength(p).find((x) => PS.sqn(x.q) === 'd4');
  assert.ok(!d4.T.some((t) => t.k === 'hang'));
});

test('Piece strength: a loose piece is reported, and the reasons light real squares', () => {
  // Black's queen on g5 is loose: the c1 bishop can take it.
  const fen = 'rnb1kbnr/pppp1ppp/8/4p1q1/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 1 3';
  const p = PS.fromFen(fen);
  assert.ok(PS.sqi('g5') in PS.threats(p, 1), 'White can win the queen on g5');
  const r = L.reasonsFor(fen, 'c1g5', { cp: 900, pv: ['c1g5'] });
  assert.ok(r.good.some((x) => /queen on g5/.test(x.txt)), JSON.stringify(r));
  assert.ok(r.good[0].sq.every((q) => q >= 0 && q < 128));
});

test('Piece strength: Stockfish scores and moves convert correctly', () => {
  assert.equal(L.psScore({ mate: 1 }), PS.MATE - 1);
  assert.equal(L.psScore({ mate: -2 }), -(PS.MATE - 4));
  assert.equal(L.psScore({ cp: -35 }), -35);
  assert.equal(L.sanOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'g1f3'), 'Nf3');
  assert.equal(L.pawns({ cp: 120 }), '+1.2');
  assert.equal(L.pawns({ mate: -3 }), 'mated in 3');
});

test('Piece strength: a mistake says what it costs, the best reply and why the better move is better', () => {
  const fen = 'rnb1kbnr/pppp1ppp/8/4p1q1/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 1 3';
  const lines = [{ cp: 900, pv: ['c1g5', 'f8b4'] }, { cp: -20, pv: ['a2a3', 'g5g2'] }];
  const html = L.afterMoveHtml(fen, 'a2a3', lines);
  assert.match(html, /costs about 9\.2 pawns/);
  assert.match(html, /Their best reply: <strong>Qxg2<\/strong>/);
  assert.match(html, /Why Stockfish prefers <strong>Bxg5<\/strong>/);
  assert.match(html, /#look-/);
});

test('Piece strength: badges skip kings and ordinary pawns; the opening reasons need no engine', () => {
  const b = L.badgesFor('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  assert.ok(!b.e1 && !b.e8 && b.d1 && b.g1);
  const why = L.plainReasons('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', 'g8f6');
  assert.ok(why.length >= 1 && typeof why[0] === 'string');
  assert.equal(L.fenFromHash(L.lookHref('8/8/8/8/8/8/k7/K7 w - - 0 1').slice(6)), '8/8/8/8/8/8/k7/K7 w - - 0 1');
});
