// Stockfish 17.1 (lite, single-threaded WebAssembly) running in a web worker.
// It only downloads the first time the engine is used. Requests are queued,
// so one search runs at a time.

const ENGINE_URL = new URL('../engine/stockfish-17.1-lite-single-03e3232.js', import.meta.url);

let worker = null;
let ready = null;
let queue = Promise.resolve();
let current = null; // { resolve, onInfo, last }

function boot() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    try {
      worker = new Worker(ENGINE_URL);
    } catch (err) {
      reject(err);
      return;
    }
    const timer = setTimeout(() => reject(new Error("The engine didn't start.")), 30000);
    worker.onerror = (e) => { clearTimeout(timer); reject(new Error(e.message || "The engine couldn't load.")); };
    worker.onmessage = (e) => {
      const line = String(e.data);
      if (line === 'uciok') {
        worker.postMessage('setoption name Hash value 16');
        worker.postMessage('isready');
      } else if (line === 'readyok' && timer) {
        clearTimeout(timer);
        worker.onmessage = onLine;
        resolve();
      }
    };
    worker.postMessage('uci');
  }).catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

function onLine(e) {
  const line = String(e.data);
  if (!current) return;
  if (line.startsWith('info') && / score /.test(line) && / pv /.test(line)) {
    const depth = Number((/ depth (\d+)/.exec(line) || [])[1] || 0);
    const cp = / score cp (-?\d+)/.exec(line);
    const mate = / score mate (-?\d+)/.exec(line);
    const pv = (/ pv (.+)$/.exec(line) || [])[1] || '';
    const k = Number((/ multipv (\d+)/.exec(line) || [])[1] || 1);
    const info = { depth, cp: cp ? Number(cp[1]) : null, mate: mate ? Number(mate[1]) : null, pv: pv.split(' ') };
    // With MultiPV, every move's latest score is kept (one line per move, ranked by Stockfish).
    if (current.lines) current.lines[k - 1] = info;
    if (k !== 1) return;
    current.last = info;
    if (current.onInfo) current.onInfo(current.last);
  } else if (line.startsWith('bestmove')) {
    const done = current;
    current = null;
    done.resolve({ ...(done.last || {}), best: line.split(' ')[1], ...(done.lines ? { lines: done.lines.filter(Boolean) } : {}) });
  }
}

/**
 * Search a position. Scores are from the side to move's point of view.
 * options: { depth, movetime (ms), searchmoves: ['e2e4'], skill (0–20), elo (1320–3190), multipv (n), onInfo(info) }
 * Resolves to { best, cp, mate, pv, depth }, plus `lines` (each { cp, mate, pv, depth }) with multipv.
 */
export function analyse(fen, options = {}) {
  const job = queue.then(async () => {
    await boot();
    return new Promise((resolve) => {
      current = { resolve, onInfo: options.onInfo, last: null, lines: options.multipv > 1 ? [] : null };
      worker.postMessage(`setoption name MultiPV value ${options.multipv > 1 ? Math.min(256, options.multipv) : 1}`);
      // Skill Level 0–20 (20 = full strength). Set on every search so one weaker game doesn't weaken the rest.
      worker.postMessage(`setoption name Skill Level value ${Number.isInteger(options.skill) ? options.skill : 20}`);
      // A playing strength by rating (Stockfish's own scale, lowest 1320); off unless asked for.
      worker.postMessage(`setoption name UCI_LimitStrength value ${options.elo ? 'true' : 'false'}`);
      if (options.elo) worker.postMessage(`setoption name UCI_Elo value ${Math.max(1320, Math.min(3190, Math.round(options.elo)))}`);
      worker.postMessage(`position fen ${fen}`);
      const parts = ['go'];
      if (options.depth) parts.push(`depth ${options.depth}`);
      if (options.movetime) parts.push(`movetime ${options.movetime}`);
      if (options.searchmoves && options.searchmoves.length) parts.push(`searchmoves ${options.searchmoves.join(' ')}`);
      worker.postMessage(parts.join(' '));
    });
  });
  queue = job.catch(() => {});
  return job;
}

/** Stop the running search (it still resolves with what it found). */
export function stop() {
  if (worker && current) worker.postMessage('stop');
}

/** A score as White sees it, in centipawns (mate counts as ±100000 minus distance). */
export function whiteScore(info, turn) {
  const sign = turn === 'w' ? 1 : -1;
  if (info.mate !== null && info.mate !== undefined) return sign * (info.mate > 0 ? 100000 - info.mate : -100000 - info.mate);
  return sign * (info.cp || 0);
}
