// The start page once there is something to go back to: lists on the left, one at a time, and on the right the file the pointer or the keys rest on.
// Pointing shows, clicking opens. Before the first file there is only the frame to drop one in (`.st` in index.html).
import { esc } from './render.js';

const $ = i => document.getElementById(i);
/** @param {[string,string][]} tabs  id of the section that holds a list, and its name; those that `has` was told about are shown */
export function setupHome(tabs) {
  const page = $('empty'), home = $('home'), list = $('hlist'), bar = $('htabs'), pre = $('pre'), show = $('show'), has = {}, looks = {};
  let tab = tabs[0][0], want = '', key = '', at = 0, rest = 0, seq = 0, press = null, html = '', held = '', old = false; // `old`: the recent files are those of the last time, and are about to be written again
 
  const me = { has: tell, look: (id, fn) => { looks[id] = fn; }, to, fresh, show: r => choose(r), anew, get tab() { return tab; }, get on() { return page.classList.contains('back'); } };
  const rows = () => [...$(tab).querySelectorAll('[data-v]')].filter(r => r.offsetParent), hit = r => r.querySelector('button:not([data-fold])');

  /** `what`: which lists there are, by id. A list that is not enough to leave the first page for has the value 0. */
  function tell(what) {
    Object.assign(has, what); if ('recent' in what) old = false; const back = Object.values(has).some(v => v), was = me.on; page.classList.toggle('back', back); home.hidden = !back; page.querySelector('.st').hidden = back;
    if (back !== was) { // the same button, message, card and note, at their place in either page
      const lead = page.querySelector('.lead'), st = page.querySelector('.st'); (back ? $('hopen') : lead).append($('bOpen2'), $('emsg')); (back ? pre : st).prepend($('ready')); (back ? pre : st).append(page.querySelector('.fine')); }
    const l = tabs.filter(([id]) => has[id] !== undefined && has[id] !== false); if (l.length) tab = (l.find(([id]) => id === want) || l.find(([id]) => has[id]) || l[0])[0]; // the lists arrive one after another
    const names = l.map(([id, t]) => `<button type="button" role="tab" data-h="${id}" aria-controls="${id}" aria-selected="${id === tab}">${esc(t)}</button>`).join(''); if (bar.innerHTML !== names) { const f = bar.contains(document.activeElement); bar.innerHTML = names; if (f) bar.querySelector('[aria-selected=true]').focus(); }
    bar.hidden = l.length < 2; for (const [id] of tabs) $(id).hidden = !(back && id === tab && has[id] !== undefined && has[id] !== false); fresh();
  }
  function to(id) { want = id; if (has[id] === undefined || has[id] === false || id === tab) return; key = ''; at = 0; list.scrollTop = 0; tell({}); me.turned?.(id); }
  /** The start page is opened again: of the recent files, the one that was just read. The other lists stay where they were. */
  function anew() { if (tab === 'recent') { key = ''; at = 0; list.scrollTop = 0; old = true; } }
  bar.onclick = e => { const b = e.target.closest('[data-h]'); if (b) to(b.dataset.h); };
  bar.onkeydown = e => { const l = [...bar.children], d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; const b = l[(l.indexOf(document.activeElement) + d + l.length) % l.length]; to(b.dataset.h); bar.querySelector('[aria-selected=true]').focus(); };

  /* ---------- the one on the right ---------- */
  const mark = row => { for (const r of list.querySelectorAll('.now')) if (r !== row) r.classList.remove('now'); row?.classList.add('now'); };
  async function put(row) {
    const my = ++seq, v = await looks[tab]?.(row); if (my !== seq) return; const next = v ? `${v.leaf ? `<button type="button" class="hpic" data-open tabindex="-1" aria-label="${esc(v.open)}">${v.leaf}</button>` : ''}<div class="habt">${v.tell}</div>` : ''; press = v?.press; show.className = v?.leaf ? 'has' : ''; show.hidden = !v;
    if (next === html) return; html = next; const f = (show.contains(document.activeElement) || document.activeElement === document.body) && held; show.innerHTML = next; pre.scrollTop = 0; if (f) (show.querySelector(f) || show.querySelector('button'))?.focus({ preventScroll: true });
  }
  function settle(row) { key = row.dataset.v; at = rows().indexOf(row); mark(row); return put(row); }
  function choose(row) { clearTimeout(rest); return settle(row); }
  /** The list was written again. What was shown stays; when it has gone, the one that took its place is next. */
  function fresh() { if (!me.on || page.hidden || (old && tab === 'recent')) return; const l = rows(), r = l.find(x => x.dataset.v === key) || l[Math.min(at, l.length - 1)]; if (r) return settle(r); key = ''; mark(null); seq++; html = ''; show.hidden = true; show.innerHTML = ''; }
  show.onclick = e => press?.(e);
  // the button that was pressed last: one that is off for a moment loses the focus, and gets it back in what is shown next
  document.addEventListener('focusin', e => { held = show.contains(e.target) ? Object.entries(e.target.dataset).map(([k, x]) => `[data-${k}="${CSS.escape(x)}"]`).join('') : ''; });

  /* ---------- the lists ---------- */
  // only where the pointer comes to rest: on its way over to the right it crosses other rows
  list.addEventListener('pointermove', e => { clearTimeout(rest); if (e.pointerType === 'touch' || e.buttons) return; const r = e.target.closest('[data-v]'); const v = r?.dataset.v; if (r && v !== key) rest = setTimeout(() => { const n = rows().find(x => x.dataset.v === v); if (n) choose(n); }, 80); }); // by its value: the list may be written again meanwhile
  list.addEventListener('pointerleave', () => clearTimeout(rest));
  list.addEventListener('focusin', e => { const r = e.target.closest('[data-v]'); if (r && r.dataset.v !== key && e.target.matches(':focus-visible')) choose(r); });
  list.addEventListener('keydown', e => {
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key], r = d && !e.target.matches('input,select') && e.target.closest('[data-v]'); if (!r) return; e.preventDefault(); const l = rows(), n = l[l.indexOf(r) + d]; if (n) { hit(n).focus({ preventScroll: true }); n.scrollIntoView({ block: 'nearest' }); choose(n); }
  });
  return me;
}
