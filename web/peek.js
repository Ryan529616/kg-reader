// The small preview that opens when the mouse rests on a citation, a figure number, a link or a page number in an answer.
import { esc } from './render.js';
const WAIT = 280, LINGER = 220, MAX_W = 520, MAX_H = 360;

/**
 * @param {HTMLElement} el
 * @param {{doc:()=>object, go:(part:object)=>void}} o
 */
export function setupPeek(el, { doc, go }) {
  let now = null, open = 0, shut = 0, urls = [];
  function close() { clearTimeout(open); clearTimeout(shut); now = null; el.hidden = true; el.innerHTML = ''; for (const u of urls) URL.revokeObjectURL(u); urls = []; }
  /** The mouse is on something. `key` tells one thing from another, `box` is its place in the window, `what()` finds the preview: {title, parts}, {text}, or {html} that is safe to show. */
  function over(key, box, what) {
    clearTimeout(shut); if (now?.key === key) return; if (now) close(); const my = now = { key, box: { left: box.left, top: box.top, bottom: box.bottom, right: box.right } };
    open = setTimeout(async () => { try { const w = await what(); if (now !== my || !w) return; if (w.text) return say(my, w.text); if (w.html) { el.innerHTML = w.html; if (w.node) el.append(w.node); return place(my); } if (w.parts.length) await show(my, w); } catch (e) { console.warn(e); } }, WAIT);
  }
  /** It has left; the way from the thing to the preview takes a moment. */
  function out() { if (!now) return; if (el.hidden) return close(); clearTimeout(shut); shut = setTimeout(close, LINGER); }

  function place(my) {
    el.hidden = false; const W = el.offsetWidth, H = el.offsetHeight, up = my.box.top - H - 8, down = my.box.bottom + 8;
    el.style.left = Math.max(8, Math.min((my.box.left + my.box.right - W) / 2, innerWidth - W - 8)) + 'px'; el.style.top = (up >= 8 ? up : Math.min(down, innerHeight - H - 8)) + 'px';
  }
  function say(my, text) { el.innerHTML = `<div class="tx">${esc(text)}</div>`; place(my); }
  async function show(my, { title, parts }) {
    const d = doc(), room = Math.min(MAX_H, Math.max(my.box.top, innerHeight - my.box.bottom) - 56), width = Math.min(MAX_W, innerWidth - 24) - 2; if (room < 60) return;
    const made = await Promise.all(parts.map(async p => {
      const pg = await d.page(p.page), v = pg.toView(p.rect, 1), s = Math.min(width / v.w, room / parts.length / v.h, 1.7), w = Math.round(v.w * s), h = Math.round(v.h * s), c = await pg.crop(p.rect, Math.max(w, h) * Math.max(1, devicePixelRatio));
      const at = r => { const q = pg.toView(r, 1); return `left:${(q.x - v.x) / v.w * 100}%;top:${(q.y - v.y) / v.h * 100}%;width:${q.w / v.w * 100}%;height:${q.h / v.h * 100}%`; };
      return { p, w, h, blob: c.blob, marks: (p.marks || []).map(r => `<u style="${at(r)}"></u>`).join('') };
    }));
    if (now !== my || doc() !== d) return;
    el.innerHTML = `<p>${esc(title)}</p>${made.map((m, i) => { const u = URL.createObjectURL(m.blob); urls.push(u); return `<button type="button" data-i="${i}" title="跳到這裡" style="width:${m.w}px;height:${m.h}px"><img src="${u}" alt="">${m.marks}</button>`; }).join('')}`;
    my.parts = parts; place(my);
  }
  el.onpointerenter = () => clearTimeout(shut); el.onpointerleave = out;
  el.onclick = e => { const b = e.target.closest('[data-i]'), p = b && now?.parts?.[+b.dataset.i]; if (p) { close(); go(p); } };
  addEventListener('pointerdown', e => { if (now && !el.contains(e.target)) close(); }, true); addEventListener('blur', close);
  return { over, out, close, get on() { return !el.hidden; }, get first() { return now?.parts?.[0]; } };
}
