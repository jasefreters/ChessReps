import { tabbed } from './tabs.js';
import { Chess } from './chesslib.js';
import { Board } from './board.js';
import { whyText } from './why.js';
import * as R from './repertoire.js';
import { importPgn, exportPgn } from './pgn.js';
import { schedule, introduce, dayKey, startOfDay, DAY, MINUTE } from './srs.js';
import { loadData, saveData, defaultData, normalize, mergeData, backupDue, backupAsked, backupReason } from './store.js';
import { enrolMistakes } from './review.js';
import { seedHistory } from './activity.js';
import { progressHtml, checkMilestones, checkBests, weekReport, weakest, monthCardHtml, monthText, setMonthBack, monthReport } from './progress.js';
import { dueIds } from './review.js';
import { SAMPLES } from './samples.js';
import { loadOpenings, searchOpenings, numbered, guessColor } from './library.js';
import { isDue } from './srs.js';
import { PRESETS, buildPreset, mergeInto, trimExisting } from './presets.js';
import { CUSTOM } from './custom.js';
import { createTactics } from './tactics.js';
import { createCoach } from './coach.js';
import { createThink, THINK } from './think.js';
import { createDrills } from './drills.js';
import { logActivity } from './activity.js';
import { play, soundOn, setSound } from './sound.js';
import { renderLook, wireReasons, fenFromHash, plainReasons, lookHref } from './look.js';
import { loadReplies, repliesLoaded, applyBand, bandFor, myRating, lichessFromChessCom, BANDS } from './replies.js';

const app = document.getElementById('app');
const toastEl = document.getElementById('toast');
const storageNote = document.getElementById('storage-note');

const ICONS = {
  start: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 4v12M15 4.5 8 10l7 5.5z"/></svg>',
  back: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M13 4.5 6 10l7 5.5z"/></svg>',
  flip: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 3v13M3.5 12.5 7 16l3.5-3.5M13 17V4M9.5 7.5 13 4l3.5 3.5"/></svg>',
};

// ---------------------------------------------------------------- state

let storageOk = true;
let data = loadData();
if (!data) {
  data = defaultData();
  for (const sample of SAMPLES) {
    const rep = R.createRepertoire({ name: sample.name, color: sample.color });
    importPgn(rep, sample.pgn);
    data.repertoires.push(rep);
  }
  persist();
}
if (enrolMistakes(data)) persist(); // puzzles from earlier scans of your games join the review
if (seedHistory(data)) persist(); // Your progress starts from the two-week log

const ui = { pendingDelete: null, pendingRemove: null, pendingRestore: null };
let board = null;
let editor = null;
let session = null;
let toastTimer = null;
/** Pause before the opponent answers a correct move: just long enough to see your move land. */
const REPLY_DELAY = 150;

/** The ring in the top bar: today's plan, filling as tasks are done, gold when they all are. */
function updateRing() {
  const el = document.getElementById('goal-ring');
  if (!el || typeof coachView === 'undefined' || !data.coach) return;
  let p = null;
  try { p = coachView.todayProgress(); } catch { p = null; }
  if (!p || !p.total) { el.hidden = true; return; }
  const f = p.done / p.total;
  const r = 11;
  const c = 2 * Math.PI * r;
  const full = p.done >= p.total;
  el.hidden = false;
  el.classList.toggle('full', full);
  el.setAttribute('aria-label', full ? "Today's plan done" : `Today's plan: ${p.done} of ${p.total} done`);
  el.title = el.getAttribute('aria-label');
  el.innerHTML = `<svg viewBox="0 0 28 28" aria-hidden="true"><circle class="gr-track" cx="14" cy="14" r="${r}"/><circle class="gr-fill" cx="14" cy="14" r="${r}" stroke-dasharray="${(f * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 14 14)"/></svg><span class="gr-text" aria-hidden="true">${full ? '✓' : `${p.done}/${p.total}`}</span>`;
}

// ------------------------------------------------------------ a task in today's plan is done

// The tasks already done today, so each one is celebrated once. On the first look after the
// page opens, what's already done is noted without a celebration.
let doneSeen = null;
function checkTasksDone() {
  if (typeof coachView === 'undefined' || !data.coach) return; // no Coach yet: nothing to tick (and don't make one)
  let tasks = null;
  try { tasks = coachView.todayTasks(); } catch { tasks = null; }
  if (!tasks || !tasks.length) return;
  const nowDone = tasks.filter((t) => t.done).map((t) => t.key);
  if (!doneSeen) { doneSeen = new Set(nowDone); return; }
  const fresh = tasks.find((t) => t.done && !doneSeen.has(t.key));
  nowDone.forEach((k) => doneSeen.add(k));
  if (fresh) setTimeout(() => celebrate(fresh, tasks), 700); // after the answer itself has shown
}

function celebrate(task, tasks) {
  document.getElementById('cheer')?.remove();
  const done = tasks.filter((t) => t.done).length;
  const all = done >= tasks.length;
  const next = tasks.find((t) => !t.done);
  const onCoach = location.hash.replace('#', '').startsWith('coach');
  const ext = (href) => (String(href).startsWith('http') ? 'target="_blank" rel="noopener"' : '');
  const el = document.createElement('div');
  el.id = 'cheer';
  el.className = 'cheer';
  el.innerHTML = `
    <div class="cheer-confetti" aria-hidden="true">${Array.from({ length: all ? 70 : 40 }, (_, i) => `<i style="--x:${(Math.random() * 100).toFixed(1)}%;--d:${(Math.random() * 0.6).toFixed(2)}s;--r:${Math.round(Math.random() * 720 - 360)}deg" class="c${i % 5}"></i>`).join('')}</div>
    <div class="cheer-card" role="dialog" aria-modal="true" aria-labelledby="cheer-title">
      <p class="cheer-emoji" aria-hidden="true">${all ? '🏆' : '🎉'}</p>
      <h2 id="cheer-title">${all ? "Today's plan is done!" : 'Task done!'}</h2>
      <p class="cheer-task">${esc(task.text)} ✓</p>
      <p class="hint">${all ? `All ${tasks.length} tasks for today. See you tomorrow.` : `${done} of ${tasks.length} tasks done today.`}</p>
      <div class="cheer-btns">
        ${next ? `<a class="btn primary" href="${esc(next.href)}" ${ext(next.href)} data-cheer="close">Next: ${esc(next.text)} →</a>` : ''}
        <button class="btn ${next ? '' : 'primary'}" type="button" data-cheer="close">Keep going here</button>
        ${onCoach ? '' : '<a class="btn ghost" href="#coach" data-cheer="close">Return to Coach\'s session</a>'}
      </div>
    </div>`;
  document.body.append(el);
  play('success');
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { el.remove(); document.removeEventListener('keydown', onKey); };
  document.addEventListener('keydown', onKey);
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-cheer="close"]')) close(); });
  el.querySelector('.cheer-btns .btn')?.focus();
}

function persist() {
  const earned = checkMilestones(data);
  const bests = checkBests(data);
  storageOk = saveData(data);
  bests.forEach((b, i) => setTimeout(() => toast(`🏆 New personal best: ${b.name}, ${b.show(b.get(data), data)}`), 900 + (earned.length + i) * 2600));
  setTimeout(updateRing, 0);
  setTimeout(checkTasksDone, 0);
  earned.forEach((m, i) => setTimeout(() => toast(`🏅 Milestone: ${m.name}`), 900 + i * 2600)); // after any message the action itself shows, one at a time
  if (storageNote) storageNote.hidden = storageOk;
}

function refreshDaily() {
  const today = dayKey(Date.now());
  if (data.daily.date !== today) {
    data.daily = { date: today, newSeen: 0 };
    persist();
  }
}

/** How many lines are memorised at a time. */
const BATCH = 3;

/** What training would cover now: due reviews plus the current batch of lines. */
function workFor(rep, now = Date.now()) {
  const batch = R.activeBatch(rep, BATCH);
  const targets = R.computeTargets(rep, now, batch.newKeys);
  return { batch, targets };
}

function findRep(id) {
  return data.repertoires.find((r) => r.id === id) || null;
}

function hasWork(rep) {
  return workFor(rep).targets.size > 0;
}

// ---------------------------------------------------------------- helpers

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const colorName = (c) => (c === 'w' ? 'White' : 'Black');
const sideChip = (c) => `<span class="side-chip side-${c}">${colorName(c)}</span>`;

function when(ts) {
  if (!Number.isFinite(ts)) return '';
  const now = Date.now();
  const diff = ts - now;
  if (diff <= 0) return 'now';
  if (diff < 60 * MINUTE) return `in ${Math.max(1, Math.ceil(diff / MINUTE))} min`;
  const days = Math.round((startOfDay(ts) - startOfDay(now)) / DAY);
  if (days <= 0) return 'later today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

function toast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2200);
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function lineHtml(sans, clickable = false) {
  if (!sans.length) return '<p class="empty">Starting position</p>';
  const items = sans.map((san, i) => {
    const num = i % 2 === 0 ? `<span class="num">${i / 2 + 1}.</span>` : '';
    const cls = `ply${i === sans.length - 1 ? ' current' : ''}`;
    const body = esc(san);
    const ply = clickable
      ? `<button type="button" class="${cls}" data-act="ed-jump" data-idx="${i}">${body}</button>`
      : `<span class="${cls}">${body}</span>`;
    return `${num}${ply}`;
  });
  return `<p class="line">${items.join(' ')}</p>`;
}

const arrowOf = (edge, kind) => ({ from: edge.uci.slice(0, 2), to: edge.uci.slice(2, 4), kind });

// ---------------------------------------------------------------- install as an app

// The site can be added to a phone's home screen and opens like an app, offline too (sw.js).
let installEvent = null;
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  document.querySelectorAll('.install-box').forEach((el) => { el.outerHTML = installHtml(); });
});
window.addEventListener('appinstalled', () => { installEvent = null; toast('Installed. Book Moves is on your home screen.'); });

function installHtml() {
  let body;
  if (standalone()) body = '<p class="hint">Installed ✓ You\'re using the app.</p>';
  else if (installEvent) body = '<p class="hint">Opens from your home screen like an app, and works without a connection.</p><div class="row"><button class="btn" type="button" data-act="install">Install Book Moves</button></div>';
  else if (isIos()) body = '<p class="hint">In Safari, tap <strong>Share</strong> <span aria-hidden="true">⎋</span>, then <strong>Add to Home Screen</strong>. It opens like an app and works without a connection.</p>';
  else body = '<p class="hint">In Chrome, open the menu <span aria-hidden="true">⋮</span> and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>. It opens like an app and works without a connection.</p>';
  return `<div class="install-box">${body}</div>`;
}

// ---------------------------------------------------------------- 5-minute session

// The most useful 5 minutes from what's due: missed puzzles first, then opening moves due, then the
// weakest kind of puzzle, then a thinking game. A bar counts down; when time's up you finish the one
// you're on (no cutting off a puzzle half-way).
const QUICK_KEY = 'book-moves:quick';
const QUICK_MS = 5 * 60 * 1000;
let quickTimer = null;

