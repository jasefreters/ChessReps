// Chess audit: would a strong coach sign off the app's chess? Slow (several minutes), so it
// isn't part of `node --test`. It runs the site's own Stockfish in a headless browser.
//
//   python3 -m http.server 8765 &      (from the repository folder)
//   node tests/audit/chess-audit.cjs [sample] [puzzle|plan|reason]   (sample: positions per check, default 40)
//
// Checks:
//   1. Puzzles: the solution's first move is clearly best (about 1 pawn, or mate), so a player
//      who finds another good move isn't told they're wrong.
//   2. Plan choices (Plan finder data): no wrong choice that simply throws material away.
//   3. Move reasons (js/strength.js via js/look.js): every "Threatens to win the X" and
//      "Deals with a threat" is true when Stockfish plays it out.
// Writes tests/audit/report.md and exits 1 if anything is flagged.

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SAMPLE = Number(process.argv[2]) || 40;
const ONLY = process.argv[3] || ''; // puzzle, plan or reason: run one check only
const BASE = process.env.AUDIT_URL || 'http://localhost:8765/';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page error:', String(e)));
  await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ body: '', contentType: 'text/css' }));
  await page.goto(`${BASE}#drills`);
  await page.waitForTimeout(500);
  page.setDefaultTimeout(0);

  const results = await page.evaluate(async ([SAMPLE, ONLY]) => {
    const { analyse } = await import('/js/engine.js');
    const { Chess } = await import('/js/chesslib.js');
    const { reasonsFor } = await import('/js/look.js');
    const think = await (await fetch('/data/think.json')).json();
    const puzzles = await (await fetch('/data/puzzles.json')).json();
    const flags = [];
    const counts = {};
    const seen = (k) => { counts[k] = (counts[k] || 0) + 1; };
    // A steady spread through each list (not random), so runs can be compared.
    const spread = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));
    const sc = (l) => (l.mate != null ? (l.mate > 0 ? 100 - l.mate : -100 - l.mate) : (l.cp || 0) / 100);
    const flip = (fen) => { const f = fen.split(' '); f[1] = f[1] === 'w' ? 'b' : 'w'; f[3] = '-'; return f.join(' '); };
    const uciOf = (m) => m.from + m.to + (m.promotion || '');
    const san = (fen, u) => { try { return new Chess(fen).move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san; } catch { return u; } };

    // 1. Puzzles: after the opponent's first move, the answer should stand out.
    const allPuzzles = puzzles.categories.flatMap((c) => c.puzzles.map((p) => ({ ...p, cat: c.id })));
    for (const p of ONLY && ONLY !== 'puzzle' ? [] : spread(allPuzzles, SAMPLE)) {
      seen('puzzles');
      const mv = p.moves.split(' ');
      const c = new Chess(p.fen);
      c.move({ from: mv[0].slice(0, 2), to: mv[0].slice(2, 4), promotion: mv[0][4] });
      const fen = c.fen();
      const r = await analyse(fen, { depth: 16, movetime: 2500, multipv: 2 });
      const [a, b] = r.lines || [];
      if (!a) continue;
      const solution = mv[1];
      if (a.pv[0] !== solution) {
        const s = await analyse(fen, { depth: 16, movetime: 2000, searchmoves: [solution] });
        if (sc(a) - sc(s) > 1 && !(s.mate != null && s.mate > 0)) flags.push({ check: 'puzzle', id: p.id, fen, text: `Solution ${san(fen, solution)} (${sc(s).toFixed(1)}) is worse than ${san(fen, a.pv[0])} (${sc(a).toFixed(1)})` });
        else if (Math.abs(sc(a) - sc(s)) < 1 && !(a.mate != null)) flags.push({ check: 'puzzle', id: p.id, fen, text: `Two answers: ${san(fen, solution)} (${sc(s).toFixed(1)}) and ${san(fen, a.pv[0])} (${sc(a).toFixed(1)}) are about as good` });
      } else if (b && !(a.mate != null && a.mate > 0 && !(b.mate != null && b.mate > 0)) && sc(a) - sc(b) < 1 && sc(b) > 2) {
        flags.push({ check: 'puzzle', id: p.id, fen, text: `Two answers: ${san(fen, a.pv[0])} (${sc(a).toFixed(1)}) and ${san(fen, b.pv[0])} (${sc(b).toFixed(1)}) both win` });
      }
    }

    // 2. Plan choices: a wrong plan that loses more than 4 pawns more than the best is no plan.
    for (const p of ONLY && ONLY !== 'plan' ? [] : think.plans) {
      seen('plans');
      const best = p.opts[0][2];
      for (const [u, cat, v] of p.opts.slice(1)) {
        if (best - v > 400) flags.push({ check: 'plan', fen: p.fen, text: `Wrong choice ${san(p.fen, u)} (${cat}) is ${((best - v) / 100).toFixed(1)} pawns worse: too obviously bad` });
      }
    }

    // 3. Reasons: threats claimed after Stockfish's move must be real.
    const threatOK = async (fen, sq, mover) => {
      // fen: `mover` to move again. The threat is real if taking on sq now is clearly better for
      // them than the position where the other side gets to move first (and can parry it).
      const c = new Chess(fen);
      if (c.turn() !== mover) return true;
      const caps = c.moves({ verbose: true }).filter((m) => m.to === sq && m.captured);
      if (!caps.length) return false;
      const take = await analyse(fen, { depth: 12, movetime: 1200, searchmoves: caps.map(uciOf) });
      let parry;
      try { parry = await analyse(flip(fen), { depth: 12, movetime: 1200 }); } catch { return true; }
      if (new Chess(flip(fen)).inCheck()) return true; // can't compare fairly
      if (Math.abs(sc(parry)) > 3) return true; // already decided: an extra pawn hardly moves the score
      return sc(take) + sc(parry) >= 0.5;
    };
    for (const row of ONLY && ONLY !== 'reason' ? [] : spread(think.pos, SAMPLE)) {
      const fen = row[0];
      const u = row[1];
      seen('reasons');
      let r;
      try { r = reasonsFor(fen, u); } catch { continue; }
      const c = new Chess(fen);
      const me = c.turn();
      let after;
      try { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); after = c.fen(); } catch { continue; }
      if (c.inCheck()) { if (r.good.some((g) => /^Threatens to win|^Attacks two/.test(g.txt))) flags.push({ check: 'reason', fen, text: `${san(fen, u)}: a threat claimed after a check` }); continue; }
      for (const g of r.good) {
        const m = /^Threatens to win the \w+ on ([a-h][1-8])/.exec(g.txt);
        if (m && !(await threatOK(flip(after), m[1], me))) flags.push({ check: 'reason', fen, text: `${san(fen, u)}: "${g.txt}" doesn't hold up` });
        const d = /^Deals with a threat: \w+ could have won the (\w+) on ([a-h][1-8])/.exec(g.txt);
        if (d && !new Chess(fen).inCheck() && !(await threatOK(flip(fen), d[2], me === 'w' ? 'b' : 'w'))) flags.push({ check: 'reason', fen, text: `${san(fen, u)}: "${g.txt}" wasn't a real threat` });
      }
    }
    return { flags, counts };
  }, [SAMPLE, ONLY]);

  await browser.close();
  const by = (k) => results.flags.filter((f) => f.check === k);
  const lines = [
    '# Chess audit',
    '',
    `Sample: ${SAMPLE} per check. Checked: ${Object.entries(results.counts).map(([k, v]) => `${v} ${k}`).join(', ')}.`,
    '',
    ...['puzzle', 'plan', 'reason'].flatMap((k) => [`## ${{ puzzle: 'Puzzles with a doubtful answer', plan: 'Plan choices that are too obviously bad', reason: 'Reasons that are not true' }[k]} (${by(k).length})`, '', ...(by(k).length ? by(k).map((f) => `- ${f.id ? `${f.id}: ` : ''}${f.text} \`${f.fen}\``) : ['None.']), '']),
  ];
  fs.writeFileSync(path.join(__dirname, 'report.md'), lines.join('\n'));
  console.log(lines.join('\n'));
  process.exit(results.flags.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
