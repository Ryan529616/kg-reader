// The mind map of a file: its points as a tree that lies over the pages. One point or several can be picked and asked about; what is under a picked point goes along.
import { esc, icon, txt } from './render.js';
const GAP = [26, 11, 6, 6, 6, 6], STEP = 38, ROOM = 1000, PAD = 34, LEAST = 0.35, EASY = 0.8, MOST = 2;
export const MAPASK = ['解釋這一點', '解釋這幾點', '這幾點之間有什麼關係？'];

/** What goes along with a question: the picked points, where they are in the tree, and everything below them. */
export function pickedText(nodes, ids) {
  const by = new Map(nodes.map(n => [n.id, n])), kids = id => nodes.filter(n => n.up === id), line = n => `${n.title}${n.page ? `（第 ${n.page} 頁）` : ''}${n.note ? `：${n.note}` : ''}`;
  const below = (id, d) => kids(id).flatMap(k => ['  '.repeat(d) + '- ' + line(k), ...below(k.id, d + 1)]), path = n => { const out = []; for (let x = by.get(n.up); x; x = by.get(x.up)) out.unshift(x.title); return out.join(' › '); };
  return ids.map(id => by.get(id)).filter(Boolean).map(n => [`【${line(n)}】`, path(n) && `上層：${path(n)}`, ...(kids(n.id).length ? ['底下：', ...below(n.id, 1)] : [])].filter(Boolean).join('\n')).join('\n\n').slice(0, 5800);
}

/**
 * @param {HTMLElement} el
 * @param {{map:()=>object|null, draw:(under?:string)=>Promise<void>, stop:()=>void, job:()=>object|null, swap:()=>Promise<void>, ask:(q:string, about:object)=>void, quote:(about:object)=>void, source:(n:number, q:string)=>void,
 *   cite:(n:number, q:string)=>string, asked:()=>Map<string, string[]>, open:(ids:string[], now:string)=>string, sends:()=>string, shown:(on:boolean)=>void}} o
 */