function quickSteps() {
  const steps = [];
  const due = dueIds(data).length;
  if (due) steps.push({ href: '#puzzles-review', text: `Review ${plural(Math.min(due, 10), 'missed puzzle')}` });
  const repDue = data.repertoires.reduce((n, r) => n + R.stats(r).due, 0);
  if (repDue) steps.push({ href: '#train-all', text: `Opening moves due (${repDue})` });
  const w = weakest(data);
  steps.push(w ? { href: `#puzzles-theme-${w}`, text: 'Puzzles on your weakest spot' } : { href: '#puzzles-l2', text: 'A few puzzles' });
  steps.push({ href: '#drill-threat', text: "What's the threat?" });
  return steps;
}

function quickState() {
  try { return JSON.parse(sessionStorage.getItem(QUICK_KEY)) || null; } catch { return null; }
}

function startQuick() {
  const steps = quickSteps();
  try { sessionStorage.setItem(QUICK_KEY, JSON.stringify({ end: Date.now() + QUICK_MS, steps, i: 0, title: '5-minute session' })); } catch { /* bar won't show */ }
  location.replace(steps[0].href);
}

/** Pre-game warm-up, 3 minutes: 5 easy puzzles, your main opening line, then off to play. */
function startWarmup() {
  const goals = ((data.coach || {}).todayGoals || {}).goals || {};
  const lv = Object.keys(goals).map((k) => /^puzzles:l(\d)$/.exec(k)).find(Boolean);
  const easy = `l${Math.max(1, (lv ? Number(lv[1]) : 2) - 1)}`;
  const rep = data.repertoires.find((r) => String(r.presetId || '').startsWith('coach:')) || data.repertoires[0];
  const steps = [{ href: `#puzzles-${easy}`, text: '5 easy puzzles to get your eye in' }];
  if (rep && R.lines(rep, 1).length) steps.push({ href: `#practise-${rep.id}-0`, text: `Your main line: ${rep.name}` });
  steps.push({ href: 'https://www.chess.com/play/online', text: 'Play on chess.com', out: true });
  try { sessionStorage.setItem(QUICK_KEY, JSON.stringify({ end: Date.now() + 3 * 60 * 1000, steps, i: 0, title: 'Warm-up' })); } catch { /* bar won't show */ }
  location.replace(steps[0].href);
}

function updateQuick() {
  const bar = document.getElementById('quick-bar');
  const q = quickState();
  if (!bar) return;
  if (!q) { bar.hidden = true; clearInterval(quickTimer); quickTimer = null; return; }
  const left = Math.max(0, q.end - Date.now());
  const next = q.steps[q.i + 1];
  const mm = Math.floor(left / 60000);
  const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, '0');
  bar.hidden = false;
  bar.classList.toggle('over', !left);
  const html = left
    ? `<span class="qb-time"><span aria-hidden="true">⏱</span> ${mm}:${ss}</span><span class="qb-text">${esc(q.title || '5-minute session')} · ${esc(q.steps[q.i].text)}</span>${next ? `<button class="btn small qb-next" type="button" data-act="quick-next" aria-label="Next: ${esc(next.text)}" title="Next: ${esc(next.text)}">Next<span class="qb-long">: ${esc(next.text)}</span><span class="qb-short" aria-hidden="true"> →</span></button>` : ''}<button class="btn small ghost" type="button" data-act="quick-end">End</button>`
    : q.title === 'Warm-up'
      ? `<span class="qb-time">✓ Warmed up</span><span class="qb-text">Good luck in your game.</span><a class="btn small primary" href="https://www.chess.com/play/online" target="_blank" rel="noopener" data-act="quick-end">Play on chess.com</a>`
      : `<span class="qb-time">✓ 5 minutes done</span><span class="qb-text">Finish the one you're on, then you're done.</span><button class="btn small primary" type="button" data-act="quick-end">Done</button>`;
  if (bar.dataset.html !== html) { bar.innerHTML = html; bar.dataset.html = html; }
  if (!quickTimer) quickTimer = setInterval(updateQuick, 1000);
}

// ---------------------------------------------------------------- routing

let lookCleanup = null;

function route() {
  if (lookCleanup) { lookCleanup(); lookCleanup = null; }
  tactics.cleanup();
  coachView.cleanup();
  drillsView.cleanup();
  thinkView.cleanup();
  if (session && session.timer) clearTimeout(session.timer);
  session = null;
  editor = null;
  board = null;
  ui.pendingDelete = ui.pendingRemove = ui.pendingRestore = null;
  const h = location.hash.replace(/^#/, '');
  document.querySelectorAll('.topbar nav a').forEach((a) => {
    const target = a.getAttribute('href').slice(1);
    const onTactics = h === 'tactics' || h === 'daily' || h.startsWith('puzzle');
    const onDrills = h.startsWith('drill');
    const onCoach = h.startsWith('coach') || h === 'progress' || h === 'league' || h === 'quick' || h === 'warmup';
    a.classList.toggle('active', target === 'tactics' ? onTactics : target === 'drills' ? onDrills : target === 'coach' ? onCoach : !onTactics && !onDrills && !onCoach);
  });
  if (h.startsWith('look-')) { lookCleanup = renderLook(app, fenFromHash(h.slice(5)), { Board, Chess, onStudied: () => { logActivity(data, 'look:study'); persist(); } }); window.scrollTo(0, 0); return; }
  if (h === 'quick') return startQuick();
  if (h === 'daily') { thinkView.render('daily'); window.scrollTo(0, 0); return; }
  if (h === 'league') { renderLeague(); window.scrollTo(0, 0); return; }
  if (h === 'warmup') return startWarmup();
  if (h === 'coach' || h.startsWith('coach-')) coachView.render(h);
  else if (h === 'progress') renderProgress();
  else if (h === 'tactics') tactics.renderIndex();
  else if (h.startsWith('drill-') && THINK[h.slice(6)]) thinkView.render(h.slice(6));
  else if (h.startsWith('drill')) drillsView.render(h);
  else if (h === 'puzzle-new') tactics.renderEditor();
  else if (h === 'puzzle-paste') tactics.renderPaste();
  else if (h.startsWith('puzzles-')) tactics.renderSet(h.slice(8));
  else if (h.startsWith('edit-')) renderEdit(h.slice(5));
  else if (h.startsWith('lines-')) renderLines(h.slice(6));
  else if (/^practise-[a-z0-9]+-\d+$/.test(h)) {
    const [, id, n] = h.split('-');
    renderTrain(id, Number(n));
  }
  else if (/^(fix|mix|learn)-[a-z0-9]+$/.test(h)) {
    const [kind, id] = h.split('-');
    renderTrain(id, null, kind);
  }
  else if (h === 'train-all') renderTrain(null);
  else if (h.startsWith('train-')) renderTrain(h.slice(6));
  else renderHome();
  window.scrollTo(0, 0);
}

function go(hash) {
  if (location.hash === `#${hash}`) route();
  else location.hash = hash;
}

// ---------------------------------------------------------------- home

function renderHome() {
  refreshDaily();
  const now = Date.now();
  const rows = data.repertoires.map((rep) => ({ rep, s: R.stats(rep, now), w: workFor(rep, now) }));
  const due = rows.reduce((a, r) => a + r.s.due, 0);
  const newLines = rows.reduce((a, r) => a + (r.w.batch.newKeys.size ? r.w.batch.active.length : 0), 0);
  const newReady = rows.reduce((a, r) => a + r.w.targets.size, 0) - due;
  const nextDue = Math.min(Infinity, ...rows.map((r) => r.s.nextDue));

  let headline;
  let sub;
  if (!rows.length) {
    headline = 'Start your first repertoire';
    sub = 'Pick a ready-made one, or make your own in the New tab, then add moves on the board or paste a PGN.';
  } else if (due) {
    headline = `${plural(due, 'move')} to review`;
    sub = newLines ? `Plus ${plural(newLines, 'new line')} to learn.` : 'Review them before they slip.';
  } else if (newReady > 0) {
    headline = newLines ? `${plural(newLines, 'new line')} to learn` : 'Finish the lines you started';
    sub = `${BATCH} lines at a time from each repertoire, the ones you're most likely to meet first.`;
  } else {
    headline = 'All caught up';
    sub = Number.isFinite(nextDue) ? `Next review ${when(nextDue)}.` : 'Add moves to a repertoire to start training.';
  }
  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  app.innerHTML = `
  <section class="home">
    <div class="today">
      <div class="today-text">
        <p class="eyebrow">${esc(dateLabel)}</p>
        <h1>${esc(headline)}</h1>
        <p class="sub">${esc(sub)}</p>
      </div>
      <button class="btn primary big" type="button" data-act="train-all" ${due + newReady > 0 ? '' : 'disabled'}>Start training</button>
    </div>
    ${backupCard()}

    ${tabbed('home', [
      { id: 'mine', label: 'My repertoires', html: `
    ${rows.length ? `<ul class="rep-list">${rows.map(repRow).join('')}</ul>` : '<p class="empty">No repertoires yet.</p>'}

` },
      { id: 'ready', label: 'Ready-made', html: `
    <div class="section-head">
      <h2 class="section-title">Ready-made repertoires</h2>
      <p class="hint">Built from the Lichess opening library: one move for you in every position, the one with the most theory behind it, and every reply your opponent might try. New lines added later can be pulled in without losing progress.</p>
    </div>
    <ul class="rep-list" id="preset-list">${PRESETS.map((p) => presetRow(p, null)).join('')}</ul>

    <div class="section-head">
      <h2 class="section-title">Custom</h2>
      <p class="hint">Repertoires built from your own PGN files. Adding one again later pulls in any new lines without losing progress.</p>
    </div>
    ${CUSTOM.length
      ? `<ul class="rep-list" id="custom-list">${CUSTOM.map(customRow).join('')}</ul>`
      : '<p class="empty">No custom repertoires yet.</p>'}

` },
      { id: 'new', label: 'New', html: `<div class="home-tools">
      <form id="new-rep-form" class="card form" autocomplete="off">
        <h2>New repertoire</h2>
        ${pickerHtml('nr', 'Start from a named opening (optional)')}
        <div class="field">
          <label for="nr-name">Name</label>
          <input id="nr-name" name="name" required maxlength="60" placeholder="Queen's Gambit Declined">
        </div>
        <fieldset class="field side-pick">
          <legend>You play</legend>
          <label><input type="radio" id="nr-white" name="color" value="w" checked> White</label>
          <label><input type="radio" id="nr-black" name="color" value="b"> Black</label>
        </fieldset>
        <div class="field">
          <label for="nr-pgn">Moves in PGN (optional)</label>
          <textarea id="nr-pgn" name="pgn" rows="4" spellcheck="false" placeholder="1. d4 d5 2. c4 e6 (2... c6 3. Nf3) 3. Nc3 *"></textarea>
        </div>
        <div class="row">
          <label class="btn ghost file-btn">Load .pgn file<input type="file" id="nr-file" accept=".pgn,.txt" data-fill="nr-pgn" hidden></label>
          <button class="btn primary" type="submit">Create</button>
        </div>
      </form>

</div>` },
      { id: 'settings', label: 'Settings', html: `<div class="home-tools">
      <div class="card settings">
        <h2>Settings</h2>
        <h3>Install on this device</h3>
        ${installHtml()}
        <h3>Backup</h3>
        <p class="hint">Your repertoires and progress are saved in this browser only. Download a backup to keep them safe, or send it to your other phone or computer.</p>
        <div class="row">
          <button class="btn" type="button" data-act="backup">Download backup</button>
          <button class="btn" type="button" data-act="send-device">Send to my other device</button>
          <label class="btn ghost file-btn">Restore backup<input type="file" id="restore-file" accept=".json,.txt,application/json,text/plain" hidden></label>
        </div>
        <p class="hint">On the other device: open this site, then Restore backup here and choose the file you sent. Choose Combine to keep what's already on that device.</p>
        ${ui.pendingRestore ? `
        <div class="confirm" role="alert">
          <p><strong>Add this backup to this device?</strong> It has ${plural(ui.pendingRestore.repertoires.length, 'repertoire')}${ui.pendingRestore.coach ? ', a My Coach plan' : ''} and ${plural(Object.keys(ui.pendingRestore.puzzleProgress || {}).length, 'puzzle')} tried.</p>
          <p class="hint"><strong>Combine</strong> keeps everything here and adds what's in the backup. Where both have the same thing, the further-along one is kept. <strong>Replace</strong> wipes this device and uses only the backup.</p>
          <div class="row"><button class="btn primary" type="button" data-act="restore-merge">Combine with what's here</button><button class="btn danger" type="button" data-act="restore">Replace everything</button><button class="btn ghost" type="button" data-act="cancel">Cancel</button></div>
        </div>` : ''}
        <p class="form-msg" id="backup-msg" role="status"></p>
      </div>
    </div>` },
    ])}
  </section>`;
  fillPresets();
}

// ---------------------------------------------------------------- ready-made repertoires

const presetCache = {};

function presetRow(p, info) {
  let action;
  if (!info) action = '<button class="btn" type="button" disabled>Loading…</button>';
  else if (!info.existing) action = `<button class="btn primary" type="button" data-act="preset-add" data-id="${p.id}">Add to my repertoires</button>`;
  else if (info.missing) action = `<button class="btn primary" type="button" data-act="preset-add" data-id="${p.id}">Add ${plural(info.missing, 'new move')}</button>`;
  else action = `<a class="btn" href="#edit-${info.existing.id}">Added · Edit</a>`;
  const meta = info
    ? `<span>From ${plural(info.lines, 'Lichess line')}</span><span>${plural(info.positions, 'move')} for you to learn, one per position</span>`
    : '<span>Counting lines…</span>';
  return `
  <li class="rep preset">
    <div class="rep-main">
      ${sideChip(p.color)}
      <h3>${esc(p.name)}</h3>
      <p class="meta">${meta}</p>
    </div>
    <div class="rep-actions">${action}</div>
  </li>`;
}

async function presetData(p) {
  if (!presetCache[p.id]) {
    const built = buildPreset(p, await loadOpenings());
    presetCache[p.id] = { ...built, positions: R.stats(built.rep).positions };
  }
  return presetCache[p.id];
}

async function fillPresets() {
  const list = document.getElementById('preset-list');
  if (!list) return;
  try {
    const rows = [];
    const trimmed = [];
    for (const p of PRESETS) {
      const d = await presetData(p);
      const existing = data.repertoires.find((r) => r.presetId === p.id) || null;
      // Repertoires added before trimming existed get trimmed once, keeping progress.
      if (existing && !existing.trimmed) {
        const removed = trimExisting(existing, d);
        existing.trimmed = true;
        if (removed) trimmed.push(`${existing.name} (${removed} alternatives removed)`);
      }
      // Line ranking and names arrived later; give older copies the same data.
      if (existing && (existing.rankedV !== 2)) {
        mergeInto(existing, { nodes: {}, weights: d.rep.weights, names: d.rep.names });
        trimExisting(existing, d); // picks up preference fixes (e.g. 8.d4 instead of the Rice Gambit)
        mergeInto(existing, d.rep);
        existing.rankedV = 2;
        persist();
      }
      let missing = 0;
      if (existing) {
        for (const [key, node] of Object.entries(d.rep.nodes)) {
          for (const san of Object.keys(node.moves)) if (!existing.nodes[key]?.moves[san]) missing++;
        }
      }
      rows.push(presetRow(p, { lines: d.lines, positions: d.positions, existing, missing }));
    }
    if (trimmed.length) {
      persist();
      toast(`Trimmed to one move per position: ${trimmed.join(', ')}`);
      if (document.getElementById('preset-list') === list) renderHome();
      return;
    }
    if (document.getElementById('preset-list') === list) list.innerHTML = rows.join('');
  } catch {
    if (document.getElementById('preset-list') === list) {
      list.innerHTML = "<li class=\"empty\">The opening library couldn't be loaded. Check your connection and reload the page.</li>";
    }
  }
}

// ---------------------------------------------------------------- custom repertoires

const customCache = {};

function customData(c) {
  if (!customCache[c.id]) {
    const rep = R.createRepertoire({ name: c.name, color: c.color });
    const res = importPgn(rep, c.pgn || '');
    customCache[c.id] = { rep, lines: R.lines(rep).length, positions: R.stats(rep).positions, errors: res.errors };
  }
  return customCache[c.id];
}

function customRow(c) {
  const d = customData(c);
  const existing = data.repertoires.find((r) => r.presetId === `custom:${c.id}`) || null;
  let missing = 0;
  if (existing) {
    for (const [key, node] of Object.entries(d.rep.nodes)) {
      for (const san of Object.keys(node.moves)) if (!existing.nodes[key]?.moves[san]) missing++;
    }
  }
  const action = !existing
    ? `<button class="btn primary" type="button" data-act="custom-add" data-id="${esc(c.id)}">Add to my repertoires</button>`
    : missing
      ? `<button class="btn primary" type="button" data-act="custom-add" data-id="${esc(c.id)}">Add ${plural(missing, 'new move')}</button>`
      : `<a class="btn" href="#lines-${existing.id}">Added · Lines</a>`;
  return `
  <li class="rep preset">
    <div class="rep-main">
      ${sideChip(c.color)}
      <h3>${esc(c.name)}</h3>
      ${c.description ? `<p class="hint">${esc(c.description)}</p>` : ''}
      <p class="meta"><span>${plural(d.lines, 'line')}</span><span>${plural(d.positions, 'move')} for you to learn</span></p>
    </div>
    <div class="rep-actions">${action}</div>
  </li>`;
}

function addCustom(id) {
  const c = CUSTOM.find((x) => x.id === id);
  if (!c) return;
  const d = customData(c);
  let rep = data.repertoires.find((r) => r.presetId === `custom:${c.id}`);
  if (rep) {
    toast(`Added ${plural(mergeInto(rep, d.rep), 'new move')} to ${rep.name}`);
  } else {
    rep = R.createRepertoire({ name: c.name, color: c.color });
    rep.presetId = `custom:${c.id}`;
    mergeInto(rep, d.rep);
    data.repertoires.push(rep);
    toast(`Added ${c.name}: ${plural(R.stats(rep).positions, 'move')} to learn`);
  }
  persist();
  renderHome();
}

async function addPreset(id) {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) return;
  const d = await presetData(p);
  let rep = data.repertoires.find((r) => r.presetId === p.id);
  if (rep) {
    const added = mergeInto(rep, d.rep);
    toast(`Added ${plural(added, 'new move')} to ${rep.name}`);
  } else {
    rep = R.createRepertoire({ name: p.name, color: p.color });
    rep.presetId = p.id;
    rep.trimmed = true;
    rep.rankedV = 2;
    mergeInto(rep, d.rep);
    data.repertoires.push(rep);
    toast(`Added ${p.name}: ${plural(R.stats(rep).positions, 'move')} to learn`);
  }
  persist();
  renderHome();
}

