// Questions of this file on its pages: a small mark beside the words they are about, which opens the question again. And the list of questions above a conversation.
import { locate } from './doc.js';
import { esc, icon, quoteHtml } from './render.js';

/** Rectangles of quoted words on a page. A quote that runs on over the page's end, or over something the text layer has elsewhere, is found by its first part. */
export async function placeOf(page, text) {
  const t = await page.exact(), lines = text.split('\n').filter(l => l.trim().length > 5);
  for (const s of [text, text.slice(0, 240), lines[0], [...lines].sort((a, b) => b.length - a.length)[0]]) { const r = s ? locate(t, s) : []; if (r.length) return r; } return [];
}

/** The same with the whole line they stand in, from its first letter to its last, also over two columns: a mark goes outside of that. */
async function lineOf(page, text) {
  const [rects, t] = await Promise.all([placeOf(page, text), page.exact()]); if (!rects.length) return null; const [, a, , b] = rects[0], on = t.items.filter(i => i.s.trim() && Math.min(i.box[3], b) - Math.max(i.box[1], a) > (b - a) * 0.3).map(i => i.box);
  return { at: rects[0], line: [Math.min(rects[0][0], ...on.map(x => x[0])), a, Math.max(rects[0][2], ...on.map(x => x[2])), b] };
}

/** @param {{doc:()=>object, list:(n:number)=>{id:string, text:string, question:string}[], repaint:(n:number)=>void}} o */
export function setupAsks(o) {
  let of = null, known = new Map(); const SIZE = 24;
  return {
    /** The text of the file has changed. */
    forget() { known = new Map(); },
    /** The marks of one page, for its overlay. Those that would lie on each other become one with a number. */
    html(n, pg, s) {
      const d = o.doc(), out = []; if (d !== of) { of = d; known = new Map(); } const map = known;
      for (const q of o.list(n)) {
        if (!map.has(q.id)) { map.set(q.id, null); d.page(n).then(p => lineOf(p, q.text)).then(r => { if (known !== map || !r) return; map.set(q.id, r); o.repaint(n); }, () => { }); }
        const r = map.get(q.id); if (!r) continue; const first = pg.toView(r.at, s), row = pg.toView(r.line, s), W = pg.w * s;
        const left = first.x + first.w / 2 < W / 2, x = left ? Math.max(2, row.x - SIZE - 6) : Math.min(W - SIZE - 2, row.x + row.w + 6), y = first.y + first.h / 2 - SIZE / 2, same = out.find(m => Math.abs(m.x - x) < SIZE && Math.abs(m.y - y) < SIZE - 4);
        if (same) same.qs.push(q); else out.push({ x, y, qs: [q] });
      }
      return out.map(m => `<button type="button" class="qm" data-qs="${esc(m.qs.map(q => q.id).reverse().join(' '))}" style="left:${m.x}px;top:${m.y}px" title="${esc('問過：' + m.qs.map(q => q.question.slice(0, 60)).join('\n問過：'))}" aria-label="打開在這裡問過的問題">${icon('ask')}${m.qs.length > 1 ? `<b>${m.qs.length}</b>` : ''}</button>`).join('');
    },
  };
}

/** The questions of the conversation on screen, follow-ups under the one they belong to. */
export function listHtml(log, turns, now, ed) {
  let k = 0; const by = new Map(turns.map(t => [t.id, t]));
  return [...log.querySelectorAll('.u[data-u]')].map(u => {
    const t = by.get(u.dataset.u); if (!t) return ''; let deep = 0; for (let f = u.closest('.fu'); f; f = f.parentElement.closest('.fu')) deep++;
    const q = t.quote; return `<button type="button" data-to="${esc(t.id)}" style="--d:${Math.min(deep, 3)}"${t.id === now ? ' aria-current="true"' : ''}><i>${deep ? '↳' : ++k}</i><span>${esc(t.question)}</span>${q ? `<em>${quoteHtml(q.text.replace(/\s+/g, ' '), t.ed || ed || (!q.page && q.from !== 'marks'), 80)}</em>` : ''}${q?.page ? `<small>第 ${q.page} 頁</small>` : ''}</button>`;
  }).join('');
}
