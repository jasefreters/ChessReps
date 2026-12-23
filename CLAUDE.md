# Book Moves (ChessMoves): guidance for changes

Chess opening trainer. A static site with no build step on GitHub Pages (`main`, root). See `README.md` for features and what each file does.

- **Ask first.** Anything that changes how the site looks or works is shown to Jason as a plain before-and-after, and waits for a yes. Tests, notes and fixes nobody sees can go ahead.
- Australian spelling. Plain words, no Oxford comma.
- This repository and its website are public: no student information, passwords or private details.
- **Saved work comes first.** Repertoires, progress and added puzzles live only in the visitor's browser (`js/store.js`, key `book-moves:v1`; puzzles in `js/custom.js`). Never rename a key or change its shape without reading the old one too. Data that can't be read is copied to `book-moves:v1:unreadable` before the page starts fresh.
- **No outside websites needed to start.** chess.js is kept in `js/vendor/`. Keep it that way: school and work networks block script sites.
- `engine/` is Stockfish (GPL-3.0). Leave the files unmodified and keep `NOTICE.md` up to date when anything third-party is added.

## Before publishing

`node --test tests/*.test.js` checks scheduling, saving, PGN, every puzzle and every page. Then try the change on a phone-sized screen, light and dark.
