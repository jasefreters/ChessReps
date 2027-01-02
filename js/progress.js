import { tabbed } from './tabs.js';
// Your progress: streak and a 12-week calendar, the puzzle rating you're working at,
// first-try rate by weakness (then and now), openings learned, endgames won and milestones.
// Everything comes from what's saved in this browser (data.history, puzzle results, repertoires, drills).

import { dayKey } from './srs.js';
import * as R from './repertoire.js';
import { ENDGAMES } from './drills.js';
import { WEAKNESSES } from './tactics.js';

const DAY = 864e5;
const pct = (v) => `${Math.round(v * 100)}%`;
const units = (h) => (h ? (h.p || 0) + (h.d || 0) * 5 + Math.ceil((h.t || 0) / 5) : 0);
const level = (u) => (u <= 0 ? 0 : u < 5 ? 1 : u < 10 ? 2 : u < 20 ? 3 : 4);
const fmtDay = (k) => new Date(`${k}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

function streaks(hist) {
  const active = (k) => units(hist[k]) > 0;
  let current = 0;
  let t = Date.now();
  if (!active(dayKey(t))) t -= DAY; // today isn't over yet
  while (active(dayKey(t))) { current++; t -= DAY; }
  const days = Object.keys(hist).filter(active).sort();
  let best = 0;
  let run = 0;
  let prev = null;
  for (const k of days) {
    run = prev && dayKey(new Date(`${prev}T12:00:00`).getTime() + DAY) === k ? run + 1 : 1;
    best = Math.max(best, run);
    prev = k;
  }
  return { current, best: Math.max(best, current), days: days.length };
}

function solvedCount(data) {
  return Object.values(data.puzzleProgress || {}).filter((r) => r && r.result !== 'shown').length;
}

function openingRows(data) {
  return (data.repertoires || []).map((rep) => {
    const st = R.stats(rep);
    return { rep, learned: st.positions - st.fresh, total: st.positions };
  }).filter((o) => o.total && (o.learned || String(o.rep.presetId || '').startsWith('coach:'))).sort((a, b) => b.learned - a.learned).slice(0, 6);
}

export const MILESTONES = [
  { id: 'p100', name: '100 puzzles solved', test: (d) => solvedCount(d) >= 100 },
  { id: 'p500', name: '500 puzzles solved', test: (d) => solvedCount(d) >= 500 },
  { id: 's7', name: '7 days in a row', test: (d) => streaks(d.history || {}).best >= 7 },
  { id: 's30', name: '30 days in a row', test: (d) => streaks(d.history || {}).best >= 30 },
  { id: 'op', name: 'An opening fully learned', test: (d) => openingRows(d).some((o) => o.learned >= o.total) },
  { id: 'eg', name: `All ${ENDGAMES.length} endgames won`, test: (d) => Object.keys(((d.drills || {}).endgames || {}).won || {}).length >= ENDGAMES.length },
];

/**
 * Newly earned milestones, saved with the day. The first time this runs, what's already
 * earned is saved quietly, so nobody gets a pile of notes at once.
 */
export function checkMilestones(data) {
  const first = !data.milestones;
  const got = (data.milestones ||= {});
  const fresh = [];
  for (const m of MILESTONES) if (!got[m.id] && m.test(data)) { got[m.id] = dayKey(Date.now()); fresh.push(m); }
  return first ? [] : fresh;
}

const clockText = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

/** Personal bests: value (higher is better) and how to show it. Missing ones aren't shown. */
export const BESTS = [
  { id: 'streak', name: 'Longest streak', get: (d) => streaks(d.history || {}).best, show: (v) => `${v} day${v === 1 ? '' : 's'}` },
  { id: 'day', name: 'Most puzzles in a day', get: (d) => Math.max(0, ...Object.values(d.history || {}).map((h) => h.p || 0)), show: (v) => String(v) },
  { id: 'rating', name: 'Highest puzzle rating', get: (d) => Math.max(0, ...Object.values(d.history || {}).map((h) => h.r || 0)), show: (v) => String(v) },
  { id: 'lines', name: 'Line spotter round', get: (d) => ((d.drills || {}).lines || {}).best || 0, show: (v) => `${v} of 10` },
  { id: 'forks', name: 'Fork finder round', get: (d) => ((d.drills || {}).forks || {}).best || 0, show: (v) => `${v} of 10` },
  { id: 'judge', name: 'Good move or bad move? round', get: (d) => { const b = ((d.drills || {}).judge || {}).bestRound; return b ? b.right * 1e6 + Math.max(0, 999999 - Math.round(b.ms / 1000)) : 0; }, show: (v, d) => { const b = d.drills.judge.bestRound; return `${b.right} of 10 in ${clockText(b.ms)}`; } },
  { id: 'guess', name: 'Guess the move game', get: (d) => ((d.drills || {}).guess || {}).bestScore || 0, show: (v) => `${v} of 30 points` },
  { id: 'winning', name: "Who's winning? level", get: (d) => (((d.drills || {}).winning || {}).tried ? ((d.drills || {}).winning || {}).best || 0 : 0), show: (v) => `level ${v} of 7` },
  { id: 'race', name: 'Endgame race level', get: (d) => (((d.drills || {}).race || {}).won ? ((d.drills || {}).race || {}).bestWon || 0 : 0), show: (v) => `level ${v}` },
];

/**
 * New personal bests since last time, saved as data.bests = { id: [value, day] }. The first run saves
 * quietly, and each best is announced at most once a day (so a record-breaking day isn't a stream of notes).
 */
export function checkBests(data) {
  const first = !data.bests;
  const got = (data.bests ||= {});
  const today = dayKey(Date.now());
  const fresh = [];
  for (const b of BESTS) {
    const v = b.get(data);
    if (!v) continue;
    const old = got[b.id];
    if (!old || v > old[0]) {
      if (!first && old && old[1] !== today) fresh.push(b);
      got[b.id] = [v, old ? today : null]; // the day is only set when a record is beaten
    }
  }
  return first ? [] : fresh;
}

function bestsHtml(data, esc) {
  const rows = BESTS.map((b) => ({ b, v: b.get(data) })).filter((x) => x.v);
  if (!rows.length) return '<p class="hint">Your records show here as you train: streaks, best rounds and highest levels.</p>';
  const today = dayKey(Date.now());
  return `<ul class="bests">${rows.map(({ b, v }) => {
    const isNew = ((data.bests || {})[b.id] || [])[1] === today;
    return `<li${isNew ? ' class="new"' : ''}><span class="bests-name">${esc(b.name)}</span><strong>${esc(b.show(v, data))}</strong>${isNew ? '<span class="bests-new">New today</span>' : ''}</li>`;
  }).join('')}</ul>`;
}

/** The last 28 days as one row of squares, today at the right. Tap a day to see what was done. */
function daysRowHtml(hist) {
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  const cells = [];
  for (let i = 27; i >= 0; i--) {
    const k = dayKey(now.getTime() - i * DAY);
    const h = hist[k];
    const bits = h ? [h.p && `${h.p} puzzle${h.p === 1 ? '' : 's'}`, h.t && `${h.t} opening move${h.t === 1 ? '' : 's'}`, h.d && `${h.d} drill${h.d === 1 ? '' : 's'}`].filter(Boolean) : [];
    const label = `${fmtDay(k)}: ${bits.length ? bits.join(', ') : 'nothing'}`;
    cells.push(`<span class="cal-cell l${level(units(h))}${i === 0 ? ' is-today' : ''}" title="${label}" role="img" aria-label="${label}"></span>`);
  }
  return `
    <div class="cal-grid days-row">${cells.join('')}</div>
    <div class="days-ends" aria-hidden="true"><span>4 weeks ago</span><span class="cal-key">Less <span class="cal-cell l0"></span><span class="cal-cell l1"></span><span class="cal-cell l2"></span><span class="cal-cell l3"></span><span class="cal-cell l4"></span> More</span><span>Today</span></div>`;
}

function ratingHtml(hist, data) {
  const pts = Object.entries(hist).filter(([, h]) => h.r).sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-60);
  const cur = pts.length ? pts[pts.length - 1][1].r : Math.round(Object.entries(data.puzzleTargets || {}).filter(([k]) => /^l\d$/.test(k)).map(([, v]) => v).sort((a, b) => b - a)[0] || 0);
  if (pts.length < 2) {
    return cur ? `<p class="pg-big">${cur}</p><p class="hint">The line fills in as you solve Level puzzles over the coming days.</p>`
      : '<p class="hint">Solve some Level puzzles and the rating you\'re working at appears here.</p>';
  }
  const vals = pts.map(([, h]) => h.r);
  const w = 300;
  const hgt = 72;
  const lo = Math.min(...vals) - 20;
  const hi = Math.max(...vals) + 20;
  const x = (i) => 6 + (i / (vals.length - 1)) * (w - 12);
  const y = (v) => hgt - 6 - ((v - lo) / (hi - lo)) * (hgt - 12);
  const line = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const dots = pts.map(([k, h], i) => `<circle class="pg-dot" cx="${x(i).toFixed(1)}" cy="${y(h.r).toFixed(1)}" r="6"><title>${fmtDay(k)}: ${h.r}</title></circle>`).join('');
  const change = vals[vals.length - 1] - vals[0];
  const span = Math.max(1, Math.round((new Date(`${pts[pts.length - 1][0]}T12:00:00`) - new Date(`${pts[0][0]}T12:00:00`)) / DAY));
  return `
    <p class="pg-big">${cur} <span class="pg-change ${change >= 0 ? 'up' : 'down'}">${change >= 0 ? '▲ +' : '▼ '}${change}</span> <span class="hint">over ${span} day${span === 1 ? '' : 's'}</span></p>
    <svg class="pg-spark" viewBox="0 0 ${w} ${hgt}" role="img" aria-label="Puzzle rating from ${vals[0]} to ${cur}">
      <polyline points="${line}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${x(vals.length - 1).toFixed(1)}" cy="${y(cur).toFixed(1)}" r="4" fill="currentColor"/>
      ${dots}
    </svg>`;
}

/** First-try rate by weakness: the earliest 20 tries against the latest 20 (once there are 40). */
function weakRows(hist) {
  const byW = {};
  for (const k of Object.keys(hist).sort()) for (const [w, [c, n]] of Object.entries(hist[k].w || {})) (byW[w] ||= []).push([c, n]);
  const take = (days) => { let c = 0; let n = 0; for (const [dc, dn] of days) { if (n >= 20) break; c += dc; n += dn; } return { c, n }; };
  return Object.entries(byW).map(([w, days]) => {
    const total = days.reduce((a, [, n]) => a + n, 0);
    const now = take([...days].reverse());
    const then = total >= 40 ? take(days) : null;
    return { w, total, now: now.c / now.n, then: then ? then.c / then.n : null };
  }).filter((r) => r.total >= 5).sort((a, b) => a.now - b.now);
}

/** The weakness with the lowest first-try rate (5+ tries), or null. */
export function weakest(data) {
  const r = weakRows(data.history || {})[0];
  return r ? r.w : null;
}

function weakHtml(hist) {
  const rows = weakRows(hist);
  if (!rows.length) return '<p class="hint">Solve a few puzzles of each kind and your first-try rate for each weakness shows here, weakest first.</p>';
  return `<ul class="pg-bars">${rows.map((r) => {
    const name = (WEAKNESSES[r.w] || {}).name || r.w;
    const trend = r.then === null ? '' : r.now - r.then >= 0.05 ? ' <span class="pg-change up">▲</span>' : r.then - r.now >= 0.05 ? ' <span class="pg-change down">▼</span>' : '';
    return `<li>
      <span class="pg-bar-label">${name}</span>
      <span class="pg-bar" role="img" aria-label="${name}: ${r.then === null ? '' : `${pct(r.then)} then, `}${pct(r.now)} first try now">
        <span class="pg-fill" style="width:${(r.now * 100).toFixed(0)}%"></span>${r.then === null ? '' : `<span class="pg-then" style="left:${(r.then * 100).toFixed(0)}%" title="Your first 20: ${pct(r.then)}"></span>`}
      </span>
      <span class="pg-bar-val">${r.then === null ? '' : `${pct(r.then)} → `}<strong>${pct(r.now)}</strong>${trend}</span>
    </li>`;
  }).join('')}</ul>
  <p class="hint">First-try rate on your latest 20 of each. ${rows.some((r) => r.then !== null) ? 'The thin mark is your first 20.' : 'After 40 of a kind, your first 20 show as a thin mark to compare.'}</p>`;
}

/** Weakness map: every weakness as a tile, coloured by first-try rate on the latest 20 (all of them, tried or not). */
function mapHtml(hist) {
  const rows = Object.fromEntries(weakRows(hist).map((r) => [r.w, r]));
  const band = (v) => (v >= 0.75 ? ['strong', 'Strong'] : v >= 0.5 ? ['mid', 'Getting there'] : ['weak', 'Needs work']);
  return `<ul class="wmap">${Object.entries(WEAKNESSES).map(([id, w]) => {
    const r = rows[id];
    const [cls, word] = r ? band(r.now) : ['none', 'Not tried yet'];
    return `<li><a class="wmap-tile ${cls}" href="#puzzles-theme-${id}" title="${w.text}">
      <span class="wmap-name">${w.name}</span>
      <span class="wmap-val">${r ? `<strong>${pct(r.now)}</strong> ` : ''}${word}</span></a></li>`;
  }).join('')}</ul>
  <p class="hint">First-try rate on your latest 20 of each kind. Tap one to practise it.</p>`;
}

/** The last 7 days against the 7 before: the weekly report card. Returns { html, text } (text is for sharing). */
export function weekReport(data) {
  const hist = data.history || {};
  const days = (from, n) => Array.from({ length: n }, (_, i) => dayKey(Date.now() - (from + i) * DAY));
  const sum = (keys) => {
    let p = 0; let t = 0; let d = 0; let trained = 0; let c = 0; let n = 0; let best = null;
    const rs = [];
    for (const k of keys) {
      const h = hist[k];
      if (!h) continue;
      p += h.p || 0; t += h.t || 0; d += h.d || 0;
      if (units(h) > 0) trained++;
      if (!best || units(h) > units(hist[best])) best = k;
      for (const [dc, dn] of Object.values(h.w || {})) { c += dc; n += dn; }
      if (h.r) rs.push([k, h.r]);
    }
    return { p, t, d, trained, first: n ? c / n : null, best, rs: rs.sort() };
  };
  const now = sum(days(0, 7));
  const prev = sum(days(7, 7));
  const rs = now.rs;
  const before = prev.rs.length ? prev.rs[prev.rs.length - 1][1] : rs.length ? rs[0][1] : null;
  const rating = rs.length ? rs[rs.length - 1][1] : null;
  const change = rating !== null && before !== null ? rating - before : null;
  const weak = weakRows(hist)[0];
  const weakName = weak ? (WEAKNESSES[weak.w] || {}).name : null;
  const goal = now.trained < 4 ? `Train on 5 days next week (you trained on ${now.trained}).`
    : weak && weak.now < 0.75 ? `Lift ${weakName} to ${pct(Math.min(0.95, Math.ceil((weak.now + 0.1) * 20) / 20))} first try.`
    : `Keep it going: ${Math.max(now.p + 10, 30)} puzzles next week.`;
  const vs = (a, b) => (b ? (a > b ? ' <span class="pg-change up">▲</span>' : a < b ? ' <span class="pg-change down">▼</span>' : '') : '');
  const html = `
    <dl class="wk-stats">
      <div><dt>Days trained</dt><dd><strong>${now.trained}</strong> of 7${vs(now.trained, prev.trained)}</dd></div>
      <div><dt>Puzzles solved</dt><dd><strong>${now.p}</strong>${vs(now.p, prev.p)}</dd></div>
      <div><dt>First try</dt><dd><strong>${now.first === null ? '–' : pct(now.first)}</strong>${now.first !== null && prev.first !== null ? vs(now.first, prev.first) : ''}</dd></div>
      <div><dt>Puzzle rating</dt><dd><strong>${rating === null ? '–' : rating}</strong>${change ? ` <span class="pg-change ${change > 0 ? 'up' : 'down'}">${change > 0 ? '▲ +' : '▼ '}${change}</span>` : ''}</dd></div>
    </dl>
    <p class="wk-line">${now.best ? `Best day: <strong>${fmtDay(now.best)}</strong>` : 'No training logged this week yet.'}${weakName ? ` · Weakest spot: <strong>${weakName}</strong>` : ''}</p>
    <p class="wk-goal"><span aria-hidden="true">🎯</span> ${goal}</p>`;
  const text = [`My chess week on Book Moves:`, `${now.trained} of 7 days trained`, `${now.p} puzzles solved${now.first === null ? '' : `, ${pct(now.first)} first try`}`,
    rating === null ? '' : `Puzzle rating ${rating}${change ? ` (${change > 0 ? '+' : ''}${change})` : ''}`, `Next week: ${goal}`].filter(Boolean).join('\n');
  return { html, text, numbers: { trained: now.trained, p: now.p, first: now.first, rating, change } };
}

/** A small card for My Coach: this week's numbers and the streak, with a link to Your progress. */
export function progressSummaryHtml(data) {
  const wk = weekReport(data);
  const st = streaks(data.history || {});
  return `
    <section class="card pg-summary" aria-labelledby="pgs-title">
      <div class="pgs-head"><h2 class="label" id="pgs-title">Your progress this week</h2>
        ${st.current ? `<span class="streak">🔥 ${st.current} day${st.current === 1 ? '' : 's'} in a row</span>` : ''}</div>
      ${wk.html.replace(/<p class="wk-line">[\s\S]*?<\/p>/, '')}
      <a class="btn" href="#progress">See your progress →</a>
      <p class="hint">Monthly report card, streak, weakness map, personal bests and milestones.</p>
    </section>`;
}

export function progressHtml(data, esc) {
  const hist = data.history || {};
  const st = streaks(hist);
  const ops = openingRows(data);
  const eg = ((data.drills || {}).endgames || {}).won || {};
  const got = data.milestones || {};
  return `
  <section class="progress" id="progress" aria-labelledby="pg-title">
    <h2 class="section-title" id="pg-title">Your progress</h2>
    ${tabbed('progress', [
      { id: 'week', label: 'This week', html: `<div class="pg-grid">
      <div class="card pg-card pg-wide wk-card">
        <div class="wk-head"><h3 class="label">Your week</h3><div class="row"><a class="btn small ghost" href="#league">Mates league</a><button class="btn small" type="button" data-act="share-week">Share my week</button></div></div>
        ${weekReport(data).html}
      </div>
      <div class="card pg-card pg-wide streak-card">
        <p class="pg-streak"><strong>${st.current ? `🔥 ${st.current}-day streak` : 'No streak yet: train today to start one'}</strong>
          <span class="hint">best ${st.best} · ${st.days} day${st.days === 1 ? '' : 's'} trained</span></p>
        ${daysRowHtml(hist)}
        <p class="hint">Tap a day to see what you did.</p>
      </div>
    </div>` },
      { id: 'month', label: 'Month', html: `<div class="pg-grid">
      ${monthCardHtml(data)}
    </div>` },
      { id: 'weak', label: 'Weak spots', html: `<div class="pg-grid">
      <div class="card pg-card">
        <h3 class="label">Puzzle rating you're working at</h3>
        ${ratingHtml(hist, data)}
      </div>
      <div class="card pg-card pg-wide">
        <h3 class="label">Weakness map</h3>
        ${mapHtml(hist)}
      </div>
      <div class="card pg-card">
        <h3 class="label">Weak spots: then and now</h3>
        ${weakHtml(hist)}
      </div>
    </div>` },
      { id: 'records', label: 'Records', html: `<div class="pg-grid">
      <div class="card pg-card">
        <h3 class="label">Openings learned</h3>
        ${ops.length ? `<ul class="pg-bars">${ops.map((o) => `<li>
          <span class="pg-bar-label">${esc(o.rep.name)}</span>
          <span class="pg-bar" role="img" aria-label="${esc(o.rep.name)}: ${o.learned} of ${o.total} moves learned"><span class="pg-fill" style="width:${((o.learned / o.total) * 100).toFixed(0)}%"></span></span>
          <span class="pg-bar-val"><strong>${o.learned}</strong> of ${o.total}</span></li>`).join('')}</ul>` : '<p class="hint">Learn some opening lines and they show here.</p>'}
      </div>
      <div class="card pg-card">
        <h3 class="label">Endgames won</h3>
        <p class="pg-dots" role="img" aria-label="${Object.keys(eg).length} of ${ENDGAMES.length} endgames won">${ENDGAMES.map((e, i) => `<span class="pg-dotmark ${eg[i] ? 'on' : ''}" title="${esc(e.group)}${eg[i] ? ': won' : ''}">${eg[i] ? '✓' : ''}</span>`).join('')}</p>
        <p class="hint">${Object.keys(eg).length} of ${ENDGAMES.length} · <a href="#drill-endgames">Endgame basics</a></p>
      </div>
      <div class="card pg-card pg-wide">
        <h3 class="label">Personal bests</h3>
        ${bestsHtml(data, esc)}
      </div>
      <div class="card pg-card pg-wide">
        <h3 class="label">Milestones</h3>
        <ul class="pg-badges">${MILESTONES.map((m) => `<li class="${got[m.id] ? 'on' : ''}"><span aria-hidden="true">${got[m.id] ? '🏅' : '○'}</span> ${esc(m.name)}${got[m.id] ? `<span class="visually-hidden"> (earned)</span>` : ''}</li>`).join('')}</ul>
      </div>
    </div>` },
    ])}
  </section>`;
}

// ------------------------------------------------------------ monthly report card

let monthBack = 0; // 0 = this month, 1 = last month, ...
export function setMonthBack(n) { monthBack = Math.max(0, Math.min(11, n)); }

/** The month's numbers, from the yearly history (and My Coach's saved ratings). */
export function monthReport(data, back = monthBack) {
  const hist = data.history || {};
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() - back, 1, 12);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0, 12);
  const end = back === 0 ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12) : last;
  const keys = [];
  for (let t = first.getTime(); t <= end.getTime() + 1; t += DAY) keys.push(dayKey(t));
  const name = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  let p = 0; let tm = 0; let d = 0; let trained = 0; let c = 0; let n = 0; let run = 0; let bestRun = 0;
  const byW = {};
  const rs = [];
  for (const k of keys) {
    const h = hist[k];
    if (h && units(h) > 0) { trained++; run++; bestRun = Math.max(bestRun, run); } else run = 0;
    if (!h) continue;
    p += h.p || 0; tm += h.t || 0; d += h.d || 0;
    for (const [w, [dc, dn]] of Object.entries(h.w || {})) { c += dc; n += dn; const x = (byW[w] ||= [0, 0]); x[0] += dc; x[1] += dn; }
    if (h.r) rs.push(h.r);
  }
  // Puzzle rating: the last one before the month, or the month's first, to the month's last.
  const beforeKeys = Object.keys(hist).filter((k) => k < keys[0] && hist[k].r).sort();
  const startR = beforeKeys.length ? hist[beforeKeys[beforeKeys.length - 1]].r : rs[0] ?? null;
  const endR = rs.length ? rs[rs.length - 1] : null;
  // Best week: Monday to Sunday, the one with the most training in the month.
  const weeks = {};
  for (const k of keys) {
    const dt = new Date(`${k}T12:00:00`);
    const mon = dayKey(dt.getTime() - ((dt.getDay() + 6) % 7) * DAY);
    weeks[mon] = (weeks[mon] || 0) + units(hist[k]);
  }
  const bestWeek = Object.entries(weeks).sort((a, b) => b[1] - a[1])[0];
  const areas = Object.entries(byW).filter(([, [, dn]]) => dn >= 5).map(([w, [dc, dn]]) => ({ w, rate: dc / dn, n: dn })).sort((a, b) => b.rate - a.rate);
  const nameOf = (w) => (WEAKNESSES[w] || {}).name || w;
  // chess.com rating from My Coach's scans and the rating goal's updates.
  const coach = data.coach || {};
  const pts = [...(coach.history || []).map((x) => ({ at: x.at, r: x.ratings || {} }))];
  const inMonth = (t) => t >= first.getTime() - 12 * 36e5 && t <= last.getTime() + 12 * 36e5;
  const cls = coach.goal ? coach.goal.cls : 'Rapid';
  const series = pts.filter((x) => x.r[cls]).map((x) => ({ at: x.at, r: x.r[cls] }));
  if (coach.goal && coach.goal.latest) series.push({ at: coach.goal.latest.at, r: coach.goal.latest.rating });
  series.sort((a, b) => a.at - b.at);
  const priorR = series.filter((x) => x.at < first.getTime()).pop();
  const monthR = series.filter((x) => inMonth(x.at));
  const gameFrom = priorR ? priorR.r : monthR.length ? monthR[0].r : null;
  const gameTo = monthR.length ? monthR[monthR.length - 1].r : null;
  const bestsSet = BESTS.filter((b) => { const v = (data.bests || {})[b.id]; return v && v[1] && keys.includes(v[1]); }).map((b) => b.name);
  const daysSoFar = keys.length;
  const next = trained < daysSoFar * 0.5 ? `Train on ${Math.min(20, Math.max(trained + 4, 12))} days next month.`
    : areas.length && areas[areas.length - 1].rate < 0.75 ? `Lift ${nameOf(areas[areas.length - 1].w)} to ${pct(Math.min(0.95, areas[areas.length - 1].rate + 0.1))} first try.`
    : `Keep the habit: ${Math.max(p + 20, 100)} puzzles next month.`;
  return {
    name, back, done: back > 0 || now.getDate() === last.getDate(), daysSoFar, daysInMonth: last.getDate(), trained, p, t: tm, d, first: n ? c / n : null, bestRun,
    puzzle: { from: startR, to: endR }, game: { cls, from: gameFrom, to: gameTo },
    bestWeek: bestWeek && bestWeek[1] > 0 ? bestWeek[0] : null, strong: areas[0] && areas[0].rate >= 0.5 ? nameOf(areas[0].w) : null,
    weak: areas.length > 1 ? nameOf(areas[areas.length - 1].w) : null, bestsSet, next,
    goal: coach.goal ? { target: coach.goal.target, reached: Boolean(coach.goal.reached && inMonth(coach.goal.reached)) } : null,
  };
}

const delta = (a, b) => (a === null || b === null || a === b ? '' : ` <span class="pg-change ${b > a ? 'up' : 'down'}">${b > a ? '▲ +' : '▼ '}${b - a}</span>`);

export function monthCardHtml(data) {
  const m = monthReport(data);
  const hasOlder = Object.keys(data.history || {}).some((k) => k < dayKey(new Date(new Date().getFullYear(), new Date().getMonth() - m.back, 1, 12).getTime()));
  const fmtWeek = (k) => `week of ${new Date(`${k}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
  return `
    <div class="card pg-card pg-wide month-card" id="month-card">
      <div class="wk-head">
        <h3 class="label">Monthly report card</h3>
        <div class="row month-nav">
          <button class="btn small ghost" type="button" data-act="month-prev" ${hasOlder && m.back < 11 ? '' : 'disabled'} aria-label="Previous month">‹</button>
          <span class="month-name">${m.name}</span>
          <button class="btn small ghost" type="button" data-act="month-next" ${m.back ? '' : 'disabled'} aria-label="Next month">›</button>
        </div>
      </div>
      ${m.trained ? `
      <dl class="wk-stats">
        <div><dt>Days trained</dt><dd><strong>${m.trained}</strong> of ${m.done ? m.daysInMonth : m.daysSoFar}${m.done ? '' : ' so far'}</dd></div>
        <div><dt>Puzzles solved</dt><dd><strong>${m.p}</strong></dd></div>
        <div><dt>First try</dt><dd><strong>${m.first === null ? '–' : pct(m.first)}</strong></dd></div>
        <div><dt>Puzzle rating</dt><dd><strong>${m.puzzle.to ?? '–'}</strong>${delta(m.puzzle.from, m.puzzle.to)}</dd></div>
        ${m.game.to !== null ? `<div><dt>chess.com ${m.game.cls}</dt><dd><strong>${m.game.to}</strong>${delta(m.game.from, m.game.to)}</dd></div>` : ''}
        <div><dt>Opening moves</dt><dd><strong>${m.t}</strong></dd></div>
        <div><dt>Drills and games</dt><dd><strong>${m.d}</strong></dd></div>
        <div><dt>Longest streak</dt><dd><strong>${m.bestRun}</strong> day${m.bestRun === 1 ? '' : 's'}</dd></div>
      </dl>
      <ul class="month-lines">
        ${m.bestWeek ? `<li>Best week: <strong>${fmtWeek(m.bestWeek)}</strong></li>` : ''}
        ${m.strong ? `<li>Strongest: <strong>${m.strong}</strong></li>` : ''}
        ${m.weak && m.weak !== m.strong ? `<li>Needs work: <strong>${m.weak}</strong></li>` : ''}
        ${m.bestsSet.length ? `<li>Personal bests: <strong>${m.bestsSet.join(', ')}</strong></li>` : ''}
        ${m.goal && m.goal.reached ? `<li>🎯 Rating goal of ${m.goal.target} reached</li>` : ''}
      </ul>
      <p class="wk-goal"><span aria-hidden="true">🎯</span> ${m.done ? 'Next month' : 'For the rest of the month'}: ${m.next}</p>
      <div class="row"><button class="btn small" type="button" data-act="share-month">Share my month</button><button class="btn small ghost" type="button" data-act="print-month">Print</button></div>`
      : `<p class="hint">${m.back ? 'No training logged that month.' : 'Train today and your month starts here.'}</p>`}
    </div>`;
}

export function monthText(data) {
  const m = monthReport(data);
  const ch = (a, b) => (a === null || b === null || a === b ? '' : ` (${b > a ? '+' : ''}${b - a})`);
  return [`My chess month on Book Moves: ${m.name}`,
    `${m.trained} of ${m.done ? m.daysInMonth : m.daysSoFar} days trained · longest streak ${m.bestRun}`,
    `${m.p} puzzles solved${m.first === null ? '' : `, ${pct(m.first)} first try`}`,
    m.puzzle.to === null ? '' : `Puzzle rating ${m.puzzle.to}${ch(m.puzzle.from, m.puzzle.to)}`,
    m.game.to === null ? '' : `chess.com ${m.game.cls} ${m.game.to}${ch(m.game.from, m.game.to)}`,
    m.strong ? `Strongest: ${m.strong}` : '', m.weak && m.weak !== m.strong ? `Needs work: ${m.weak}` : '',
    `${m.done ? 'Next month' : 'Rest of the month'}: ${m.next}`].filter(Boolean).join('\n');
}
