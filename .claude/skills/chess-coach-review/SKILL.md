---
name: chess-coach-review
description: Check any change to a drill, puzzle, explanation or plan in Book Moves the way a strong chess coach would, before it is shown to Jason. Use when adding or changing a drill, how positions or answer choices are picked, the reasons given for moves (js/strength.js, js/look.js, js/why.js), the Coach plan, or repertoire training. Trigger with "chess coach review", "check the chess" or "is this good chess".
---

# Chess coach review

Book Moves teaches club players. Each position, answer choice and sentence must be something
a strong coach would sign off. Layout checks come after this, not instead of it.

## 1. The answer is right, and it's the only one

- Check the accepted answer with Stockfish (`js/engine.js` `analyse(fen, { multipv: 2 })`).
- Puzzles and "find the move" drills: the best move should beat the second best by a clear
  margin (about 1 pawn, or mate against no mate). Otherwise accept both or drop the position.
- Scores shown to the player are for the side to move, in words ("+1.2 for Black"), never a bare sign.

## 2. Wrong choices are tempting, not silly

- A wrong choice must be a move a club player might really play: worse, but not a move that
  simply gives a piece away. Keep it within a few pawns of the best
  (see `MAXGAP` in `js/think.js`).
- Choices should differ in idea (attack, trade, improve, defend), not be three versions of one move.

## 3. Every sentence is true on the board

- Threats: a piece is only "threatened" if taking it wins material once all recaptures are counted
  (a guarded pawn isn't a threat), and only if this move created the threat.
- Don't judge threats while a king is in check: recaptures look illegal there.
- "Safe", "wins", "traps" and "hanging" must survive the opponent's best reply.
- Prefer the reason a coach would give first: a passed pawn, a king in danger or loose pieces
  come before "improves the rook".
- Don't repeat the same reason for several moves; say it once.

## 4. It teaches a way of thinking

- Order: checks, captures and threats for both sides; then the worst piece and the pawn
  structure; then candidate moves; then check the chosen move for the opponent's reply.
- Ask before telling: the player commits (a tap, a move, a choice), then the app explains.
- One idea per step, in plain words, Australian spelling, no Oxford comma.

## 5. It feels like chess

- Moves are made on the board like a game (tap or drag), illegal moves don't happen, and a king
  in check is shown.
- Nothing gives the answer away (legal-move dots, highlighted pieces, the count of answers).

## 6. Then the usual checks

- `node --test tests/*.test.js`, then the chess audit: `node tests/audit/chess-audit.cjs`
  (needs the local server on port 8765; see the script's header).
- A phone-sized screen, light and dark, with the buttons on screen without scrolling the page.
- Show Jason a before-and-after and wait for a yes (CLAUDE.md).

## Why these rules (research, ideas only)

- Strong players see positions as familiar patterns (de Groot; Chase and Simon; Gobet's templates),
  so group puzzles by pattern and repeat them until they're automatic.
- Serious study on your own predicts rating better than just playing (Charness and others, 2005;
  re-checked by Burgoyne and others, 2019), so drills should make the player think before they're told.
- Most club blunders come from skipping a step (not checking the opponent's reply), not from not
  knowing tactics (Kotov's candidate moves; Krogius on "retained images"). So build the routine in:
  checks, captures and threats, then candidates, then a blunder check.