function repRow({ rep, s, w }) {
  const { batch, targets } = w;
  const memorised = batch.all.filter((l) => R.lineStatus(rep, l) === 'memorised').length;
  const canTrain = targets.size > 0;
  const label = s.due ? `Review ${s.due}`
    : batch.newKeys.size ? `Learn ${plural(batch.active.length, 'line')}`
      : canTrain ? 'Continue' : 'Up to date';
  const trainBtn = `<button class="btn ${canTrain ? 'primary' : ''}" type="button" data-act="train" data-id="${rep.id}" ${canTrain ? '' : 'disabled'}>${label}</button>`;
  const next = !s.due && Number.isFinite(s.nextDue) ? `<span>Next review ${when(s.nextDue)}</span>` : '';
  return `
  <li class="rep">
    <div class="rep-main">
      ${sideChip(rep.color)}
      <h3><a href="#edit-${rep.id}">${esc(rep.name)}</a></h3>
      <p class="meta"><span>${memorised} of ${plural(batch.all.length, 'line')} memorised</span><span class="${s.due ? 'is-due' : ''}">${s.due} due</span>${next}</p>
    </div>
    <div class="rep-actions">
      ${trainBtn}
      <a class="btn" href="#lines-${rep.id}">Lines</a>
      <a class="btn" href="#edit-${rep.id}">Edit</a>
      <button class="btn ghost" type="button" data-act="ask-delete" data-id="${rep.id}">Delete</button>
    </div>
    ${ui.pendingDelete === rep.id ? `
    <div class="confirm" role="alert">
      <p>Delete <strong>${esc(rep.name)}</strong> and all its progress? This can't be undone.</p>
      <div class="row"><button class="btn danger" type="button" data-act="delete" data-id="${rep.id}">Delete</button><button class="btn ghost" type="button" data-act="cancel">Cancel</button></div>
    </div>` : ''}
  </li>`;
}

// ---------------------------------------------------------------- editor

function renderEdit(id) {
  const rep = findRep(id);
  if (!rep) return go('home');
  app.innerHTML = `
  <section class="workspace">
    <div class="board-col">
      <div id="board" class="board-host"></div>
      <div class="board-bar">
        <button class="btn icon" type="button" data-act="ed-start" title="Back to start" aria-label="Back to start">${ICONS.start}</button>
        <button class="btn icon" type="button" data-act="ed-back" title="Back one move" aria-label="Back one move">${ICONS.back}</button>
        <button class="btn icon" type="button" data-act="flip" title="Flip board" aria-label="Flip board">${ICONS.flip}</button>
      </div>
    </div>
    <aside class="panel">
      <a class="back" href="#home">← All repertoires</a>
      <div class="panel-head">
        ${sideChip(rep.color)}
        <label class="sr-only" for="rep-name">Repertoire name</label>
        <input id="rep-name" class="title-input" value="${esc(rep.name)}" maxlength="60">
      </div>
      <div id="ed-body"></div>
      <details class="card tools">
        <summary>Add openings, import or export PGN</summary>
        ${pickerHtml('ed', 'Add a named opening')}
        <div class="field">
          <label for="ed-pgn">Paste PGN to add its lines here</label>
          <textarea id="ed-pgn" rows="5" spellcheck="false" placeholder="1. e4 e5 2. Nf3 Nc6 (2... d6) 3. Bb5 *"></textarea>
        </div>
        <div class="row">
          <label class="btn ghost file-btn">Load .pgn file<input type="file" id="ed-file" accept=".pgn,.txt" data-fill="ed-pgn" hidden></label>
          <button class="btn primary" type="button" data-act="ed-import">Add to repertoire</button>
        </div>
        <p class="form-msg" id="ed-msg" role="status"></p>
        <div class="row">
          <button class="btn" type="button" data-act="ed-copy">Copy as PGN</button>
          <button class="btn ghost" type="button" data-act="ed-download">Download .pgn</button>
        </div>
        <textarea id="ed-export" class="export" rows="5" readonly hidden aria-label="Repertoire as PGN"></textarea>
      </details>
    </aside>
  </section>`;
  board = new Board(document.getElementById('board'), { onMove: editorMove });
  board.setOrientation(rep.color);
  editor = { rep, keys: [rep.root], sans: [], lastMoves: [null] };
  updateEditor();
}

