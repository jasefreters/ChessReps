import { test } from 'node:test';
import assert from 'node:assert/strict';
import { themeOf, ownPuzzles, unsolvedOwn } from '../js/ownpuzzles.js';

const P = (id, extra) => ({ id, fen: '8/8/8/8/8/8/k7/K7 w - - 0 1', line: ['a1b1'], setId: 'book', set: 'My book', ...extra });

test('Own puzzles: matched by saved weakness, else by words; game mistakes and untagged ones left out', () => {
  assert.equal(themeOf(P('a', { weakness: 'fork' })), 'fork');
  assert.equal(themeOf(P('b', { pattern: 'Absolute pin on the e-file' })), 'line');
  assert.equal(themeOf(P('c', { pattern: 'Knight fork' })), 'fork');
  assert.equal(themeOf(P('d', { pattern: 'Nice move' })), null);
  const data = { myPuzzles: [P('m1', { weakness: 'fork', setId: 'mistakes-me' }), P('u1', { weakness: 'fork' })], puzzleProgress: {} };
  assert.deepEqual(ownPuzzles(data, 'fork').map((p) => p.id), ['u1']);
});

test('Own puzzles: unsolved first, then within the level, then easiest; counts only unsolved', () => {
  const data = {
    myPuzzles: [P('solved', { weakness: 'line', elo: '900' }), P('hard', { weakness: 'line', elo: '1500' }), P('easy', { weakness: 'line', elo: '600' }), P('lvl', { weakness: 'line', elo: '950' }), P('none', { pattern: 'skewer' })],
    puzzleProgress: { solved: { result: 'clean' } },
  };
  assert.deepEqual(ownPuzzles(data, 'line', { lo: 800, hi: 1099 }).map((p) => p.id), ['lvl', 'easy', 'hard', 'none', 'solved']);
  assert.equal(unsolvedOwn(data, 'line'), 4);
  assert.equal(unsolvedOwn({ myPuzzles: [] }, 'line'), 0);
});
