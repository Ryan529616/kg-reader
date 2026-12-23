// Ctrl+F over the whole file, not just the pages that are drawn, and over the questions and answers about it.
import { searchIndex, findIn } from './doc.js';
import { icon } from './render.js';

/** @param {{doc:()=>object, page:()=>number, show:(n:number, rects:number[][])=>void, repaint:()=>void, chats:(words:string)=>object[], open:(hit:object, words:string)=>void, paint:(words:string, hit?:object)=>void}} o  chats: the questions that hold the words */
export function setupFind(bar, o) {
  bar.innerHTML = `<input id="fq" type="text" aria-label="在整份檔案裡找字" placeholder="找檔案和問過的" spellcheck="false"><span id="fn" role="status"></span><span id="fw" class="seg" role="group" aria-label="找哪裡" hidden><button type="button" data-in="doc">檔案</button><button type="button" data-in="chat"></button></span><button class="sq" data-f="-1" aria-label="上一個" title="上一個（Shift Enter）">${icon('up')}</button><button class="sq" data-f="1" aria-label="下一個" title="下一個（Enter）">${icon('down')}</button><button class="sq" data-f="x" aria-label="關閉" title="關閉（Esc）">${icon('close')}</button>`;
  const q = bar.querySelector('#fq'), info = bar.querySelector('#fn'), sw = bar.querySelector('#fw'); let talk = [], inTalk = false, to = -1; let hits = [], at = -1, my = 0, timer = 0, index = new Map(), of = null, fine = new Map();
  const say = m => { info.textContent = m; };
  /** Which of the two is being gone through. Offered only when the words are in the conversation. */
  const sides = () => { sw.hidden = !talk.length; for (const b of sw.children) b.setAttribute('aria-pressed', (b.dataset.in === 'chat') === inTalk); sw.lastChild.textContent = `對話 ${talk.length} 題`; };
  const count = done => say(!q.value.trim() ? '' : inTalk ? `${to + 1} / ${talk.length}` : hits.length ? `${at + 1} / ${hits.length}${done ? '' : '…'}` : done ? '找不到' : '…');
  async function run() {
    const id = ++my, d = o.doc(), text = q.value, from = o.page(); hits = []; at = -1; to = -1; inTalk = false; talk = text.trim() ? o.chats(text) : []; sides(); o.paint(text); if (d !== of) { of = d; index = new Map(); fine = new Map(); }
    if (!text.trim() || !d) { say(''); return o.repaint(); }
    let any = false, t0 = performance.now();
    for (let n = 1; n <= d.pages; n++) {
      if (!index.has(n)) { let t = null; try { t = await (await d.page(n)).text(); } catch { } if (id !== my) return; index.set(n, t?.items.length ? searchIndex(t) : null); }
      const ix = index.get(n); if (ix) { any = true; for (const [k, rects] of findIn(ix, text).entries()) hits.push({ n, k, rects }); }
      if (at < 0 && hits.length && hits.at(-1).n >= from) { at = hits.findIndex(h => h.n >= from); go(0); }
      if (performance.now() - t0 > 60) { count(false); o.repaint(); await new Promise(r => setTimeout(r)); if (id !== my) return; t0 = performance.now(); }
    }
    if (at < 0 && hits.length) { at = 0; go(0); }
    if (!hits.length && talk.length) { inTalk = true; to = 0; o.open(talk[0], text); o.paint(text, talk[0]); sides(); }
    if (any || inTalk) count(true); else say('沒有文字層'); o.repaint();
  }
  function go(d) {
    if (inTalk) { to = (Math.max(to, 0) + d + talk.length) % talk.length; count(true); o.open(talk[to], q.value); return o.paint(q.value, talk[to]); }
    if (!hits.length) return; at = (at + d + hits.length) % hits.length; count(true); o.show(hits[at].n, hits[at].rects); o.repaint();
  }
  const close = () => { bar.hidden = true; my++; hits = []; at = -1; talk = []; inTalk = false; o.paint(''); o.repaint(); };
  q.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 120); };
  q.onkeydown = e => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); if (hits.length || inTalk) go(e.shiftKey ? -1 : 1); else run(); } if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  bar.onclick = e => { const w = e.target.closest('[data-in]')?.dataset.in; if (w) { inTalk = w === 'chat'; sides(); if (inTalk && to < 0) to = 0; count(true); q.focus(); return go(0); } const f = e.target.closest('[data-f]')?.dataset.f; if (f === 'x') close(); else if (f) go(+f); };
  return {
    open(text) { bar.hidden = false; if (text) q.value = text; q.focus(); q.select(); if (q.value) run(); }, close, next: d => go(d), get on() { return !bar.hidden; },
    /** The conversation was drawn again. */
    again() { if (!bar.hidden) o.paint(q.value, inTalk ? talk[to] : null); },
    /** The text of the file has changed. */
    forget() { of = null; if (!bar.hidden) run(); },
    /** Hits on one page, for the overlay: {rects, now}. */
    on_page(n) {
      const list = hits.map((h, i) => ({ ...h, now: i === at })).filter(h => h.n === n), d = of; if (!list.length) return list;
      if (!fine.has(n)) { fine.set(n, null); d.page(n).then(p => p.exact()).then(t => { if (of !== d) return; fine.set(n, searchIndex(t)); if (!bar.hidden) o.repaint(n); }, () => { }); }
      const ix = fine.get(n), better = ix && findIn(ix, q.value); return better?.length === list.length ? list.map(h => ({ ...h, rects: better[h.k] })) : list; // the places of the first pass are rough
    },
  };
}