function updateEditor() {
  const { rep, keys, sans } = editor;
  const key = keys[keys.length - 1];
  const ply = sans.length;
  const yourTurn = R.sideToMove(key) === rep.color;
  const list = R.edges(rep, key);
  board.setGame(new Chess(R.keyToFen(key)), editor.lastMoves[editor.lastMoves.length - 1]);
  board.setArrows(list.map(([, e]) => arrowOf(e, yourTurn ? 'main' : 'alt')));
  const s = R.stats(rep);

  const items = list.map(([san]) => {
    const pending = ui.pendingRemove === san;
    return `
    <li>
      <button type="button" class="move-chip" data-act="ed-go" data-san="${esc(san)}">${esc(R.formatMove(ply, san))}</button>
      ${pending
        ? `<span class="confirm-inline">Remove it and every move after it?
            <button class="btn danger small" type="button" data-act="ed-remove" data-san="${esc(san)}">Remove</button>
            <button class="btn ghost small" type="button" data-act="ed-keep">Keep</button></span>`
        : `<button class="btn ghost small" type="button" data-act="ed-ask-remove" data-san="${esc(san)}" aria-label="Remove ${esc(san)}">Remove</button>`}
    </li>`;
  }).join('');

  document.getElementById('ed-body').innerHTML = `
    <p class="meta"><span>${plural(s.positions, 'move')}</span><span>${s.due} due</span><span>${s.fresh} new</span></p>
    <div class="block">
      <h3 class="label">Line</h3>
      ${lineHtml(sans, true)}
    </div>
    <div class="block">
      <h3 class="label">${yourTurn ? 'Your move here' : 'Opponent replies here'}</h3>
      ${list.length ? `<ul class="move-list">${items}</ul>` : `<p class="empty">${yourTurn
        ? 'Play the move you want to learn on the board.'
        : 'Play the replies you want to prepare for on the board, or leave this as the end of the line.'}</p>`}
      ${yourTurn && list.length > 1 ? `<p class="hint">You have ${list.length} moves here. Training accepts any of them.</p>` : ''}
      ${list.length ? `<p class="hint">${yourTurn ? 'Play a different move on the board to add an alternative.' : 'Play another reply on the board to add it.'}</p>` : ''}
    </div>`;
}

function editorMove(m) {
  const { rep, keys, sans } = editor;
  const key = keys[keys.length - 1];
  let mv;
  try {
    mv = new Chess(R.keyToFen(key)).move(m);
  } catch {
    return false;
  }
  const { toKey, added } = R.addMove(rep, key, mv);
  if (added) {
    persist();
    toast(`Added ${R.formatMove(sans.length, mv.san)}`);
  }
  keys.push(toKey);
  sans.push(mv.san);
  editor.lastMoves.push([mv.from, mv.to]);
  ui.pendingRemove = null;
  updateEditor();
  return true;
}

function editorGo(san) {
  const { rep, keys, sans } = editor;
  const edge = rep.nodes[keys[keys.length - 1]]?.moves[san];
  if (!edge) return;
  keys.push(edge.to);
  sans.push(san);
  editor.lastMoves.push([edge.uci.slice(0, 2), edge.uci.slice(2, 4)]);
  ui.pendingRemove = null;
  updateEditor();
}

function editorJump(count) {
  editor.keys = editor.keys.slice(0, count + 1);
  editor.sans = editor.sans.slice(0, count);
  editor.lastMoves = editor.lastMoves.slice(0, count + 1);
  ui.pendingRemove = null;
  updateEditor();
}

// ---------------------------------------------------------------- lines

/**
 * The repertoire as a move tree, at a glance: a run of single moves sits on one line and each branch
 * point indents. Your moves are coloured by how well you know them. Capped so big repertoires stay quick.
 */
function treeHtml(rep) {
  let budget = 600;
  const state = (key) => {
    const c = rep.cards[key];
    if (!c || c.state === 'new') return ['new', 'not learned yet'];
    if (c.state === 'review') return ['known', 'known'];
    return ['learning', 'learning'];
  };
  const seen = new Set([rep.root]);
  const chip = (key, san, ply, first) => {
    const mine = R.sideToMove(key) === rep.color;
    const n = Math.floor(ply / 2) + 1;
    const num = ply % 2 === 0 ? `${n}.` : first ? `${n}…` : '';
    if (!mine) return `<span class="mv">${num}${esc(san)}</span>`;
    const [cls, word] = state(key);
    return `<span class="mv mine ${cls}" title="${word}">${num}${esc(san)}<span class="visually-hidden"> (${word})</span></span>`;
  };
  const walk = (key, ply) => {
    let out = '';
    let first = true;
    for (;;) {
      const list = R.edges(rep, key).filter(([, e]) => !seen.has(e.to));
      if (!list.length || budget <= 0) return out + (budget <= 0 && list.length ? ' <span class="mv more">…</span>' : '');
      if (list.length === 1) {
        const [san, e] = list[0];
        budget--;
        out += chip(key, san, ply, first);
        first = false;
        seen.add(e.to);
        key = e.to;
        ply++;
        continue;
      }
      return out + `<ul>${list.map(([san, e]) => {
        budget--;
        seen.add(e.to);
        return `<li>${chip(key, san, ply, true)}${walk(e.to, ply + 1)}</li>`;
      }).join('')}</ul>`;
    }
  };
  const startPly = R.sideToMove(rep.root) === 'b' ? 1 : 0;
  return `<div class="tree">${walk(rep.root, startPly)}</div>`;
}

function renderLines(id) {
  const rep = findRep(id);
  if (!rep) return go('home');
  const { batch, targets } = workFor(rep);
  const activeIds = new Set(batch.active.map((l) => l.id));
  const memorised = batch.all.filter((l) => R.lineStatus(rep, l) === 'memorised').length;
  const label = { memorised: 'Memorised', learning: 'Started', new: 'Not started' };
  app.innerHTML = `
  <section class="home lines-page">
    <a class="back" href="#home">← All repertoires</a>
    <div class="section-head">
      ${sideChip(rep.color)}
      <h1 class="panel-title">${esc(rep.name)}</h1>
      <p class="meta"><span>${plural(batch.all.length, 'line')}</span><span>${memorised} memorised</span></p>
      <p class="hint">Most likely lines first. Training teaches ${BATCH} at a time; practise any line whenever you like.</p>
      ${replyBandHtml()}
    </div>
    <div class="row">
      <button class="btn primary" type="button" data-act="train" data-id="${rep.id}" ${targets.size ? '' : 'disabled'}>${batch.newKeys.size ? `Learn the next ${plural(batch.active.length, 'line')}` : 'Train'}</button>
      <a class="btn" href="#edit-${rep.id}">Edit moves</a>
    </div>
    ${batch.all.length ? `<details class="card tree-box" open>
      <summary><h2 class="label">At a glance</h2></summary>
      <p class="tree-key hint"><span class="mv mine known">known</span> <span class="mv mine learning">learning</span> <span class="mv mine new">not learned yet</span> <span class="mv">their move</span></p>
      ${treeHtml(rep)}
    </details>
    <h2 class="label lines-label">Lines</h2>` : ''}
    ${batch.all.length ? `<ol class="line-list">${batch.all.map((l, i) => {
      const st = activeIds.has(l.id) ? 'active' : R.lineStatus(rep, l);
      const name = R.lineName(rep, l);
      return `
      <li class="line-item">
        <span class="line-no">${i + 1}</span>
        <div class="line-main">
          <p class="line-name">${esc(name || `Line ${i + 1}`)} <span class="chip chip-${st}">${st === 'active' ? 'Learning now' : label[st]}</span>${l.meet != null ? ` <span class="line-meet" title="Share of Lichess games at this level that follow this line">${meetText(l.meet)}</span>` : ''}</p>
          <p class="line-moves">${esc(numbered(l.moves.join(' ')))}</p>
        </div>
        <a class="btn small" href="#practise-${rep.id}-${i}">Practise</a>
      </li>`;
    }).join('')}</ol>` : '<p class="empty">No lines yet. Add moves in the editor.</p>'}
  </section>`;
}

/** Which players' replies set the order: a short line with a choice. */
function replyBandHtml() {
  if (!repliesLoaded()) return '';
  const set = data.settings.replyBand ?? 'auto';
  const auto = bandFor({ ...data, settings: { ...data.settings, replyBand: 'auto' } });
  const r = myRating(data);
  const opts = BANDS.map((b) => `<option value="${b.id}" ${String(set) === String(b.id) ? 'selected' : ''}>${b.name}</option>`).join('');
  return `<p class="reply-band hint"><label for="reply-band">Order by what Lichess players rated</label>
    <select id="reply-band">
      <option value="auto" ${set === 'auto' ? 'selected' : ''}>${BANDS[auto].name} (${r ? 'your level' : 'a guess'})</option>${opts}
      <option value="off" ${set === 'off' ? 'selected' : ''}>any rating: theory order</option>
    </select> play.
    ${set === 'auto' ? (r ? `Your chess.com ${r} is about ${lichessFromChessCom(r)} on Lichess.` : 'Add your chess.com name in My Coach to set this for you.') : ''}</p>`;
}
const meetText = (m) => (m >= 0.095 ? `${Math.round(m * 100)}% of games` : m >= 0.01 ? `${(m * 100).toFixed(1)}% of games` : 'under 1% of games');

// ---------------------------------------------------------------- training

// ------------------------------------------------------------ after a session: keep going

const commonStart = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };

/** Lines you've gone wrong on most (times a position in them was missed), worst first. */
function mistakeLines(rep, n = 5) {
  return R.lines(rep)
    // Still shaky (missed and not yet back on a long gap) counts far more than an old slip since put right.
    .map((l) => ({ l, bad: l.userKeys.reduce((a, k) => { const c = rep.cards[k]; return a + (c && c.lapses ? c.lapses + (c.state !== 'review' || c.interval <= 7 ? 10 : 0) : 0); }, 0) }))
    .filter((x) => x.bad > 0)
    .sort((a, b) => b.bad - a.bad || a.l.order - b.l.order)
    .slice(0, n)
    .map((x) => x.l);
}

/** The next new lines to learn, picking ones that split off earliest from the lines you already know. */
function freshLines(rep, n = BATCH) {
  const all = R.lines(rep);
  // Lines share their first moves, so "new" means a line with moves you haven't seen yet,
  // other than the batch you're already working through.
  const unseen = (l) => l.userKeys.some((k) => !rep.cards[k] || rep.cards[k].state === 'new');
  const current = new Set(R.activeBatch(rep, BATCH).active.filter(unseen).map((l) => l.id));
  const known = all.filter((l) => !unseen(l) || current.has(l.id));
  const pool = all.filter((l) => unseen(l) && !current.has(l.id));
  const out = [];
  while (out.length < n && pool.length) {
    let best = 0;
    let bestSplit = Infinity;
    pool.forEach((c, i) => {
      const split = Math.max(0, ...known.map((k) => commonStart(c.moves, k.moves)));
      if (split < bestSplit) { bestSplit = split; best = i; } // ties keep the more common line
    });
    const [pickLine] = pool.splice(best, 1);
    out.push(pickLine);
    known.push(pickLine);
  }
  return out;
}

