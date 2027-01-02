import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineFromPgn, numbered } from '../js/gameline.js';

test('Game line: the moves played from a puzzle position, numbered', () => {
  const pgn = '[Event "x"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qf3 Nd4 4. Qxf7# 1-0';
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
  assert.deepEqual(lineFromPgn(pgn, fen), ['Nd4', 'Qxf7#']);
  assert.equal(numbered(fen, ['Nd4', 'Qxf7#']), '3... Nd4 4. Qxf7#');
  assert.equal(numbered(fen, ['Nd4', 'Qxf7#'], 1), '4. Qxf7#');
  assert.equal(lineFromPgn(pgn, '8/8/8/8/8/8/k7/K7 w - - 0 1'), null);
});
