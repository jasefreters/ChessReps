// Custom repertoires, built from PGN. Each entry appears in the "Custom"
// section of the home page with an "Add to my repertoires" button; adding it
// again later pulls in any new lines without losing progress.
//
// Entry format:
//   {
//     id: 'short-id',            // letters, digits and hyphens; never change it once published
//     name: 'Display name',
//     color: 'w' | 'b',          // the side you play
//     description: 'Optional one-line summary',
//     pgn: `1. e4 e5 2. Nf3 ... *`,  // one or more games; variations are fine
//   }

export const CUSTOM = [];