/** A handful of lines you've learned, in random order. */
function mixedLines(rep, n = 5) {
  const done = R.lines(rep).filter((l) => R.lineStatus(rep, l) === 'memorised');
  for (let i = done.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [done[i], done[j]] = [done[j], done[i]]; }
  return done.slice(0, n);
}

const EXTRA_NAMES = { fix: 'Fix your mistakes', mix: 'Mixed practice', learn: 'Learn 3 more lines' };

/** The three ways to keep going after a session on one repertoire (only those that apply). */
function keepGoingHtml(rep, withLearn = true) {
  const fix = mistakeLines(rep).length;
  const learn = withLearn ? freshLines(rep).length : 0;
  const mix = mixedLines(rep).length;
  const btns = [
    fix ? `<a class="btn" href="#fix-${rep.id}">Fix your mistakes <span class="muted">(${plural(fix, 'line')})</span></a>` : '',
    learn ? `<a class="btn" href="#learn-${rep.id}">Learn ${learn === BATCH ? `${BATCH} more lines` : `the last ${plural(learn, 'line')}`}</a>` : '',
    mix >= 2 ? `<a class="btn" href="#mix-${rep.id}">Mixed practice <span class="muted">(${plural(mix, 'line')})</span></a>` : '',
  ].filter(Boolean);
  return btns.length ? `<div class="block keep-going"><h3 class="label">Keep going</h3><div class="row">${btns.join('')}</div></div>` : '';
}

function renderTrain(id, practiseIndex = null, extra = null) {
  refreshDaily();
  if (id && !findRep(id)) return go('home');
  let practise = null;
  let learnLines = null;
  if (practiseIndex !== null) {
    const all = R.lines(findRep(id));
    if (!all[practiseIndex]) return go(`lines-${id}`);
    practise = { index: practiseIndex, line: all[practiseIndex], total: all.length };
  } else if (extra === 'fix' || extra === 'mix') {
    const list = extra === 'fix' ? mistakeLines(findRep(id)) : mixedLines(findRep(id));
    if (!list.length) { toast(extra === 'fix' ? 'No mistakes to fix in this repertoire.' : 'Learn a few lines first.'); return go(`train-${id}`); }
    practise = { kind: extra, list, li: 0, index: 0, line: list[0], total: list.length };
  } else if (extra === 'learn') {
    learnLines = freshLines(findRep(id));
    if (!learnLines.length) { toast('You have started every line in this repertoire.'); return go(`train-${id}`); }
  }
  const queue = id ? [id] : data.repertoires.filter(hasWork).map((r) => r.id);
  app.innerHTML = `
  <section class="workspace">
    <div class="board-col"><div id="board" class="board-host"></div></div>
    <aside class="panel" id="train-panel" aria-live="polite"></aside>
  </section>`;
  board = new Board(document.getElementById('board'), {
    canMove: (c) => Boolean(session && session.awaiting && c === session.rep.color),
    onMove: trainMove,
  });
  session = {
    queue, qi: 0, rep: null, key: null, targets: new Set(),
    awaiting: false, intro: false, mistakes: 0, hinted: false, shown: false,
    line: [], lastMove: null, timer: null, emptyLines: 0, graded: 0, done: false,
    status: { title: '', text: '', tone: '' },
    stats: { reviewed: 0, correct: 0, learned: 0, lines: 0 },
    practise, batch: null, newKeys: null, learnLines,
  };
  nextRepertoire();
}

function nextRepertoire() {
  const s = session;
  while (s.qi < s.queue.length && !findRep(s.queue[s.qi])) s.qi++;
  if (s.qi >= s.queue.length) return finish();
  s.rep = findRep(s.queue[s.qi]);
  s.emptyLines = 0;
  if (s.learnLines) {
    // Learn 3 more: these new lines, chosen to be different from the ones you know.
    const newKeys = new Set(s.learnLines.flatMap((l) => l.userKeys.filter((k) => !s.rep.cards[k] || s.rep.cards[k].state === 'new')));
    s.batch = { all: R.lines(s.rep), active: s.learnLines, newKeys };
    s.newKeys = newKeys;
  } else if (!s.practise) {
    // Fix this session's batch of lines so it stays at three until they're memorised.
    s.batch = R.activeBatch(s.rep, BATCH);
    s.newKeys = s.batch.newKeys;
  }
  board.setOrientation(s.rep.color);
  startLine();
}

function startLine() {
  const s = session;
  if (!s) return;
  if (s.practise) {
    s.key = s.rep.root;
    s.line = [];
    s.lastMove = null;
    showTrainPosition();
    step();
    return;
  }
  s.targets = R.computeTargets(s.rep, Date.now(), s.newKeys);
  if (!s.targets.size || s.emptyLines >= 3) {
    s.qi++;
    nextRepertoire();
    return;
  }
  s.key = s.rep.root;
  s.line = [];
  s.lastMove = null;
  s.graded = 0;
  showTrainPosition();
  step();
}

function showTrainPosition() {
  board.marks = {};
  board.setArrows([]);
  board.setGame(new Chess(R.keyToFen(session.key)), session.lastMove);
}

function step() {
  const s = session;
  if (!s || s.done) return;
  const { rep, key } = s;
  const fixed = s.practise && s.practise.line;
  if (fixed) {
    if (s.line.length >= fixed.moves.length || !rep.nodes[key]?.moves[fixed.moves[s.line.length]]) return endPractise();
  } else if (R.countReachable(rep, key, s.targets) === 0) return endLine();

  if (R.sideToMove(key) !== rep.color) {
    const pick = fixed
      ? { san: fixed.moves[s.line.length], edge: rep.nodes[key].moves[fixed.moves[s.line.length]] }
      : R.pickOpponentMove(rep, key, s.targets);
    if (!pick) return endLine();
    s.awaiting = false;
    if (!s.line.length) setStatus('Opponent to move', `You play ${colorName(rep.color)}.`, 'wait');
    s.timer = setTimeout(() => {
      if (session !== s) return;
      s.line.push(pick.san);
      s.lastMove = [pick.edge.uci.slice(0, 2), pick.edge.uci.slice(2, 4)];
      s.key = pick.edge.to;
      showTrainPosition();
      step();
    }, s.line.length ? REPLY_DELAY : 450); // quick reply mid-line; a short pause at the start of a line
    return;
  }

  const moves = expectedMoves();
  if (!moves.length) return endLine();
  const card = rep.cards[key];
  s.intro = !card || card.state === 'new';
  s.mistakes = 0;
  s.hinted = false;
  s.shown = false;
  s.awaiting = true;
  if (s.intro) {
    board.setArrows(moves.map(([, e]) => arrowOf(e, 'learn')));
    const names = moves.map(([san]) => R.formatMove(s.line.length, san)).join(' or ');
    if (!s.editingNote) s.why = { ply: s.line.length, san: moves[0][0], key: s.key };
    setStatus('New move', `Your repertoire plays ${names} here. Play it on the board.`, 'new');
  } else {
    setStatus('Your move', `What do you play here as ${colorName(rep.color)}?`, 'ask');
  }
}

/** Your moves accepted here: the line's move when practising, otherwise any repertoire move. */
function expectedMoves() {
  const s = session;
  const all = R.edges(s.rep, s.key);
  if (!s.practise) return all;
  const san = s.practise.line.moves[s.line.length];
  return all.filter(([m]) => m === san);
}

function trainMove(m) {
  const s = session;
  if (!s || !s.awaiting) return false;
  let mv;
  try {
    mv = new Chess(R.keyToFen(s.key)).move(m);
  } catch {
    return false;
  }
  const expected = expectedMoves();
  const edge = expected.find(([san]) => san === mv.san)?.[1];
  if (!edge && s.rep.nodes[s.key]?.moves[mv.san]) {
    setStatus(`${mv.san} is also in your repertoire`, `This line continues with ${expected.map(([san]) => san).join(' or ')}.`, 'ask');
    return false;
  }
  if (!edge) {
    s.mistakes++;
    board.mark(mv.to, 'bad', 700);
    if (s.intro) setStatus('Follow the arrow', `${mv.san} isn't the move in your repertoire. Play the arrowed move.`, 'bad');
    else if (s.mistakes >= 2) revealAnswer();
    else setStatus(`${mv.san} isn't in your repertoire`, 'Try again, or take a hint.', 'bad');
    return false;
  }

  const now = Date.now();
  const key = s.key;
  logActivity(data, `train:${s.rep.id}`, 'train:any');
  // Fix your mistakes and Mixed practice count every position you've learned, due or not.
  const wasTarget = s.practise ? isDue(s.rep.cards[key], now) || Boolean(s.practise.kind && s.rep.cards[key] && s.rep.cards[key].state !== 'new') : s.targets.has(key);
  let title = 'Correct';
  let tone = 'good';
  if (s.intro) {
    s.rep.cards[key] = introduce(s.rep.cards[key], now);
    data.daily.newSeen++;
    s.stats.learned++;
    title = 'Learned';
    if (wasTarget) s.graded++;
  } else {
    const grade = s.mistakes || s.shown ? 'again' : s.hinted ? 'hard' : 'good';
    if (wasTarget || grade === 'again') {
      s.rep.cards[key] = schedule(s.rep.cards[key], grade, now);
      s.stats.reviewed++;
      if (grade === 'good') s.stats.correct++;
      if (wasTarget) s.graded++;
    }
    if (grade === 'hard') { title = 'Correct, with a hint'; tone = 'ok'; }
    if (grade === 'again') { title = "You'll see this one again soon"; tone = 'ok'; }
  }
  s.targets.delete(key);
  persist();

  s.awaiting = false;
  if (!s.editingNote) s.why = { ply: s.line.length, san: mv.san, key };
  s.line.push(mv.san);
  s.lastMove = [mv.from, mv.to];
  s.key = edge.to;
  showTrainPosition();
  board.mark(mv.to, 'good', 600);
  setStatus(title, R.formatMove(s.line.length - 1, mv.san), tone);
  s.timer = setTimeout(() => { if (session === s) step(); }, 0);
  return true;
}

function revealAnswer() {
  const s = session;
  if (!s || !s.awaiting) return;
  s.shown = true;
  const moves = expectedMoves();
  board.setArrows(moves.map(([, e]) => arrowOf(e, 'answer')));
  const names = moves.map(([san]) => R.formatMove(s.line.length, san)).join(' or ');
  // Plain reasons for the repertoire move, once the answer is shown (never before).
  const why = moves.length === 1 ? plainReasons(R.keyToFen(s.key), moves[0][1].uci) : [];
  setStatus('Here is your move', `Your repertoire plays ${names}. Play it to continue.${why.length ? ` It helps because: ${why.map((t) => t.charAt(0).toLowerCase() + t.slice(1)).join('; ')}.` : ''}`, 'bad');
}

function giveHint() {
  const s = session;
  if (!s || !s.awaiting) return;
  s.hinted = true;
  for (const [, e] of expectedMoves()) board.mark(e.uci.slice(0, 2), 'hint');
  setStatus('Hint', 'Move the highlighted piece.', 'ask');
}