export function setupMap(el, o) {
  const sel = new Set(), shut = new Map(), tried = new Set(); let on = false, of = null, scale = 1, free = false, fresh = true, box = { w: 0, h: 0 }, at = '', last = null, pan = null; // shut: map → ids of closed points; free: the reader chose the zoom; fresh: put the whole map in view at the next drawing
  el.innerHTML = `<div class="mh"><b>心智圖</b><span class="minfo"></span><span class="mt"></span></div><div class="mv" tabindex="-1"><div class="ms" role="tree" aria-label="心智圖" aria-multiselectable="true"></div></div><div class="ma" role="toolbar" aria-label="選到的節點" hidden></div>`;
  const [head, view, bar] = el.children, sheet = view.firstElementChild, map = () => o.map(), closed = () => { const m = map(); if (!m) return new Set(); const k = m.at; if (!shut.has(k)) shut.set(k, new Set()); return shut.get(k); };
  const tree = m => { const by = new Map(m.nodes.map(n => [n.id, n])), kids = new Map(m.nodes.map(n => [n.id, []])); for (const n of m.nodes) kids.get(n.up)?.push(n); return { by, kids, root: m.nodes[0] }; };
  const count = (t, id) => t.kids.get(id).reduce((n, k) => n + 1 + count(t, k.id), 0), inside = (t, id) => { for (let n = t.by.get(t.by.get(id)?.up); n; n = t.by.get(n.up)) if (sel.has(n.id)) return true; return false; };

  function draw() {
    if (!on) return; const m = map(), job = o.job(); const hold = m && !fresh && of === m.at && node(at)?.getBoundingClientRect(); if (of !== m?.at) { of = m?.at; free = false; fresh = true; at = m?.nodes[0]?.id || ''; } el.classList.toggle('none', !m);
    head.querySelector('.minfo').textContent = m ? `${m.nodes.length} 個節點${m.omitted ? `，檔案太長，有 ${m.omitted} 頁沒看` : ''}` : '';
    head.querySelector('.mt').innerHTML = (m ? (job ? `<span class="mj">${icon('new')}<span>${job.under ? '正在展開' : '正在重畫'} <span class="sec" data-t0="${job.t0}"></span></span></span><button type="button" data-m="stop">停止</button>` : `${m.old ? '<button type="button" data-m="swap" title="回到重畫之前的那一張，再按一次換回來">換回上一張</button>' : ''}<button type="button" data-m="draw" title="重新讀一次整份文字，畫一張新的。現在這張會留著。">重畫</button>`) + `<button type="button" data-m="all"></button><i></i><button type="button" class="sq" data-m="out" aria-label="縮小" title="縮小（−）">${icon('minus')}</button><button type="button" class="pc" data-m="fit" title="整張放進畫面（0）"></button><button type="button" class="sq" data-m="in" aria-label="放大" title="放大（+）">${icon('plus')}</button><i></i>` : '') + `<button type="button" class="sq" data-m="x" aria-label="關閉心智圖" title="回到頁面（Esc）">${icon('close')}</button>`;
    if (!m) { sel.clear(); sheet.style.cssText = ''; sheet.innerHTML = `<div class="m0">${job ? `<p><b>正在讀整份文字，整理成心智圖</b></p><p class="dim"><span class="sec" data-t0="${job.t0}"></span>，通常要一分鐘左右。可以先關掉回去讀，畫好會通知你。</p><button type="button" class="ln" data-m="stop">停止</button>` : `<p><b>把這份文件整理成一張圖</b></p><p class="dim">從主題往下展開成一層一層的重點，每一點都能跳回原文。點一個或多個節點，就能針對它們發問。</p><button type="button" class="pri" data-m="draw">畫心智圖</button><p class="msend">${esc(o.sends())}</p>`}</div>`; return tools(); }
    const t = tree(m), off = closed(), asked = o.asked(); for (const id of [...sel]) if (!t.by.has(id)) sel.delete(id);
    const seen = []; (function walk(n, d) { seen.push([n, d]); if (!off.has(n.id)) for (const k of t.kids.get(n.id)) walk(k, d + 1); })(t.root, 0); if (!seen.some(([n]) => n.id === at)) at = t.root.id;
    sheet.innerHTML = `<div class="mtree" role="none"><svg aria-hidden="true"></svg>` + seen.map(([n, d]) => { const k = t.kids.get(n.id).length, c = off.has(n.id), a = asked.get(n.id); return `<div class="mn l${Math.min(d, 3)}" role="treeitem" data-n="${n.id}" tabindex="${n.id === at ? 0 : -1}" aria-level="${d + 1}"${k && d ? ` aria-expanded="${!c}"` : ''}><span>${txt(n.title)}</span>${n.note && d ? `<small>${txt(n.note)}${n.page ? ' ' + o.cite(n.page, n.quote) : ''}</small>` : n.page && d ? `<small>${o.cite(n.page, n.quote)}</small>` : ''}${k && d ? `<button type="button" class="mfold" tabindex="-1" data-k="${n.id}" aria-label="${c ? '展開' : '收起'}" title="${c ? `展開底下 ${count(t, n.id)} 個` : '收起底下的'}">${c ? count(t, n.id) : icon('minus')}</button>` : ''}${a ? `<button type="button" class="qm mq" tabindex="-1" data-a="${esc(a.join(' '))}" aria-label="打開問過這一點的問答" title="問過這一點">${icon('ask')}${a.length > 1 ? `<b>${a.length}</b>` : ''}</button>` : ''}</div>`; }).join('') + '</div>';
    if (place(t, off) && !tried.has(m.at)) { tried.add(m.at); const deep = seen.filter(([n, d]) => d === 2 && t.kids.get(n.id).length && !off.has(n.id)); if (deep.length) { for (const [n] of deep) off.add(n.id); fresh = true; return draw(); } } // on a small screen the last level starts closed, so that the words can be read
    const now = hold && node(at)?.getBoundingClientRect(); if (now) { view.scrollLeft += now.left - hold.left; view.scrollTop += now.top - hold.top; } // the point the reader is at stays where it is
    tried.add(m.at); head.querySelector('[data-m=all]').textContent = m.nodes.some(n => n.up && n.up !== t.root.id && t.kids.get(n.id).length && off.has(n.id)) || t.kids.get(t.root.id).some(n => off.has(n.id)) ? '全部展開' : '只看主枝'; tools();
  }

  /** Where every point stands: the root in the middle and its limbs on both sides, or to the right only where there is no room for that. */
  function place(t, off) {
    const els = new Map([...sheet.querySelectorAll('.mn')].map(e => [e.dataset.n, e])), size = new Map([...els].map(([id, e]) => [id, { w: e.offsetWidth, h: e.offsetHeight }])), kids = id => (off.has(id) ? [] : t.kids.get(id)), H = new Map(), pos = new Map();
    const gap = d => GAP[Math.min(d, GAP.length - 1)], tall = (id, d) => { const k = kids(id), inner = k.reduce((s, c) => s + tall(c.id, d + 1) + gap(d), -gap(d)), h = Math.max(size.get(id).h, inner); H.set(id, h); return h; };
    const limbs = kids(t.root.id); limbs.forEach(l => tall(l.id, 1)); const sum = l => l.reduce((s, c) => s + H.get(c.id) + gap(0), -gap(0)); let right = limbs, left = [];
    if (view.clientWidth >= ROOM && limbs.length > 2) { let k = 1; while (k < limbs.length - 1 && Math.max(sum(limbs.slice(0, k + 1)), sum(limbs.slice(k + 1))) <= Math.max(sum(limbs.slice(0, k)), sum(limbs.slice(k)))) k++; right = limbs.slice(0, k); left = limbs.slice(k); }
    const root = size.get(t.root.id), lines = []; pos.set(t.root.id, { x: -root.w / 2, y: -root.h / 2, side: 0 });
    for (const [side, list] of [[1, right], [-1, left]]) {
      const wide = []; (function look(l, d) { for (const n of l) { wide[d] = Math.max(wide[d] || 0, size.get(n.id).w); look(kids(n.id), d + 1); } })(list, 0); const x = [root.w / 2 + STEP]; for (let d = 1; d < wide.length; d++) x[d] = x[d - 1] + wide[d - 1] + STEP;
      const put = (n, d, y0) => {
        const s = size.get(n.id), h = H.get(n.id), k = kids(n.id), inner = k.reduce((a, c) => a + H.get(c.id) + gap(d + 1), -gap(d + 1)); let y = y0 + (h - inner) / 2; for (const c of k) { put(c, d + 1, y); y += H.get(c.id) + gap(d + 1); }
        const mid = c => pos.get(c.id).y + size.get(c.id).h / 2, top = k.length ? (mid(k[0]) + mid(k.at(-1)) - s.h) / 2 : y0 + (h - s.h) / 2; pos.set(n.id, { x: side > 0 ? x[d] : -x[d] - s.w, y: Math.max(y0, Math.min(y0 + h - s.h, top)), side });
      };
      let y = -sum(list) / 2; for (const l of list) { put(l, 0, y); y += H.get(l.id) + gap(0); }
    }
    const all = [...pos].map(([id, p]) => ({ ...p, ...size.get(id) })), x0 = Math.min(...all.map(p => p.x)), y0 = Math.min(...all.map(p => p.y)); box = { w: Math.max(...all.map(p => p.x + p.w)) - x0, h: Math.max(...all.map(p => p.y + p.h)) - y0 };
    for (const [id, p] of pos) { const e = els.get(id); p.x -= x0; p.y -= y0; e.style.left = p.x + 'px'; e.style.top = p.y + 'px'; e.classList.toggle('lt', p.side < 0); }
    for (const [id, p] of pos) { const n = t.by.get(id), u = pos.get(n.up); if (!u) continue; const s = size.get(id), z = size.get(n.up), ax = p.side > 0 ? u.x + z.w : u.x, ay = u.y + z.h / 2, bx = p.side > 0 ? p.x : p.x + s.w, by = p.y + s.h / 2, c = (bx - ax) / 2; lines.push(`<path data-l="${id}" d="M${ax} ${ay}C${ax + c} ${ay} ${bx - c} ${by} ${bx} ${by}"/>`); }
    const svg = sheet.querySelector('.mtree>svg'); svg.setAttribute('width', box.w); svg.setAttribute('height', box.h); svg.innerHTML = lines.join(''); last = pos; if (fresh && !free) fit(); else zoom(scale); fresh = false;
    return !free && room() < EASY;
  }
  /** Keeps the point under (x, y) of the view where it is; without it, the middle. */
  function zoom(to, x = view.clientWidth / 2, y = view.clientHeight / 2) {
    const old = scale, m = () => [Math.max(PAD, (view.clientWidth - box.w * scale) / 2), Math.max(PAD, (view.clientHeight - box.h * scale) / 2)], [mx, my] = m(), px = (view.scrollLeft + x - mx) / old, py = (view.scrollTop + y - my) / old;
    scale = Math.max(LEAST, Math.min(MOST, to)); const [nx, ny] = m(); sheet.style.cssText = `width:${box.w * scale + nx * 2}px;height:${box.h * scale + ny * 2}px;--x:${nx}px;--y:${ny}px;--s:${scale}`; view.scrollLeft = px * scale + nx - x; view.scrollTop = py * scale + ny - y; const p = head.querySelector('.pc'); if (p) p.textContent = Math.round(scale * 100) + '%';
  }
  const room = () => Math.min(1, (view.clientWidth - PAD) / box.w, (view.clientHeight - PAD) / box.h);
  function fit() { zoom(Math.max(0.7, room())); view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2; view.scrollTop = (view.scrollHeight - view.clientHeight) / 2; }
  const step = d => { free = true; zoom(Math.round((scale + d * 0.15) * 20) / 20); };

  /** Shows what is picked, on the points and in the bar. */
  function tools() {
    const m = map(), t = m && tree(m); for (const e of sheet.querySelectorAll('.mn')) { const id = e.dataset.n, s = sel.has(id); e.setAttribute('aria-selected', s); e.classList.toggle('in', !s && inside(t, id)); } for (const l of sheet.querySelectorAll('path')) l.classList.toggle('on', inside(t, l.dataset.l));
    bar.hidden = !m || !sel.size; if (bar.hidden) return; const ids = picked(), n = t.by.get(ids[0]), one = ids.length === 1, more = one ? count(t, ids[0]) : 0;
    bar.innerHTML = `<span class="mw">${one ? `<b>${txt(n.title)}</b>${more ? `和底下 ${more} 個` : ''}` : `<b>${ids.length} 個節點</b>`}<small>${one ? '按住 Ctrl 再點別的，可以一起問' : ids.slice(0, 4).map(i => txt(t.by.get(i).title)).join('、') + (ids.length > 4 ? '…' : '')}</small></span><button type="button" class="pri" data-m="explain">解釋</button>${one ? '' : '<button type="button" data-m="link">有什麼關係</button>'}<button type="button" data-m="ask">自己問</button>${one && !o.job() ? '<button type="button" data-m="grow" title="回到文件裡，把這一點寫得更細">再往下展開</button>' : ''}<button type="button" class="sq" data-m="none" aria-label="取消選取" title="取消選取（Esc）">${icon('close')}</button>`;
  }
  /** Picked points in the order of the map. */
  const picked = () => map().nodes.filter(n => sel.has(n.id)).map(n => n.id), about = () => { const m = map(), ids = picked(), by = new Map(m.nodes.map(n => [n.id, n])); return { from: 'map', text: pickedText(m.nodes, ids), names: ids.map(i => by.get(i).title).join('、').slice(0, 290), nodes: ids.slice(0, 60) }; };
  function pick(id, add) { if (add) { if (!sel.delete(id)) sel.add(id); } else { const only = sel.size === 1 && sel.has(id); sel.clear(); if (!only) sel.add(id); } focus(id); tools(); }
  function focus(id) { at = id; for (const e of sheet.querySelectorAll('.mn')) e.tabIndex = e.dataset.n === id ? 0 : -1; const e = node(id); e?.focus({ preventScroll: true }); if (e) see(e); }
  const node = id => sheet.querySelector(`.mn[data-n="${CSS.escape(id)}"]`);
  function see(e) { const r = e.getBoundingClientRect(), v = view.getBoundingClientRect(), low = v.bottom - (bar.hidden ? 12 : 84); if (r.top < v.top + 12) view.scrollTop += r.top - v.top - 12; else if (r.bottom > low) view.scrollTop += Math.min(r.bottom - low, r.top - v.top - 12); if (r.left < v.left + 12) view.scrollLeft += r.left - v.left - 12; else if (r.right > v.right - 12) view.scrollLeft += r.right - v.right + 12; }
  /** Opens or closes a point; it stays where it is on the screen. */
  function fold(id) { const off = closed(); if (!off.delete(id)) off.add(id); at = id; draw(); }

  const act = {
    draw: () => o.draw(), stop: () => o.stop(), swap: () => o.swap(), x: () => show(false), out: () => step(-1), in: () => step(1), fit: () => { free = false; fit(); }, none: () => { sel.clear(); tools(); },
    all: () => { const m = map(), t = tree(m), off = closed(), open = off.size; off.clear(); if (!open) for (const l of t.kids.get(t.root.id)) if (t.kids.get(l.id).length) off.add(l.id); fresh = true; draw(); },
    explain: () => o.ask(MAPASK[sel.size > 1 ? 1 : 0], about()), link: () => o.ask(MAPASK[2], about()), ask: () => o.quote(about()), grow: () => o.draw(picked()[0]),
  };
  el.addEventListener('click', e => {
    const b = e.target.closest('button'), n = e.target.closest('.mn'); if (b?.dataset.m) return act[b.dataset.m]?.(); if (b?.dataset.k) return fold(b.dataset.k);
    if (b?.dataset.a) { b.dataset.now = o.open(b.dataset.a.split(' '), b.dataset.now || ''); return; } if (b?.classList.contains('ct')) return o.source(+b.dataset.p, b.dataset.q); if (b) return;
    if (n) return pick(n.dataset.n, e.ctrlKey || e.metaKey || e.shiftKey); if (view.contains(e.target) && !pan?.moved && sel.size) act.none();
  });
  el.addEventListener('dblclick', e => { const n = e.target.closest('.mn'); if (n && !e.target.closest('button') && n.getAttribute('aria-expanded')) { sel.clear(); fold(n.dataset.n); } });
  view.addEventListener('pointerdown', e => { if (e.button || e.pointerType === 'touch' || !map() || e.target.closest('.mn')) return; pan = { x: e.clientX, y: e.clientY, l: view.scrollLeft, t: view.scrollTop, id: e.pointerId }; });
  view.addEventListener('pointermove', e => { if (!pan || !(e.buttons & 1)) return; if (!pan.moved && Math.hypot(e.clientX - pan.x, e.clientY - pan.y) < 4) return; if (!pan.moved) { pan.moved = true; view.setPointerCapture(pan.id); view.classList.add('drag'); } view.scrollLeft = pan.l - e.clientX + pan.x; view.scrollTop = pan.t - e.clientY + pan.y; });
  for (const k of ['pointerup', 'pointercancel']) view.addEventListener(k, () => { view.classList.remove('drag'); const p = pan; setTimeout(() => { if (pan === p) pan = null; }); });
  view.addEventListener('wheel', e => { if (!(e.ctrlKey || e.metaKey) || !map()) return; e.preventDefault(); free = true; const r = view.getBoundingClientRect(); zoom(scale * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  new ResizeObserver(() => { if (on && map()) { const two = !!sheet.querySelector('.lt'), can = view.clientWidth >= ROOM; if (two !== can) { fresh = true; draw(); } else if (!free) fit(); else zoom(scale); } }).observe(view);

  /** The next point in a direction, as it stands on the screen. */
  function beside(key) {
    const p = last?.get(at), c = p && node(at), m = map(); if (!p) return null; const t = tree(m), n = t.by.get(at), out = key === 'ArrowRight' ? 1 : -1, open = !closed().has(at), mid = id => last.get(id).y + (node(id)?.offsetHeight || 0) / 2;
    if (key === 'ArrowUp' || key === 'ArrowDown') { const d = key === 'ArrowDown' ? 1 : -1, x = p.x + (p.side < 0 ? c.offsetWidth : 0), like = [...last].filter(([id, q]) => id !== at && q.side === p.side && Math.abs(q.x + (q.side < 0 ? node(id).offsetWidth : 0) - x) < 4 && (mid(id) - mid(at)) * d > 0); return like.sort((a, b) => (mid(a[0]) - mid(b[0])) * d)[0]?.[0]; }
    if (p.side && out !== p.side) return n.up; const k = open ? t.kids.get(at).filter(x => last.get(x.id)?.side === (p.side || out)) : []; return k.sort((a, b) => Math.abs(mid(a.id) - mid(at)) - Math.abs(mid(b.id) - mid(at)))[0]?.id;
  }
  function show(to) { if (on === to) return; on = to; el.hidden = !to; if (to) { of = undefined; const keep = free; draw(); free = keep; (node(at) || view).focus({ preventScroll: true }); } else sel.clear(); o.shown(to); }
  return {
    show, draw, get on() { return on; },
    /** Brings some points into view, picked. */
    point(ids) { const m = map(); show(true); if (!m) return; const t = tree(m), off = closed(); sel.clear(); for (const id of ids) if (t.by.has(id)) { sel.add(id); for (let n = t.by.get(t.by.get(id).up); n; n = t.by.get(n.up)) off.delete(n.id); } draw(); const f = [...sel][0]; if (f) focus(f); },
    /** New points were added below one. */
    grown(id) { closed().delete(id); if (map().nodes.some(n => n.id === id)) at = id; draw(); const e = node(id); if (!e) return; const kid = map().nodes.filter(n => n.up === id).map(n => node(n.id)).filter(Boolean); for (const x of [...kid.reverse(), e]) see(x); },
    /** A key while nothing is being typed. True when it was for the map. */
    key(e) {
      if (e.key === 'Escape') { if (sel.size) act.none(); else show(false); return true; } if (!map() || e.altKey) return !e.ctrlKey && !e.metaKey && !e.altKey && /^(Arrow|Page|Home|End)/.test(e.key);
      if (e.key.startsWith('Arrow')) { const to = beside(e.key); if (to) focus(to); return true; } if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest?.('button')) { pick(at, e.ctrlKey || e.metaKey || e.shiftKey || e.key === ' '); return true; }
      if (e.ctrlKey || e.metaKey) return false; if (e.key === '+' || e.key === '=') { step(1); return true; } if (e.key === '-') { step(-1); return true; } if (e.key === '0') { act.fit(); return true; } return /^(Page|Home|End|[bhsBHS]$|Digit)/.test(e.key);
    },
  };
}
