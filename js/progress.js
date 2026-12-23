// Your progress: streak and a 12-week calendar, the puzzle rating you're working at,
// first-try rate by weakness (then and now), openings learned, endgames won and milestones.
// Everything comes from what's saved in this browser (data.history, puzzle results, repertoires, drills).

import { dayKey } from './srs.js';
import * as R from './repertoire.js';
import { ENDGAMES } from './drills.js';
import { WEAKNESSES } from './tactics.js';

const DAY = 864e5;
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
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

function calendarHtml(hist) {
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  const todayIdx = (now.getDay() + 6) % 7;
  const start = now.getTime() - (todayIdx + 7 * 11) * DAY; // Monday, 11 weeks before this one
  const cells = [];
  for (let i = 0; i < 84; i++) {
    const t = start + i * DAY;
    const k = dayKey(t);
    if (t > now.getTime()) { cells.push('<span class="cal-cell future" aria-hidden="true"></span>'); continue; }
    const h = hist[k];
    const bits = h ? [h.p && `${h.p} puzzle${h.p === 1 ? '' : 's'}`, h.t && `${h.t} opening move${h.t === 1 ? '' : 's'}`, h.d && `${h.d} drill${h.d === 1 ? '' : 's'}`].filter(Boolean) : [];
    const label = `${fmtDay(k)}: ${bits.length ? bits.join(', ') : 'nothing'}`;
    cells.push(`<span class="cal-cell l${level(units(h))}${k === dayKey(now.getTime()) ? ' is-today' : ''}" title="${label}" role="img" aria-label="${label}"></span>`);
  }
  return `
    <div class="cal-grid">${DAY_LETTERS.map((d, i) => `<span class="cal-day" aria-hidden="true">${i % 2 ? '' : d}</span>`).join('')}${cells.join('')}</div>
    <p class="cal-key" aria-hidden="true">Less <span class="cal-cell l0"></span><span class="cal-cell l1"></span><span class="cal-cell l2"></span><span class="cal-cell l3"></span><span class="cal-cell l4"></span> More</p>`;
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

function weakHtml(hist) {
  const rows = weakRows(hist);
  if (!rows.length) return '<p class="hint">Solve a few puzzles of each kind and your first-try rate for each weakness shows here, weakest first.</p>';
  const pct = (v) => `${Math.round(v * 100)}%`;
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

export function progressHtml(data, esc) {
  const hist = data.history || {};
  const st = streaks(hist);
  const ops = openingRows(data);
  const eg = ((data.drills || {}).endgames || {}).won || {};
  const got = data.milestones || {};
  return `
  <section class="progress" id="progress" aria-labelledby="pg-title">
    <h2 class="section-title" id="pg-title">Your progress</h2>
    <div class="pg-grid">
      <div class="card pg-card pg-wide">
        <p class="pg-streak"><strong>${st.current ? `🔥 ${st.current}-day streak` : 'No streak yet: train today to start one'}</strong>
          <span class="hint">${st.days} day${st.days === 1 ? '' : 's'} trained · best streak ${st.best}</span></p>
        <h3 class="label">Last 12 weeks</h3>
        ${calendarHtml(hist)}
      </div>
      <div class="card pg-card">
        <h3 class="label">Puzzle rating you're working at</h3>
        ${ratingHtml(hist, data)}
      </div>
      <div class="card pg-card">
        <h3 class="label">Weak spots: first-try rate</h3>
        ${weakHtml(hist)}
      </div>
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
        <h3 class="label">Milestones</h3>
        <ul class="pg-badges">${MILESTONES.map((m) => `<li class="${got[m.id] ? 'on' : ''}"><span aria-hidden="true">${got[m.id] ? '🏅' : '○'}</span> ${esc(m.name)}${got[m.id] ? `<span class="visually-hidden"> (earned)</span>` : ''}</li>`).join('')}</ul>
      </div>
    </div>
  </section>`;
}