function endLine() {
  const s = session;
  if (!s) return;
  s.awaiting = false;
  s.stats.lines++;
  s.emptyLines = s.graded ? 0 : s.emptyLines + 1;
  if (s.graded) play('success');
  setStatus('Line complete', 'Next line coming up.', 'done');
  s.timer = setTimeout(() => { if (session === s) startLine(); }, 900);
}

function endPractise() {
  const s = session;
  if (!s) return;
  s.awaiting = false;
  const p = s.practise;
  if (p.kind && p.li + 1 < p.list.length) {
    // On to the next line in the set.
    s.stats.lines++;
    play('success');
    setStatus('Line complete', 'Next line coming up.', 'done');
    s.timer = setTimeout(() => {
      if (session !== s) return;
      p.li++;
      p.index = p.li;
      p.line = p.list[p.li];
      startLine();
    }, 900);
    return;
  }
  s.done = true;
  board.setArrows([]);
  play('success');
  renderTrainPanel();
}

function finish() {
  const s = session;
  if (!s) return;
  s.done = true;
  s.awaiting = false;
  clearTimeout(s.timer);
  board.setArrows([]);
  renderTrainPanel();
}

function setStatus(title, text, tone) {
  session.status = { title, text, tone };
  renderTrainPanel();
}

function renderTrainPanel() {
  const s = session;
  const panel = document.getElementById('train-panel');
  if (!s || !panel) return;
  // Keep a note being typed (and the cursor in it) when the panel redraws after a move.
  const draftEl = document.getElementById('note-text');
  const draft = draftEl ? { value: draftEl.value, focus: document.activeElement === draftEl, pos: draftEl.selectionStart } : null;
  requestAnimationFrame(() => {
    const t = document.getElementById('note-text');
    if (!t || !draft) return;
    t.value = draft.value;
    if (draft.focus) { t.focus(); t.setSelectionRange(draft.pos, draft.pos); }
  });
  const st = s.stats;
  const acc = st.reviewed ? `${Math.round((st.correct / st.reviewed) * 100)}%` : '–';
  const statsHtml = `
    <dl class="stats">
      ${s.done || s.practise ? '' : `<div><dt>Left</dt><dd>${s.rep ? R.computeTargets(s.rep, Date.now(), s.newKeys).size : 0}</dd></div>`}
      <div><dt>Reviewed</dt><dd>${st.reviewed}</dd></div>
      <div><dt>Accuracy</dt><dd>${acc}</dd></div>
      <div><dt>Learned</dt><dd>${st.learned}</dd></div>
    </dl>`;

  if (s.done && s.practise && !s.practise.kind) {
    const { index, line, total } = s.practise;
    const name = R.lineName(s.rep, line);
    panel.innerHTML = `
      <a class="back" href="#lines-${s.rep.id}">← All lines</a>
      <p class="eyebrow">Line ${index + 1} of ${total} · complete</p>
      <h1 class="panel-title">${esc(name || s.rep.name)}</h1>
      <p class="line">${esc(numbered(line.moves.join(' ')))}</p>
      ${statsHtml}
      <div class="dock">
        <div class="row dock-actions">
          <button class="btn" type="button" data-act="practise-again">Again</button>
          ${index + 1 < total ? `<a class="btn primary" href="#practise-${s.rep.id}-${index + 1}">Next line →</a>` : ''}
          <a class="btn ghost" href="#lines-${s.rep.id}">All lines</a>
        </div>
      </div>`;
    return;
  }

  if (s.done) {
    const next = Math.min(Infinity, ...data.repertoires.map((r) => R.stats(r).nextDue));
    const didSomething = st.reviewed + st.learned > 0;
    const single = s.queue.length === 1 ? s.queue[0] : null;
    const pool = single ? [findRep(single)].filter(Boolean) : data.repertoires;
    const moreLeft = pool.reduce((a, r) => a + R.activeBatch(r, BATCH).newKeys.size, 0);
    const sessionLines = s.practise ? s.practise.list : s.batch ? s.batch.active : [];
    const batchList = single && sessionLines.length ? `
      <div class="block">
        <h3 class="label">This session's lines</h3>
        <ol class="line-list compact">${sessionLines.map((l) => {
          const st = R.lineStatus(s.rep, l);
          return `<li><span class="chip chip-${st}">${st === 'memorised' ? 'Memorised' : 'Still learning'}</span> ${esc(R.lineName(s.rep, l) || numbered(l.moves.slice(0, 6).join(' ')))}</li>`;
        }).join('')}</ol>
      </div>` : '';
    panel.innerHTML = `
      <a class="back" href="#home">← All repertoires</a>
      <p class="eyebrow">${s.practise ? `${EXTRA_NAMES[s.practise.kind]} · complete` : 'Session complete'}</p>
      <h1 class="panel-title">${didSomething ? 'Done for now' : 'Nothing to train'}</h1>
      ${statsHtml}
      ${batchList}
      <p class="hint">${Number.isFinite(next) ? `Next review ${esc(when(next))}.` : 'Add more moves to keep training.'}</p>
      ${single && findRep(single) ? keepGoingHtml(findRep(single), !moreLeft) : ''}
      <div class="row">
        ${moreLeft ? `<button class="btn primary" type="button" data-act="train" data-id="${single || ''}" ${single ? '' : 'data-all="1"'}>Next ${BATCH} lines</button>` : ''}
        ${single ? `<a class="btn" href="#lines-${single}">All lines</a>` : ''}
        <a class="btn ${moreLeft ? '' : 'primary'}" href="#home">Back to repertoires</a>
      </div>`;
    return;
  }

  const canHelp = s.awaiting && !s.intro && !s.shown;
  const p = s.practise;
  const head = p
    ? `<a class="back" href="#lines-${s.rep.id}">← All lines</a>
       <div class="panel-head"><p class="eyebrow">${p.kind ? `${EXTRA_NAMES[p.kind]} · line ${p.li + 1} of ${p.total}` : `Practising line ${p.index + 1} of ${p.total}`}</p><h2 class="panel-title">${esc(R.lineName(s.rep, p.line) || s.rep.name)}</h2></div>`
    : `<a class="back" href="#home">← All repertoires</a>
       <div class="panel-head">${sideChip(s.rep.color)}<h2 class="panel-title">${esc(s.rep.name)}</h2>
       ${s.batch && s.batch.active.length ? `<p class="hint">Memorising ${plural(s.batch.active.length, 'line')}: ${s.batch.active.map((l) => esc(R.lineName(s.rep, l) || numbered(l.moves.slice(0, 4).join(' ')))).join(' · ')}</p>` : ''}</div>`;
  panel.innerHTML = `
    ${head}
    <div class="dock">
      <div class="status tone-${s.status.tone}">
        <p class="status-title">${esc(s.status.title)}</p>
        <p class="status-text">${esc(s.status.text)}</p>
      </div>
      <div class="row dock-actions">
        <button class="btn" type="button" data-act="hint" ${canHelp && !s.hinted ? '' : 'disabled'}>Hint</button>
        <button class="btn" type="button" data-act="reveal" ${canHelp ? '' : 'disabled'}>Show move</button>
        ${s.why ? '<button class="btn why-btn" type="button" data-act="why-show">Why?</button>' : ''}
        <button class="btn ghost" type="button" data-act="end">End</button>
      </div>
    </div>
    ${whyHtml(s)}
    ${statsHtml}
    <div class="block">
      <h3 class="label">This line</h3>
      ${trainLineHtml(s)}
      ${s.line.length ? '<p class="hint">Tap a move to see why it makes sense.</p>' : ''}
    </div>`;
}

/** The moves so far, each one tappable to show its reason. */
function trainLineHtml(s) {
  if (!s.line.length) return '<p class="empty">Starting position</p>';
  return `<p class="line">${s.line.map((san, i) => `${i % 2 === 0 ? `<span class="num">${i / 2 + 1}.</span>` : ''}<button type="button" class="ply${s.why && s.why.ply === i ? ' current' : ''}" data-act="why-ply" data-idx="${i}">${esc(san)}</button>`).join(' ')}</p>`;
}

/** The position before ply i of the current line, and the move before it. */
function linePosition(s, ply) {
  const c = new Chess(R.keyToFen(s.rep.root));
  let prev = null;
  for (let i = 0; i < ply; i++) prev = c.move(s.line[i]);
  return { fen: c.fen(), prev };
}

/** "Why this move?": your own note, a written note, then the reason worked out from the position. */
function whyHtml(s) {
  const w = s.why;
  if (!w) return '';
  // A new move being taught isn't on the line yet, so its position is the current one.
  const { fen, prev } = w.ply < s.line.length ? linePosition(s, w.ply) : { fen: R.keyToFen(s.key), prev: null };
  const mine = R.sideToMove(w.key) === s.rep.color;
  const t = whyText(s.rep, w.key, w.san, { fen, prev, mine });
  const move = R.formatMove(w.ply, w.san);
  const editor = s.editingNote ? `
      <form class="note-form" data-ply="${w.ply}">
        <label class="visually-hidden" for="note-text">My note on ${esc(move)}</label>
        <textarea id="note-text" name="note" rows="3" maxlength="500" placeholder="Why do you play this? In your own words.">${esc(t.own)}</textarea>
        <div class="row"><button class="btn small primary" type="submit">Save note</button><button class="btn small ghost" type="button" data-act="note-cancel">Cancel</button>${t.own ? '<button class="btn small ghost" type="button" data-act="note-delete">Delete note</button>' : ''}</div>
      </form>` : `<button class="linklike" type="button" data-act="note-edit">${t.own ? 'Edit my note' : 'Add my own note'}</button>`;
  return `
    <div class="block why-box">
      <h3 class="why-title">Why ${esc(move)}?</h3>
      ${t.own ? `<p class="why-own"><strong>My note:</strong> ${esc(t.own)}</p>` : ''}
      ${t.note ? `<p class="why-note">${esc(t.note)}</p>` : ''}
      ${t.auto ? `<p class="${t.note || t.own ? 'why-auto hint' : 'why-note'}">${t.note || t.own ? 'On the board: ' : ''}${esc(t.auto)}</p>` : ''}
      ${editor}
    </div>`;
}

// ---------------------------------------------------------------- events

