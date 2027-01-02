# Third-party notices

## Chess pieces: Chessnut

`js/pieces.js` embeds the "Chessnut" piece set by Alexis Luengas
(https://github.com/LexLuengas/chessnut-pieces), unmodified, as taken from
the lichess-org/lila repository.

Licensed under the Apache License, Version 2.0
(https://www.apache.org/licenses/LICENSE-2.0). Distributed on an "AS IS"
basis, without warranties or conditions of any kind.

## chess.js

Move generation and validation use chess.js (https://github.com/jhlywa/chess.js),
kept unmodified in `js/vendor/`. Copyright (c) Jeff Hlywa. BSD 2-Clause licence
(in that file).

## Opening names

`data/openings.json` is built from the lichess-org/chess-openings data set
(https://github.com/lichess-org/chess-openings), which is in the public
domain and released under the CC0 1.0 Public Domain Dedication.

## Puzzles

`data/puzzles.json` is a selection of 484 puzzles from the Lichess puzzle database
(https://database.lichess.org/#puzzles), released under the CC0 1.0 Public
Domain Dedication.

## Thinking games

`data/replies.json` counts the replies played in 2,000,000 rated blitz and rapid
games (500,000 each from August, September, October and November 2026) from the
Lichess game database (https://database.lichess.org/), released under CC0 (public
domain). It holds move counts only: no player names or game details.

`data/think.json` holds positions from the Lichess puzzle database and 60 games
between players rated 2400+ from the Lichess game database
(https://database.lichess.org/), both released under CC0 (public domain). Player
names are left out. The scores and best moves in it were worked out with
Stockfish 17.1 (below) when the file was made.

## Stockfish

`engine/stockfish-17.1-lite-single-03e3232.js` and `.wasm` are the
WebAssembly build of Stockfish 17.1 (lite, single-threaded) from the
`stockfish` npm package (https://github.com/nmrugg/stockfish.js), unmodified.
Stockfish is free software licensed under the GNU General Public License v3;
see `engine/COPYING.txt`. Source: https://github.com/official-stockfish/Stockfish
and https://github.com/nmrugg/stockfish.js. It runs in a separate web worker,
used for the puzzle analysis bar and the optional import check.
