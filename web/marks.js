// Highlighter: turning a selection or a drawn area into strips, and showing them on the page and in the list.
import { esc, icon } from './render.js';

export const PENS = { yellow: '黃', pink: '粉紅', orange: '橘', green: '淺綠', blue: '天藍', violet: '紫' };
export const dots = (now, attr = 'data-pen') => Object.entries(PENS).map(([k, t], i) => `<button type="button" class="dot c-${k}" ${attr}="${k}" aria-pressed="${k === now}" aria-label="${t}" title="${t}${attr === 'data-pen' ? `（${i + 1}）` : ''}"></button>`).join('');

/** Join pieces of one line into one strip. Rectangles are [x0,y0,x1,y1] in any units. */
export function strips(rects) {
  const out = [];
  for (const r of [...rects].sort((a, b) => a[0] - b[0])) {
    const h = r[3] - r[1], o = out.find(s => { const over = Math.min(s[3], r[3]) - Math.max(s[1], r[1]); return over > 0.5 * Math.min(h, s[3] - s[1]) && r[0] - s[2] < 0.9 * Math.max(h, s[3] - s[1]) && r[0] >= s[0] - 1; });
    if (o) { o[1] = Math.min(o[1], r[1]); o[2] = Math.max(o[2], r[2]); o[3] = Math.max(o[3], r[3]); } else out.push([...r]);
  }
  return out;
}
const WORD = /[\p{L}\p{N}_'’-]/u, WIDE = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/, part = c => c && WORD.test(c) && !WIDE.test(c);
/** A hurried drag starts and ends inside words; take the whole words. */
export function wholeWords(r) {
  const a = r.startContainer, b = r.endContainer;
  if (a.nodeType === 3) { let i = r.startOffset; if (part(a.data[i])) while (i > 0 && part(a.data[i - 1])) i--; r.setStart(a, i); }
  if (b.nodeType === 3) { let i = r.endOffset; if (i > 0 && part(b.data[i - 1])) while (i < b.data.length && part(b.data[i])) i++; r.setEnd(b, i); }
  return r;
}
export const tidy = s => s.replace(/\r/g, '').replace(/([A-Za-z])-\n(?=[a-z])/g, '$1').replace(/([\u3000-\u9fff\uff00-\uffef])\n(?=[\u3000-\u9fff\uff00-\uffef])/g, '$1').replace(/\s+/g, ' ').trim();

/** What is selected on the pages: {text, pages: [{n, p, text, rects}]} with rects in window coordinates. */
export function pageSelection(view, host, words) {
  const s = getSelection(); if (!s.rangeCount || s.isCollapsed) return null;
  let r = s.getRangeAt(0); const inside = n => (n.nodeType === 3 ? n.parentElement : n)?.closest?.('.textLayer,.leaf'); if (!host.contains(r.commonAncestorContainer) || (!inside(r.startContainer) && !inside(r.endContainer))) return null;
  if (words) r = wholeWords(r.cloneRange());
  const pages = [];
  for (const [n, p] of [...view.live].sort((a, b) => a[0] - b[0])) {
    if (!p.tl.firstChild || !r.intersectsNode(p.tl)) continue;
    if (p.tl.firstChild.selection) { const s = p.tl.firstChild.selection(r); if (s && tidy(s.text)) pages.push({ n, p, text: tidy(s.text), rects: strips(s.rects), a: s.parts }); continue; } // a page of a lesson knows its own words
    const walk = document.createTreeWalker(p.tl, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), rects = []; let text = '';
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (t.nodeName === 'BR' && r.intersectsNode(t)) text += '\n'; if (t.nodeType !== 3 || !r.intersectsNode(t)) continue;
      const q = document.createRange(); q.selectNodeContents(t); if (t === r.startContainer) q.setStart(t, r.startOffset); if (t === r.endContainer) q.setEnd(t, r.endOffset);
      if (q.collapsed) continue; text += q.toString(); for (const c of q.getClientRects()) if (c.width > 0.5 && c.height < 300 && q.toString().trim()) rects.push([c.left, c.top, c.right, c.bottom]);
    }
    if (tidy(text)) pages.push({ n, p, text: tidy(text), rects: strips(rects) });
  }
  const text = pages.map(p => p.text).join(' ').slice(0, 6000); return text.length > 1 || (text && WIDE.test(text)) ? { text, pages } : null;
}
/** Marks made from a selection, one for each page it touches. */
export const fromSelection = (sel, color, uid, scaleOf) => sel.pages.filter(x => x.p.pg && x.rects.length).map(({ n, p, text, rects, a }) => {
  const o = p.el.getBoundingClientRect(), s = scaleOf(n); return { id: uid(), page: n, color, text: text.slice(0, 6000), ...(a && { a: a.slice(0, 60) }), rects: rects.slice(0, 400).map(r => p.pg.toDoc({ x: r[0] - o.left, y: r[1] - o.top, w: r[2] - r[0], h: r[3] - r[1] }, s)) };
});
const area = r => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]), shared = (a, b) => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
/** Is `m` (nearly) covered by `by`? */
export const covered = (m, by) => m.page === by.page && m.rects.length > 0 && m.rects.every(r => by.rects.reduce((s, q) => s + shared(r, q), 0) > 0.85 * area(r));

export const markHtml = (m, pg, s) => m.rects.map((r, i) => { const v = pg.toView(r, s); return `<s class="mk c-${esc(m.color)}${m.note && i === m.rects.length - 1 ? ' nt' : ''}" data-m="${esc(m.id)}" style="left:${v.x - 1.5}px;top:${v.y - 0.5}px;width:${v.w + 3}px;height:${v.h + 1}px"></s>`; }).join('');
export const inOrder = marks => { const top = m => Math.max(0, ...m.rects.map(r => r[3])); return [...marks].sort((a, b) => a.page - b.page || top(b) - top(a)); };
/** @param {string} state  the line about the PDF file, or '' */
export function listHtml(marks, only, state = '', textOnly = false) {
  const used = Object.keys(PENS).filter(k => marks.some(m => m.color === k)), shown = inOrder(marks.filter(m => !only || m.color === only));
  if (!marks.length) return state + `<div class="nil">${icon('pen')}<h3>還沒有畫線</h3><p>按住 H 選一段字就會畫上去；輕點 H 會讓螢光筆一直開著。${textOnly ? '選字後也可以寫註記。' : '圖和掃描頁可以直接拖出一塊。'}</p></div>`;
  return `<div class="mf">${used.map(k => `<button type="button" class="dot c-${k}" data-only="${k}" aria-pressed="${only === k}" aria-label="只看${PENS[k]}" title="只看${PENS[k]}"></button>`).join('')}<span></span><button class="sq" data-mk="copy" aria-label="複製這些重點" title="複製這些重點">${icon('copy')}</button><button class="sq" data-mk="ask" aria-label="拿這些重點去問" title="拿這些重點去問">${icon('ask')}</button></div>` + state
    + shown.map(m => `<button type="button" class="ml1 c-${m.color}" data-go="${esc(m.id)}"><span>${esc(m.text || '圖上的一塊')}</span>${m.note ? `<em>${esc(m.note)}</em>` : ''}<small>${m.shut ? '在收起來的內容裡' : m.lost ? '教材改過，找不到這段' : m.away ? '在另一種語言' : `第 ${m.page} 頁`}</small></button>`).join('');
}