const actions = {
  'why-ply': (el) => {
    const s = session;
    if (!s) return;
    const i = Number(el.dataset.idx);
    const { fen } = linePosition(s, i);
    s.why = { ply: i, san: s.line[i], key: R.posKey(fen) };
    s.editingNote = false;
    renderTrainPanel();
  },
  'why-show': () => { const w = document.querySelector('.why-box'); if (w) { w.scrollIntoView({ behavior: 'smooth', block: 'center' }); w.classList.add('flash'); setTimeout(() => w.classList.remove('flash'), 900); } },
  'note-edit': () => { if (session) { session.editingNote = true; renderTrainPanel(); document.getElementById('note-text')?.focus(); } },
  'note-cancel': () => { if (session) { session.editingNote = false; renderTrainPanel(); } },
  'note-delete': () => {
    const s = session;
    if (!s || !s.why) return;
    if (s.rep.notes) delete s.rep.notes[`${s.why.key}|${s.why.san}`];
    s.editingNote = false;
    persist();
    renderTrainPanel();
  },
  'train-all': () => go('train-all'),
  train: (el) => go(el.dataset.all ? 'train-all' : `train-${el.dataset.id}`),
  'ask-delete': (el) => { ui.pendingDelete = el.dataset.id; renderHome(); },
  delete: (el) => {
    const rep = findRep(el.dataset.id);
    data.repertoires = data.repertoires.filter((r) => r.id !== el.dataset.id);
    ui.pendingDelete = null;
    persist();
    renderHome();
    if (rep) toast(`Deleted ${rep.name}`);
  },
  cancel: () => { ui.pendingDelete = null; ui.pendingRestore = null; renderHome(); },
  backup: () => {
    download(`book-moves-backup-${dayKey(Date.now())}.json`, JSON.stringify(data, null, 1), 'application/json');
    backupAsked();
    document.querySelector('.backup-ask')?.remove();
  },
  // Send the backup through the phone's share menu (AirDrop, WhatsApp, email, Drive). Sent as a .txt file,
  // because phones won't share .json files; Restore backup reads either. Computers without a share menu download it.
  'send-device': async () => {
    const name = `book-moves-backup-${dayKey(Date.now())}.txt`;
    const file = new File([JSON.stringify(data)], name, { type: 'text/plain' });
    const done = (msg) => { backupAsked(); document.querySelector('.backup-ask')?.remove(); toast(msg); };
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Book Moves backup', text: 'My Book Moves backup. On the other device: open Book Moves, then Repertoires, Backup, Restore backup.' });
        done('Sent. On the other device, open Book Moves and use Restore backup.');
      } catch (err) {
        if (err && err.name === 'AbortError') return; // closed the share menu
        download(name, JSON.stringify(data), 'text/plain');
        done('Saved the backup file instead. Move it to your other device, then use Restore backup there.');
      }
      return;
    }
    download(name, JSON.stringify(data), 'text/plain');
    done('Backup file saved. Email it to yourself or put it on a USB or cloud drive, then use Restore backup on the other device.');
  },
  'quick-next': () => {
    const q = quickState();
    if (!q || !q.steps[q.i + 1]) return;
    q.i++;
    if (q.steps[q.i].out) {
      sessionStorage.removeItem(QUICK_KEY);
      window.open(q.steps[q.i].href, '_blank', 'noopener');
      updateQuick();
      return;
    }
    sessionStorage.setItem(QUICK_KEY, JSON.stringify(q));
    location.hash = q.steps[q.i].href;
    updateQuick();
  },
  'quick-end': (el) => {
    try { sessionStorage.removeItem(QUICK_KEY); } catch { /* fine */ }
    updateQuick();
    if (el && el.tagName === 'A') return; // the link opens chess.com
    if (!location.hash.startsWith('#coach')) go('coach');
  },
  install: async () => {
    if (!installEvent) return;
    installEvent.prompt();
    try { await installEvent.userChoice; } catch { /* closed */ }
    installEvent = null;
    document.querySelectorAll('.install-box').forEach((el) => { el.outerHTML = installHtml(); });
  },
  'league-share': async () => {
    const text = `My Book Moves league code: ${leagueCode()}\nAdd it under Your progress → Mates league: ${location.origin}${location.pathname}#league`;
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(text);
      toast('Copied. Paste it to your mates.');
    } catch (err) { if (!err || err.name !== 'AbortError') toast("Sharing isn't available here."); }
  },
  'league-remove': (el) => {
    const L = (data.league ||= { name: '', friends: {} });
    delete (L.friends || {})[el.dataset.name];
    persist();
    renderLeague();
  },
  'month-prev': () => { setMonthBack(monthReport(data).back + 1); document.getElementById('month-card').outerHTML = monthCardHtml(data); },
  'month-next': () => { setMonthBack(monthReport(data).back - 1); document.getElementById('month-card').outerHTML = monthCardHtml(data); },
  'share-month': async () => {
    const text = monthText(data);
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(text);
      toast('Copied. Paste it into a message to your mates.');
    } catch (err) { if (!err || err.name !== 'AbortError') toast("Sharing isn't available here."); }
  },
  'print-month': () => {
    document.body.classList.add('print-month');
    const done = () => { document.body.classList.remove('print-month'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 1000);
  },
  'share-week': async () => {
    const { text } = weekReport(data);
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(text);
      toast('Copied. Paste it into a message to your mates.');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      toast('Sharing isn\'t available here.');
    }
  },
  'backup-later': () => { backupAsked(); document.querySelector('.backup-ask')?.remove(); },
  'restore-merge': () => {
    data = mergeData(data, ui.pendingRestore);
    ui.pendingRestore = null;
    backupAsked();
    persist();
    renderHome();
    toast('Combined. Everything from both devices is here.');
  },

  restore: () => {
    data = ui.pendingRestore;
    ui.pendingRestore = null;
    backupAsked();
    persist();
    renderHome();
    toast('Backup restored');
  },

  flip: () => board && board.flip(),
  'ed-start': () => editorJump(0),
  'ed-back': () => editorJump(Math.max(0, editor.sans.length - 1)),
  'ed-jump': (el) => editorJump(Number(el.dataset.idx) + 1),
  'ed-go': (el) => editorGo(el.dataset.san),
  'ed-ask-remove': (el) => { ui.pendingRemove = el.dataset.san; updateEditor(); },
  'ed-keep': () => { ui.pendingRemove = null; updateEditor(); },
  'ed-remove': (el) => {
    const key = editor.keys[editor.keys.length - 1];
    R.removeMove(editor.rep, key, el.dataset.san);
    ui.pendingRemove = null;
    persist();
    updateEditor();
    toast(`Removed ${el.dataset.san}`);
  },
  'ed-import': () => {
    const text = document.getElementById('ed-pgn').value;
    const msg = document.getElementById('ed-msg');
    if (!text.trim()) {
      msg.textContent = 'Paste some PGN first, or load a .pgn file.';
      return;
    }
    const res = importPgn(editor.rep, text);
    persist();
    msg.textContent = importSummary(res);
    if (res.added) document.getElementById('ed-pgn').value = '';
    updateEditor();
  },
  'ed-copy': () => {
    const pgn = exportPgn(editor.rep);
    const fallback = () => {
      const box = document.getElementById('ed-export');
      box.hidden = false;
      box.value = pgn;
      box.focus();
      box.select();
      document.getElementById('ed-msg').textContent = "Copying isn't available here, so the PGN is shown below. Select it and copy.";
    };
    try {
      navigator.clipboard.writeText(pgn).then(() => toast('PGN copied'), fallback);
    } catch {
      fallback();
    }
  },
  'ed-download': () => download(`${editor.rep.name.replace(/[^\w-]+/g, '-') || 'repertoire'}.pgn`, exportPgn(editor.rep), 'application/x-chess-pgn'),

  'practise-again': () => route(),
  hint: () => giveHint(),
  reveal: () => revealAnswer(),
  end: () => finish(),

  'op-pick': (el) => pickOpening(el.dataset.target, Number(el.dataset.idx)),
  'custom-add': (el) => addCustom(el.dataset.id),
  'preset-add': (el) => {
    el.disabled = true;
    addPreset(el.dataset.id);
  },
};

// ---------------------------------------------------------------- opening library

const picker = { list: null, results: {}, timer: null };

function pickerHtml(target, label) {
  return `
  <div class="field picker">
    <label for="${target}-op">${label}</label>
    <input id="${target}-op" class="op-search" type="search" data-target="${target}" autocomplete="off" spellcheck="false"
      placeholder="Caro-Kann Advance, B12 or 1. e4 c6 2. d4">
    <div class="op-results" id="${target}-op-results"></div>
  </div>`;
}

async function updatePicker(target) {
  const input = document.getElementById(`${target}-op`);
  const box = document.getElementById(`${target}-op-results`);
  if (!input || !box) return;
  if (!picker.list) {
    box.innerHTML = '<p class="hint">Loading openings…</p>';
    try {
      picker.list = await loadOpenings();
    } catch {
      box.innerHTML = "<p class=\"hint\">The opening library couldn't be loaded. Check your connection, then click the search box again.</p>";
      return;
    }
  }
  const { results, total, popular } = searchOpenings(picker.list, input.value);
  picker.results[target] = results;
  if (!results.length) {
    box.innerHTML = '<p class="hint">No openings match. Try fewer words, an ECO code like B12, or moves like 1. e4 c6.</p>';
    return;
  }
  box.innerHTML = `
    ${popular ? '<p class="label">Popular openings · type to search all 3,865</p>' : ''}
    <ul class="op-list">${results.map((o, i) => `
      <li><button type="button" class="op-item" data-act="op-pick" data-target="${target}" data-idx="${i}">
        <span class="op-name">${esc(o.name)}</span><span class="op-eco">${esc(o.eco)}</span>
        <span class="op-moves">${esc(numbered(o.moves))}</span>
      </button></li>`).join('')}
    </ul>
    ${total > results.length ? `<p class="hint">Showing ${results.length} of ${total}. Keep typing to narrow it down.</p>` : ''}`;
}

