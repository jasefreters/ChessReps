# Book Moves

A chess opening trainer built on spaced repetition. Build a repertoire for
White or Black, then drill it line by line: the site plays your opponent's
moves and you find your replies. Moves you know come back less often; moves
you miss come back sooner.

"Book Moves" is a working name. Rename it in `index.html` and `js/pgn.js`.

## Features

- **Repertoires for either side**: add moves by playing them on the board,
  or paste/load PGN (variations, comments and multiple games are handled).
- **Opening library**: search 3,865 named openings by name ("caro kann
  advance"), ECO code ("B12") or moves ("1. e4 c6 2. d4") to start a
  repertoire or add lines to one.
- **Tactical Weaknesses**: 484 Lichess puzzles in five levels (rated
  400-799, 800-1099, 1100-1399, 1400-1699, 1700-2000), themes mixed and hidden
  until solved, then the weakness is named: unprotected pieces, pieces on
  the same line, exposed king, trapped pieces, overworked defenders,
  removing the guard, double attacks. Hint, Solution and Retry on every
  puzzle. "Add a puzzle" (setup board) and "Paste puzzles" (one per line:
  name | FEN | solution | weakness) add your own puzzles, with Export and
  Import to move them between devices;
  those stay in your browser.
- **Lines, 3 at a time**: each repertoire is split into complete lines,
  ranked so the ones you're most likely to meet come first: by how often
  Lichess players near your rating really play each reply
  (`data/replies.json`, 2 million games, with each line's share of games
  shown), falling back to the amount of named theory. The Lines page can
  change the rating band, or turn this off. Training teaches
  three lines at a time until they're memorised, then offers the next three.
  The Lines page lists every line with its status and a Practise button.
- **Stockfish**: an analysis bar on puzzles (off while solving, on once a
  puzzle is finished, or switch it on any time) and an optional engine check
  when importing puzzle documents that leaves out solutions that aren't the
  best move. Stockfish 17.1 lite runs in the browser (`engine/`, GPL-3.0).
- **My Coach**: enter a chess.com username (public API, no sign-in) or upload a
  PGN. Shows ratings and their change since the last check, a rating trend,
  results by opening (worst highlighted, with Build repertoire from the
  Lichess library), habits (time losses, time trouble, when games are lost,
  results after a loss, best time of day, accuracy), Stockfish puzzles made
  from your own mistakes, and a 7-day plan with tick-boxes and a streak.
  Update from my recent games (top of the Coach) re-checks chess.com, has
  Stockfish look for mistakes in games not checked before (ids kept in
  `coach.scanned`), adds them as puzzles, updates the rating goal and says
  what changed in the plan; Find my mistakes also skips games already
  checked. It uses the last two months when they
  hold 40+ games, compares opponents by their rating before each game, and
  only recommends a time control that you score better at.
  My Coach also has a prompt to copy into Claude for a deeper written
  analysis of your games, and a "Set up my plan myself" form (level,
  weaknesses, openings, habits) for people without chess.com or who already
  know what to work on. Two fill-in templates sit by the upload buttons: a
  PGN game template (for typing in club or school games) and a stats
  spreadsheet (CSV) that turns your rating, opening results, weaknesses and
  habits into a plan. It reads your recent form only: the last 30 chess.com
  games or the last 30 days, whichever holds more. Every plan has a White and
  a Black opening: the one furthest below 50% (points over 3+ games), or, when
  none is losing, the one you play most ("keep it sharp"), plus an optional
  next-weakest opening with no day of its own. A theme task ("Solve 10 pin
  and skewer puzzles") becomes "Solve 5 of your own…" when 5 or more of
  your uploaded puzzles on that theme are unsolved (`js/ownpuzzles.js`:
  matched by the saved weakness, else words like pin, fork or mate in the
  description; game-mistake puzzles excluded), at `#puzzles-own-<theme>`. The plan's openings are set up
  as repertoires automatically, and its tasks tick themselves when finished on the site
  (a daily activity log in `js/activity.js`, kept for two weeks); tasks done
  elsewhere, like a chess.com game, are ticked by hand.
- **Puzzle helpers**: after a miss, a sentence on why the key move works
  (`js/explain.js`: mate, fork, pin, undefended piece, material won). Missed
  puzzles come back 1, 3 and 7 days later (`js/review.js`) and join the
  Coach plan for that day. Level and theme sets get a little harder after a
  first-try solve and easier after a miss. Every 10 puzzles there's a short
  summary, and on a computer Enter or → goes to the next puzzle, H gives a
  hint and R retries. Puzzles made from your own games join the review, 5 a
  day. "Thinking routine" (off by default) checks three things before each
  first move: tap your piece that's in danger (or "Nothing"), then say how
  many checks and how many captures you have. Each answer is marked and the
  moves are drawn on the board.
- **Woodpecker** (Tactics tab, `#puzzles-wp-<theme>`): the same 20 puzzles
  on one theme, a little below your level, cycle after cycle. Each cycle is
  timed (at most 5 minutes a puzzle counts) and the aim is all first try in
  half the time of the last. Saved as `woodpecker` in `book-moves:v1`.
- **Endgame basics** (Drills): 11 textbook wins against full-strength
  Stockfish, each checked as a win: mate with queen, rook or two rooks,
  king and pawn endings and the Lucena, with the plan for each.
- **Your progress** (`#progress`; My Coach shows a short summary of this week
  with a link): streak and a 12-week
  calendar, the puzzle rating you're working at over time, first-try rate
  by weakness (your first 20 against your latest 20), openings learned,
  endgames won and milestones (`js/progress.js`). A small daily summary is
  kept for a year for this (`history` in saved data); the detailed log
  still keeps two weeks.
- **Goal ring** (top bar): today's plan, filling as tasks are done and
  turning gold when they all are. Only shows once there's a Coach plan.
- **Your week** (Your progress): the last 7 days against the 7 before, best
  day, weakest spot and one goal for next week, with a Share my week button.
- **Weakness map** (Your progress): each weakness as a tile, red, amber or
  green by first-try rate; tap one to practise it.
- **Middlegame look** (`#look-<FEN>`, `js/look.js`): short steps in the
  pinned box: who's better (White, level or Black), what the other side
  threatens (tap the piece in danger), your worst piece (the strength badges
  appear after; on/off switch), your move (ranked against Stockfish), then
  Stockfish's top 3 one card at a time with reasons not repeated. Play it
  explores a line (straight to the top 3); tap a piece for what helps or
  hurts it.
  Open it from the Drills tab (paste a FEN), finished puzzles, the worst
  moments in Add your game and the answer box in the thinking games. After
  a move in What's the threat?, Find the defence, Guess the move or the daily
  challenge, the panel says why the move helps or hurts, what a mistake costs,
  the best reply and why Stockfish's move is better. In opening training the
  shown answer gives reasons for the repertoire move. Stockfish chooses and
  scores the moves; `js/strength.js` (original code, no libraries) only rates
  the pieces and words the reasons, so its numbers are a rule-of-thumb guide.
  My Coach adds "Middlegame look: study 3 positions" on Tuesday and Friday
  (and as an extra on other days) when at least 40% of the mistakes found in
  your games, 5 or more, come in moves 13 to 30. It opens your newest
  middlegame mistake; a position counts once Stockfish's top 3 have loaded.
- **Drill and thinking-game boards** show the pieces taken (strips above and
  below, +N for the side ahead; `captures: true` on `Board`) and the move
  that led to the position (`lm` in `data/think.json`, and puzzle positions,
  via `knownLast` in `js/board.js`). When you try a move in What's the
  threat?, Find the defence, Guess the move or the daily challenge, Stockfish
  scores every legal move (MultiPV) and the panel says where yours ranks.
- **Task done** (any page): when a task in today's plan is finished, confetti
  and a card show it, with Next (the next task), Keep going here and Return to
  Coach's session. Each task is cheered once; when all are done it says so.
- **Add your game** (My Coach): paste a game's PGN (or a FEN), or fetch your
  latest chess.com game. Stockfish checks it, your three worst moments become
  puzzles due in your review today, and the plan's "Play a game, then add it"
  task ticks off. Each game is kept in `coach.played` (last 30); the last 10
  count three times as much as the chess.com scan when picking thinking
  games, and for openings they count for half, the chess.com games for the
  other half (a game in both counts once, with the added games). The
  card says what changed. The username is kept on that device only
  (`book-moves:device:chesscom-user`, not in backups).
- **At a glance** (each repertoire's Lines page): the whole move tree, your
  moves coloured known, learning or not learned yet.
- **5-minute session** (`#quick`, from My Coach and Tactics): missed puzzles
  first, then opening moves due, then your weakest kind of puzzle, then
  What's the threat?, with a countdown bar. When time's up you finish the
  one you're on.
- **Thinking games** (Drills, `js/think.js`, data in `data/think.json`):
  What's the threat?, Who's winning? (one position, White or Black; the lead
  gets smaller as you improve, and levels 1–3 use positions where the
  material count points the right way; the last move is shown, about two in
  three positions aren't won just by a piece about to be taken, and the
  answer gives up to three reasons plus piece strength badges), Good move or bad move? (bad moves cost 3.5 pawns or more; Show why plays
  Stockfish's line), Blindfold boards, Guess the move (60
  strong Lichess games) and Plan finder. Each has levels: up after 3 right in
  a row, down after 2 wrong. Scores in `drills.<game>`. On phones the
  question and answers are pinned under the board (`.tk-dock`), with the
  instructions behind "How it works".
- **Tabs** (`js/tabs.js`) on Coach, Drills, Tactics, Repertoires and Your
  progress. Each page remembers its last tab (key `book-moves:tabs`, apart
  from your saved work); links such as `#coach-lastgame` open the right tab.
- **Keep going** (after a repertoire session): Fix your mistakes (the lines
  you've missed most, still-shaky ones first), Learn 3 more lines (new lines
  that split off earliest from the ones you know) and Mixed practice (5
  learned lines at random). Routes `#fix-<id>`, `#learn-<id>`, `#mix-<id>`.
- **How your game went on** (`js/gameline.js`): after a puzzle from your
  games, step through the next 20 moves actually played. New puzzles save
  them (`gameLine`, SAN); older ones are filled once from chess.com's public
  archives (last 12 months), matched by the game link, with the game's date.
  The Coach plan adds two of them each week, picked from the kinds of
  mistakes in your games (or the weaknesses chosen in a manual plan), plus
  Blunder check (first choice when you move too fast or leave pieces
  undefended), Find the defence (when your games show attacks you allowed, or on Friday
  in place of plain puzzles), Blindfold boards when there are lots of mistakes, What works for you
  (5 choices, Thursday), a game to play and add, and Guess the move as the rest-day extra. Each
  answer is logged as `think:<game>` so those tasks tick themselves.
- **Daily challenge** (`#daily`, Tactics and My Coach): one puzzle a day, the
  same for everyone (picked from the date), with a result to share such as
  "🟩 0:48 · first try". Results in `drills.daily.days`.
- **Mates league** (`#league`, from Your week): no accounts or server. Each
  player shares a code (`BM1.` and the week's numbers with a nickname) and
  pastes in their mates' codes for a table. Saved in `league`.
- **Blunder check, Knight routes, What's their plan?** (thinking games): tap
  play every capture and check on the board, one at a time (each piece goes
  back; against the clock, then both sides; found in green, missed in orange);
  a knight's shortest route around pawn-guarded squares; guess the opponent's
  plan in a master game, then watch it play on.
- **What works for you** (Drills, and Extra for you today): your strengths from
  your games, puzzles and thinking games, then four choices like the ones in a
  game, all judged by Stockfish: Play your best opening on (from your
  repertoire's last move), Trade or keep?, Attack or make safe? and Candidate
  moves (pick up to three, then choose one).
- **Monthly report card** (Your progress): the month's days trained, puzzles,
  first-try rate, puzzle rating and chess.com rating change, opening moves,
  drills, longest streak, best week, strongest and weakest areas, personal
  bests set and an aim for next month. ‹ › steps back through earlier months
  (from the yearly history); Share my month and Print.
- **Personal bests** (Your progress): longest streak, most puzzles in a
  day, highest puzzle rating and best rounds, with a note when one is beaten
  (`bests` in saved data: value and the day it was beaten).
- **Rating goal** (My Coach): a month's chess.com rating target with a
  progress bar; it updates with each scan, or type your rating in (`coach.goal`).
- **Pre-game warm-up** (`#warmup`, My Coach and Tactics): 3 minutes of easy
  puzzles and your main opening line, then off to chess.com.
- **Where you left your openings** (My Coach, after a scan): where your games
  left your Coach repertoires, with Practise, Add Stockfish's move or Add my
  move (`coach.bookLeaks`).
- **Install on this device** (Settings): add to the home screen. `sw.js`
  keeps copies of the site's files so it opens offline (network first, so
  updates arrive straight away); `manifest.webmanifest` and `icons/`.
- **Find the defence, Count the trades, Endgame races** (thinking games):
  only-move defences (`defend` in `data/think.json`), counting a capture
  sequence on one square, and mating with queen or rook within a move limit
  that tightens each level.
- **Backup reminder**: a week after you start practising, or after 50
  puzzles, the Repertoires, Tactics and Coach pages suggest saving a backup
  file, since everything lives in this browser only.
- **Send to my other device**: opens the phone's share menu (AirDrop,
  WhatsApp, email, Drive) with the backup attached, as a .txt file because
  phones won't share .json; computers without a share menu download it.
  Restore backup reads either, and offers **Combine with what's here**
  (`mergeData` in `js/store.js`: keeps everything on this device and adds the
  backup; the same repertoire, puzzle or day keeps the further-along record,
  never both added) or **Replace everything**.
- **Drills** (its own tab, between Tactical Weaknesses and My Coach), grouped
  as Openings, Tactics, Endgames and Thinking. Line spotter (tap every pinned piece against a
  shrinking clock), Fork finder (tap every square with a safe fork), Win it
  from here (convert a winning position against Stockfish, from your own
  games once My Coach has scanned them, otherwise from the end of Lichess
  puzzles) and Opening sparring (play your repertoire, then play on against
  Stockfish at one of six ratings: about 600, 900 and 1200, which think less
  and sometimes play a careless move, then 1500, 1800 and 2200 from
  Stockfish's own rating setting. It starts at the one nearest your rating;
  older saved Easy, Medium and Full strength choices map to 900, 1200 and 2200).
- **My Coach page**: About this plan at the top, then Today's plan (only the
  day's tasks), then Extra for you today (optional, picked from your stats:
  thinking games not in today's plan, your weakest puzzles, the warm-up or
  5-minute session, the daily challenge, Analyse my last game and Where you
  left your openings). Untailored drills are on the Drills tab.
- **Why this move?** (training): each move gets a reason. Your own note
  first, then a written note for the big ideas in the library openings, then a
  reason worked out from the position (`js/why.js`: develops, takes, attacks,
  pins, attacks the defender, opens a line, clears the way to castle). Tap any
  move in This line to see its reason; on phones, Why? in the bottom bar jumps
  to it. **Add my own note** saves to the repertoire as
  `notes: { "<position key>|<move>": text }`, so it goes with backups.
- **Practise by theme**: on the Tactics page, one set per weakness (pins and
  discoveries, forks and so on), with the theme shown up front. The levels
  keep themes hidden. My Coach's plan links to these at your level.
- **Training**: new moves are shown with an arrow first, then quizzed. Due
  moves are drilled inside real lines, with the opponent steering toward the
  branches you need to practise. Wrong moves can be retried, with a hint or
  the answer if you need it.
- **Scheduling**: a simplified SM-2. Right first time pushes a move out
  (1 day, 3 days, then roughly ×2.5); a miss brings it back within minutes.
  There is no daily limit on new moves: keep going as long as you like.
- **Saved in the browser** (localStorage), with JSON backup and restore, and
  PGN export per repertoire.
- Works on phones; light and dark themes follow the device.

## Running it

It's a static site with no build step. Serve the folder with any web server,
for example:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` straight from disk won't work, because browsers block
ES modules on `file://` URLs.

### Publishing on GitHub Pages

In the repository settings, open **Pages**, choose **Deploy from a branch**,
and pick the branch and the `/ (root)` folder. The site appears at
`https://<user>.github.io/<repo>/`.

## How it's organised

| File | What it does |
| --- | --- |
| `index.html`, `css/style.css` | Page shell and styles |
| `js/app.js` | Views (repertoires, editor, training) and the training session |
| `js/board.js` | The interactive board: click or drag, promotion, arrows |
| `js/repertoire.js` | Repertoire graph (positions and moves, so transpositions merge) and target selection |
| `js/srs.js` | Spaced-repetition scheduling |
| `js/pgn.js` | PGN import (with variations) and export |
| `js/store.js` | Saving, loading and backup validation |
| `js/library.js`, `data/openings.json` | Named-opening search over the Lichess openings data |
| `js/tactics.js`, `data/puzzles.json` | Puzzle sets, puzzle player and the puzzle setup board |
| `js/drills.js` | Drills: Line spotter, Fork finder, Win it from here and Opening sparring |
| `js/why.js` | Why this move: written opening notes and reasons worked out from the position |
| `icons/coach.svg` | The coach face beside My Coach (an original drawing) |
| `js/coach.js` | My Coach: chess.com/PGN loading, analysis, mistakes scan and weekly plan |
| `js/samples.js` | Example repertoires loaded on first visit |
| `js/pieces.js` | Piece images |
| `js/chesslib.js` | Loads [chess.js](https://github.com/jhlywa/chess.js) 1.4.0 from `js/vendor/` |

## Tests

`node --test tests/*.test.js` (Node 22; the browser test needs Playwright with Chromium).

The chess audit is slower and separate: with `python3 -m http.server 8765` running,
`node tests/audit/chess-audit.cjs [sample] [puzzle|plan|reason]` uses the site's Stockfish to check
that puzzle answers stand out, Plan finder's wrong choices are sensible and the move reasons are true.
It writes `tests/audit/report.md`. The `chess-coach-review` skill in `.claude/skills/` is the checklist
to follow before changing a drill.

## Credits

See [NOTICE.md](NOTICE.md) for third-party licences.
