// Tabs for the long pages (Coach, Drills, Tactics, Repertoires, Your progress), to cut down scrolling.
// Each page remembers its last tab in this browser (key book-moves:tabs, separate from your saved work).
// A link with data-open-tab="page:tab" opens that tab; reveal(id) switches to the tab holding an element.

const KEY = 'book-moves:tabs';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = (page, id) => { try { localStorage.setItem(KEY, JSON.stringify({ ...load(), [page]: id })); } catch { /* private mode: not remembered */ } };

const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** The page's tab bar and panels. tabs: [{ id, label, html }]; empty tabs are left out. */
export function tabbed(page, tabs) {
  const list = tabs.filter((t) => t && String(t.html).trim());
  if (!list.length) return '';
  const want = load()[page];
  const cur = list.some((t) => t.id === want) ? want : list[0].id;
  return `<div class="tabbed" data-tabs-page="${esc(page)}">
    <div class="tabbar" role="tablist">${list.map((t) => `<button class="tab" type="button" role="tab" id="tab-${page}-${t.id}" data-tab="${t.id}" aria-controls="tp-${page}-${t.id}" aria-selected="${t.id === cur}">${esc(t.label)}</button>`).join('')}</div>
    ${list.map((t) => `<div class="tab-panel" role="tabpanel" id="tp-${page}-${t.id}" data-tab-panel="${t.id}" aria-labelledby="tab-${page}-${t.id}" ${t.id === cur ? '' : 'hidden'}>${t.html}</div>`).join('')}
  </div>`;
}

function show(box, id, remember = true) {
  if (!box.querySelector(`[data-tab-panel="${id}"]`)) return false;
  box.querySelectorAll(':scope > .tabbar [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === id)));
  box.querySelectorAll(':scope > [data-tab-panel]').forEach((p) => { p.hidden = p.dataset.tabPanel !== id; });
  if (remember) save(box.dataset.tabsPage, id);
  return true;
}

/** Remember a tab to open next time the page is shown (e.g. before following a link to it). */
export function openTab(page, id) {
  save(page, id);
  const box = document.querySelector(`.tabbed[data-tabs-page="${page}"]`);
  if (box) show(box, id);
}

/** Switch to the tab holding this element (by id) and scroll to it. */
export function reveal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const panel = el.closest('[data-tab-panel]');
  if (panel && panel.hidden) show(panel.closest('.tabbed'), panel.dataset.tabPanel);
  el.scrollIntoView({ block: 'start' });
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const tab = e.target.closest('.tabbar [data-tab]');
    if (tab) {
      const box = tab.closest('.tabbed');
      show(box, tab.dataset.tab);
      if (box.getBoundingClientRect().top < 0) box.scrollIntoView({ block: 'start' });
      return;
    }
    const link = e.target.closest('[data-open-tab]');
    if (link) {
      const [page, id] = link.dataset.openTab.split(':');
      openTab(page, id);
      if (link.getAttribute('href') === location.hash) e.preventDefault();
    }
  });
  document.addEventListener('keydown', (e) => {
    const tab = e.target.closest && e.target.closest('.tabbar [data-tab]');
    if (!tab || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const all = [...tab.parentElement.children];
    const next = all[(all.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
    next.focus();
    next.click();
  });
}