function pickOpening(target, idx) {
  const o = picker.results[target]?.[idx];
  if (!o) return;
  const pgn = `${numbered(o.moves)} *`;
  const box = document.getElementById(`${target}-op-results`);
  document.getElementById(`${target}-op`).value = '';
  let note;
  if (target === 'nr') {
    const name = document.getElementById('nr-name');
    if (!name.value.trim() || name.dataset.auto === '1') {
      name.value = o.name;
      name.dataset.auto = '1';
    }
    document.getElementById('nr-pgn').value = pgn;
    const side = guessColor(o.name);
    document.getElementById(side === 'b' ? 'nr-black' : 'nr-white').checked = true;
    note = `Moves added below, playing as ${colorName(side)}. Change the side if that's wrong, then press Create.`;
  } else {
    const ta = document.getElementById('ed-pgn');
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n${pgn}` : pgn;
    note = 'Moves added to the PGN box. Pick more, then press Add to repertoire.';
  }
  box.innerHTML = `<p class="picked"><strong>${esc(o.name)}</strong> <span class="op-eco">${esc(o.eco)}</span><br>${esc(note)}</p>`;
}

app.addEventListener('focusin', (e) => {
  const el = e.target;
  if (el.classList && el.classList.contains('op-search')) {
    const box = document.getElementById(`${el.dataset.target}-op-results`);
    if (box && !box.querySelector('.op-list')) updatePicker(el.dataset.target);
  }
});

app.addEventListener('input', (e) => {
  const el = e.target;
  if (el.id === 'nr-name') el.dataset.auto = '0';
  if (el.classList && el.classList.contains('op-search')) {
    clearTimeout(picker.timer);
    picker.timer = setTimeout(() => updatePicker(el.dataset.target), 120);
  }
});

function importSummary(res) {
  const parts = [];
  if (res.added) parts.push(`Added ${plural(res.added, 'new move')}.`);
  else if (res.games) parts.push('Those moves were already in this repertoire.');
  else parts.push("No moves found. Check the text is in PGN format, like 1. e4 e5 2. Nf3.");
  if (res.skipped) parts.push(`Skipped ${plural(res.skipped, 'game')} that start from a custom position.`);
  return [...parts, ...res.errors].join(' ');
}

app.addEventListener('click', (e) => {
  // A day on the streak calendar: say what was done (the hover title doesn't show on phones).
  const day = e.target.closest('.cal-grid .cal-cell[title]');
  if (day) { toast(day.title); return; }
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.act];
  if (fn) fn(el);
});

document.getElementById('quick-bar')?.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && actions[el.dataset.act]) actions[el.dataset.act](el);
});

app.addEventListener('submit', (e) => {
  if (e.target.id === 'look-form') {
    e.preventDefault();
    const fen = String(new FormData(e.target).get('fen') || '').trim();
    const msg = e.target.querySelector('.form-msg');
    try { new Chess(fen); } catch { msg.textContent = "That isn't a FEN this site can read. On chess.com: open the position, Share, then copy the FEN."; return; }
    location.hash = lookHref(fen);
    return;
  }
  if (e.target.classList.contains('note-form')) {
    e.preventDefault();
    const s = session;
    if (!s || !s.why) return;
    const text = String(new FormData(e.target).get('note') || '').trim().slice(0, 500);
    s.rep.notes ||= {};
    if (text) s.rep.notes[`${s.why.key}|${s.why.san}`] = text; else delete s.rep.notes[`${s.why.key}|${s.why.san}`];
    s.editingNote = false;
    persist();
    toast(text ? 'Note saved. It shows each time this move comes up.' : 'Note removed.');
    renderTrainPanel();
    return;
  }
  if (e.target.id === 'league-name' || e.target.id === 'league-add') {
    e.preventDefault();
    const L = (data.league ||= { name: '', friends: {} });
    L.friends ||= {};
    const f = new FormData(e.target);
    if (e.target.id === 'league-name') { L.name = String(f.get('nick') || '').trim().slice(0, 24); persist(); renderLeague('Saved.'); return; }
    const codes = readCodes(f.get('codes'));
    const mine = L.name || 'Me';
    let added = 0;
    for (const c of codes) {
      if (c.n === mine) continue;
      const prev = L.friends[c.n];
      if (!prev || prev.w <= c.w) { L.friends[c.n] = c; added++; }
    }
    persist();
    renderLeague(codes.length ? (added ? `Added ${plural(added, 'code')}.` : 'Those codes were already in, or older than the ones you have.') : "That doesn't look like a league code. It starts with BM1.");
    return;
  }
  if (e.target.id !== 'new-rep-form') return;
  e.preventDefault();
  const form = new FormData(e.target);
  const name = String(form.get('name') || '').trim();
  if (!name) return;
  const rep = R.createRepertoire({ name, color: form.get('color') === 'b' ? 'b' : 'w' });
  const pgn = String(form.get('pgn') || '');
  let note = `Created ${name}`;
  if (pgn.trim()) {
    const res = importPgn(rep, pgn);
    note = res.added ? `Created ${name} with ${plural(R.stats(rep).positions, 'move')} to learn` : `Created ${name}. No moves found in the PGN.`;
  }
  data.repertoires.push(rep);
  persist();
  toast(note);
  go(`edit-${rep.id}`);
});

app.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.id === 'reply-band') {
    data.settings.replyBand = el.value;
    persist();
    applyBand(bandFor(data));
    route();
    return;
  }
  if (el.id === 'rep-name' && editor) {
    const name = el.value.trim();
    if (name) {
      editor.rep.name = name;
      persist();
      toast('Name saved');
    } else el.value = editor.rep.name;
    return;
  }
  if (el.type === 'file' && el.files && el.files[0]) {
    const file = el.files[0];
    const text = await file.text();
    el.value = '';
    if (el.dataset.fill) {
      document.getElementById(el.dataset.fill).value = text;
      return;
    }
    if (el.id === 'restore-file') {
      const msg = document.getElementById('backup-msg');
      try {
        ui.pendingRestore = normalize(JSON.parse(text));
        renderHome();
      } catch (err) {
        msg.textContent = err instanceof SyntaxError ? "That file isn't valid JSON, so it can't be a backup." : err.message;
      }
    }
  }
});

document.addEventListener('keydown', (e) => {
  if (!editor || e.target.closest('input, textarea')) return;
  if (e.key === 'ArrowLeft') editorJump(Math.max(0, editor.sans.length - 1));
  if (e.key === 'Home') editorJump(0);
});

// ---------------------------------------------------------------- mates league

// No server: each player shares a short code with their week's numbers, and pastes in their mates' codes.
// A code is "BM1." and base64url JSON { n: nickname, w: day made, d: days trained, p: puzzles, f: first-try %, r: rating, c: rating change }.
function leagueCode() {
  const { numbers: x } = weekReport(data);
  const o = { n: (data.league || {}).name || 'Me', w: dayKey(Date.now()), d: x.trained, p: x.p, f: x.first === null ? null : Math.round(x.first * 100), r: x.rating, c: x.change };
  return `BM1.${btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

function readCodes(text) {
  const out = [];
  for (const m of String(text).matchAll(/BM1\.([A-Za-z0-9_-]+)/g)) {
    try {
      const o = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')))));
      if (typeof o.n === 'string' && o.n.trim() && /^\d{4}-\d{2}-\d{2}$/.test(o.w) && Number.isFinite(o.d) && Number.isFinite(o.p)) {
        out.push({ n: o.n.trim().slice(0, 24), w: o.w, d: Math.max(0, Math.min(7, o.d)), p: Math.max(0, Math.min(5000, o.p)), f: Number.isFinite(o.f) ? o.f : null, r: Number.isFinite(o.r) ? o.r : null, c: Number.isFinite(o.c) ? o.c : null });
      }
    } catch { /* not a code */ }
  }
  return out;
}

function renderLeague(msg = '') {
  const L = (data.league ||= { name: '', friends: {} });
  const me = readCodes(leagueCode())[0];
  me.me = true;
  const rows = [me, ...Object.values(L.friends || {})].sort((a, b) => b.d - a.d || b.p - a.p);
  const old = (r) => !r.me && (Date.now() - new Date(`${r.w}T12:00:00`)) / 864e5 > 7;
  const fmtC = (c) => (c === null || c === undefined ? '–' : `${c > 0 ? '+' : ''}${c}`);
  app.innerHTML = `
  <section class="home league">
    <a class="back" href="#progress">← Your progress</a>
    <div class="section-head">
      <h1 class="panel-title">Mates league</h1>
      <p class="sub">Who trained most this week? Share your code with your mates and paste theirs in. No accounts: the codes hold just your week's numbers and a nickname.</p>
    </div>
    <div class="card">
      <table class="league-table">
        <thead><tr><th scope="col">#</th><th scope="col">Name</th><th scope="col">Days</th><th scope="col">Puzzles</th><th scope="col">First try</th><th scope="col">Rating</th><th scope="col"><span class="visually-hidden">Remove</span></th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr class="${r.me ? 'me' : ''} ${old(r) ? 'old' : ''}">
          <td>${i + 1}</td><td>${esc(r.n)}${r.me ? ' <span class="hint">(you)</span>' : old(r) ? ` <span class="hint">(from ${esc(new Date(`${r.w}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))})</span>` : ''}</td>
          <td><strong>${r.d}</strong>/7</td><td>${r.p}</td><td>${r.f === null ? '–' : `${r.f}%`}</td><td>${fmtC(r.c)}</td>
          <td>${r.me ? '' : `<button class="btn small ghost" type="button" data-act="league-remove" data-name="${esc(r.n)}" aria-label="Remove ${esc(r.n)}">✕</button>`}</td></tr>`).join('')}</tbody>
      </table>
      ${rows.length === 1 ? '<p class="hint">Just you so far. Share your code, and ask your mates to share theirs.</p>' : '<p class="hint">Days trained this week first, then puzzles. Codes older than a week are greyed out until your mate sends a new one.</p>'}
    </div>
    <div class="pg-grid">
      <div class="card">
        <h2 class="label">Your code</h2>
        <form id="league-name" class="row"><label class="visually-hidden" for="league-nick">Your nickname</label>
          <input id="league-nick" name="nick" maxlength="24" placeholder="Your nickname" value="${esc(L.name || '')}"><button class="btn small" type="submit">Save</button></form>
        <p class="hint">Use a nickname your mates will know. It's in the code you share.</p>
        <div class="row"><button class="btn primary" type="button" data-act="league-share">Share my code</button></div>
      </div>
      <div class="card">
        <h2 class="label">Add a mate's code</h2>
        <form id="league-add"><label class="visually-hidden" for="league-paste">Paste a code</label>
          <textarea id="league-paste" name="codes" rows="3" placeholder="Paste the message or code (starts with BM1.)"></textarea>
          <div class="row"><button class="btn" type="submit">Add</button></div></form>
        <p class="form-msg" role="status">${esc(msg)}</p>
      </div>
    </div>
  </section>`;
}

function renderProgress() {
  app.innerHTML = `<section class="home"><a class="back" href="#coach">← My Coach</a>${progressHtml(data, esc)}</section>`;
}

/** The backup reminder: weekly, or after 50 puzzles, on the Repertoires, Tactics and Coach pages. */
function backupCard() {
  const why = backupReason(data);
  if (!why) return '';
  const lead = why.kind === 'puzzles'
    ? `You've solved ${why.solved} puzzles since ${why.never ? 'you started' : 'your last backup'}.`
    : why.never ? "You haven't saved a backup yet." : "It's been a week since your last backup.";
  return `
    <div class="card backup-ask" role="note">
      <p><strong>${lead}</strong> Your openings, progress and puzzles are saved only in this browser. Clearing it or changing phones would lose them, so keep a backup file.</p>
      <div class="row"><button class="btn primary" type="button" data-act="backup">Save a backup file</button><button class="btn" type="button" data-act="send-device">Send to my other device</button><button class="btn ghost" type="button" data-act="backup-later">Not now</button></div>
    </div>`;
}

const tactics = createTactics({ app, getData: () => data, persist, toast, esc, plural, go, backupCard });
const coachView = createCoach({ app, getData: () => data, persist, toast, esc, plural, go, backupCard });
const thinkView = createThink({ app, getData: () => data, persist, toast, esc });
const drillsView = createDrills({ app, getData: () => data, persist, esc, plural, go });

const soundBtn = document.getElementById('sound-toggle');
function showSound() {
  if (!soundBtn) return;
  const on = soundOn();
  soundBtn.setAttribute('aria-pressed', String(on));
  soundBtn.setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
  soundBtn.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 8h3l4-3.5v11L6 12H3z"/>${on
    ? '<path d="M13 7.5a3.5 3.5 0 0 1 0 5M15.2 5.3a6.5 6.5 0 0 1 0 9.4"/>'
    : '<path d="m13 8 4 4m0-4-4 4"/>'}</svg><span class="sound-label">${on ? 'Sound on' : 'Sound off'}</span>`;
}
if (soundBtn) {
  soundBtn.addEventListener('click', () => {
    setSound(!soundOn());
    showSound();
    if (soundOn()) play('move');
  });
  showSound();
}

wireReasons();
window.addEventListener('hashchange', route);
window.addEventListener('hashchange', () => setTimeout(() => { updateRing(); updateQuick(); }, 0));
persist();
// Reply statistics set the order of repertoire lines, so load them (same site, small) before the
// first page; after a second and a half, start anyway with the old order.
const replies = loadReplies();
Promise.race([replies, new Promise((r) => setTimeout(r, 1500))]).then(() => {
  applyBand(bandFor(data));
  route();
  updateRing();
  updateQuick();
  replies.then(() => applyBand(bandFor(data))); // if it came late: from the next page on
});
checkTasksDone(); // as before: at load, not after the first page
