// The scrolling page view: all pages below each other, but only those near the window exist in the document.
// A page is a .pg element with, from back to front: canvas, .hl (coloured marks), .tl (selectable text), .an (links), .ov (frames).
// Pages stand in rows of one or two. The rows follow each other downwards, or sideways: then each row has a window of its own and the wheel turns it over.
const GAP = 14, PAD = 16, SPINE = 6, KEEP = 0.75; // keep this many windows before and after ready
const LAYERS = ['hl', 'tl', 'an', 'ov'];

/**
 * @param {HTMLElement} vp    the scrolling window
 * @param {HTMLElement} host  holds the pages
 * @param {{paint:(n:number,p:object)=>void, links:(n:number,p:object)=>void, moved:()=>void, failed:()=>void}} on
 * @param {{two:boolean, cover:boolean, across:boolean}} look  two pages side by side, the first one alone like the cover of a book, turning sideways
 */
export function pageView(vp, host, on, look = {}) {
  let doc = null, dims = [], box = [], rows = [], zoom = 'fit', page = 1, crisp = 0, epoch = 0, running = 0; // rows: {a, z: first and last page, at, end: where its window starts and stops, top, low: its upper and lower edge}
  const live = new Map(); // page number → {n, el, hl, tl, an, ov, pg, drawn, job}
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const cols = () => (look.two && dims.length > 1 ? 2 : 1), rowNo = n => (cols() < 2 ? n - 1 : look.cover ? n >> 1 : (n - 1) >> 1);
  /** Pages of one row share a scale; a page that stands alone among pairs is as large as the others. */
  const scaleOf = n => {
    if (typeof zoom === 'number') return zoom; const k = cols(), a = k < 2 ? n : look.cover ? Math.max(1, n & ~1) : ((n - 1) & ~1) + 1, one = i => doc?.same || dims[i - 1], l = one(a), r = k > 1 && !(look.cover && a === 1) && a < dims.length ? one(a + 1) : l;
    const across = (vp.clientWidth - PAD * 2 - (k - 1) * SPINE) / (k > 1 ? l[0] + r[0] : l[0]), down = (vp.clientHeight - PAD * 2) / Math.max(l[1], r[1]); return clamp(zoom === 'fit' ? across : Math.min(across, down), 0.1, doc?.fit || 4);
  };

  function layout() {
    const W = vp.clientWidth, H = vp.clientHeight, k = cols(); rows = []; box = dims.map(([w, h], i) => { const s = scaleOf(i + 1); return { s, w: w * s, h: h * s }; });
    for (let n = 1; n <= box.length;) { const z = k > 1 && !(look.cover && n === 1) ? Math.min(n + 1, box.length) : n, l = box.slice(n - 1, z); rows.push({ a: n, z, w: l.reduce((s, b) => s + b.w, (l.length - 1) * SPINE), h: Math.max(...l.map(b => b.h)) }); n = z + 1; }
    // a page alone among pairs keeps its side: the cover on the right, a last left page on the left
    const lone = r => (k > 1 && r.a === r.z && rows.length > 1 ? (box[r.a - 1].w + SPINE) / 2 * (look.cover && r.a === 1 ? 1 : -1) : 0);
    if (look.across) {
      let x = 0; for (const r of rows) { const cell = Math.max(W, r.w + PAD * 2); Object.assign(r, { at: x, end: x + cell, top: Math.max(PAD, (H - r.h) / 2) }); r.low = r.top + r.h; let px = x + (cell - r.w) / 2 + (cell >= r.w * 2 + SPINE ? lone(r) : 0); for (let n = r.a; n <= r.z; n++) { const b = box[n - 1]; b.x = px; b.y = r.top; px += b.w + SPINE; } x += cell; }
      host.style.width = x + 'px'; tall();
    } else {
      const wide = Math.max(W, ...rows.map(r => r.w + PAD * 2)); let y = PAD; for (const r of rows) { r.top = r.at = y; y += r.h + GAP; }
      y += PAD - GAP; const up = Math.max(0, (H - y) / 2); // a short document stands in the middle
      for (const r of rows) { r.top = r.at += up; r.low = r.end = r.at + r.h; let x = (wide - r.w) / 2 + lone(r); for (let n = r.a; n <= r.z; n++) { const b = box[n - 1]; b.x = x; b.y = r.at; x += b.w + SPINE; } }
      host.style.width = wide + 'px'; host.style.height = Math.max(y, H) + 'px';
    }
    for (const p of live.values()) put(p);
  }
  /** Sideways, the height is that of the rows in the window, so a short page has nothing empty below it. */
  function tall() { const x = vp.scrollLeft, W = vp.clientWidth, seen = rows.filter(r => r.at < x + W - 1 && r.end > x + 1), h = Math.max(vp.clientHeight, ...seen.map(r => r.low + PAD)) + 'px'; if (host.style.height !== h) host.style.height = h; }
  function put(p) {
    const b = box[p.n - 1]; Object.assign(p.el.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
    p.tl.firstChild?.scaleTo?.(b.s); if (p.pg) on.paint(p.n, p);
  }
  /** Page and place in it (fractions) under a point given in window coordinates. */
  function under(x, y) {
    const r = vp.getBoundingClientRect(), py = y - r.top + vp.scrollTop, px = x - r.left + vp.scrollLeft, m = look.across ? px : py; let i = first(m); if (i && rows[i].at > m && m - rows[i - 1].end < rows[i].at - m) i--;
    let n = rows[i].a; if (n < rows[i].z && px > box[n - 1].x + box[n - 1].w + SPINE / 2) n++; const b = box[n - 1]; return { n, fx: (px - b.x) / b.w, fy: (py - b.y) / b.h };
  }
  /** Index of the first row that ends after this place along the way. */
  function first(m) { let a = 0, z = rows.length - 1; while (a < z) { const k = (a + z) >> 1; if (rows[k].end > m) z = k; else a = k + 1; } return a; }

  let asked = 0;
  const sync = () => { asked ||= requestAnimationFrame(() => { asked = 0; now(); }); };
  function now() {
    if (!doc) return;
    const from = look.across ? vp.scrollLeft : vp.scrollTop, size = look.across ? vp.clientWidth : vp.clientHeight, more = size * KEEP, need = new Set(); let best = 0, on1 = null, was = page;
    for (let i = first(from - more); i < rows.length && rows[i].at < from + size + more; i++) {
      const r = rows[i], seen = Math.min(from + size, r.end) - Math.max(from, r.at); for (let n = r.a; n <= r.z; n++) need.add(n); if (seen > best + 1) { best = seen; on1 = r; }
    }
    if (goal !== null) for (let n = rows[goal].a; n <= rows[goal].z; n++) need.add(n); else if (on1 && (page < on1.a || page > on1.z)) page = on1.a; if (look.across && goal === null) tall();
    if (!look.across && doc.kind === 'lesson' && from > 1 && from + size >= host.offsetHeight - 2) page = Math.max(page, rows.at(-1).a); // the last page may be too short to fill the window
    const held = getSelection().anchorNode;
    for (const [n, p] of live) if (!need.has(n) && !(held && p.tl.contains(held))) { p.job?.cancel(); p.el.remove(); live.delete(n); }
    for (const n of need) if (!live.has(n)) add(n);
    on.moved(page !== was); pump();
  }
  function add(n) {
    const el = document.createElement('div'); el.className = 'pg'; el.dataset.n = n; el.append(document.createElement('canvas'));
    const p = { n, el, drawn: 0, my: epoch }; for (const k of LAYERS) { p[k] = document.createElement('div'); p[k].className = k; el.append(p[k]); }
    live.set(n, p); put(p);
    const after = [...live.keys()].filter(k => k > n).sort((a, b) => a - b)[0]; host.insertBefore(el, after ? live.get(after).el : null); // same order as the pages, so a selection can run over two of them
    doc.page(n).then(pg => { if (live.get(n) !== p) return; p.pg = pg; on.paint(n, p); on.links(n, p); pump(); }, () => { if (live.get(n) === p && p.my === epoch) on.failed(); });
  }
  /** Draws what is missing or blurred, nearest to the middle of the window first, two pages at a time. */
  function pump() {
    if (!doc || performance.now() < crisp) return;
    const mid = look.across ? vp.scrollLeft + vp.clientWidth / 2 : vp.scrollTop + vp.clientHeight / 2, far = p => { const r = rows[rowNo(p.n)]; return mid < r.at ? r.at - mid : mid > r.end ? mid - r.end : 0; };
    const todo = [...live.values()].filter(p => p.pg && !p.job && Math.abs(p.drawn - box[p.n - 1].s) > 0.001).sort((a, b) => far(a) - far(b));
    while (running < 2 && todo.length) draw(todo.shift());
  }
  async function draw(p) {
    const s = box[p.n - 1].s, cv = document.createElement('canvas'), my = p.my; running++;
    try {
      p.job = p.pg.render(cv, s); await p.job.done; if (live.get(p.n) !== p) return;
      p.el.querySelector('canvas').replaceWith(cv); p.drawn = s; p.el.dataset.ready = '1';
      if (!p.tl.firstChild) { const tl = await p.pg.textLayer(box[p.n - 1].s, cv, s); if (live.get(p.n) === p && !p.tl.firstChild) { p.tl.append(tl); tl.scaleTo(box[p.n - 1].s); } }
    } catch (e) { if (e?.name !== 'RenderingCancelledException' && my === epoch) { console.warn(e); p.drawn = s; on.failed(); } }
    finally { p.job = null; running--; pump(); }
  }
  /** The first page's size stands for all until each page has been looked at; what the reader sees stays where it is. */
  async function measure(d, my) {
    for (let a = 1; a < d.pages; a += 40) {
      const got = await Promise.all(Array.from({ length: Math.min(40, d.pages - a) }, (_, i) => d.page(a + 1 + i).then(p => [p.w, p.h], () => null))); if (my !== epoch) return;
      let changed = false; got.forEach((g, i) => { const o = dims[a + i]; if (g && (Math.abs(g[0] - o[0]) > 0.5 || Math.abs(g[1] - o[1]) > 0.5)) { dims[a + i] = g; changed = true; } });
      if (changed) hold(layout);
    }
  }
  const where = () => { if (!doc) return null; const b = box[page - 1]; return { n: page, y: (vp.scrollTop - b.y) / b.h }; };
  /** Puts the window over a row (sideways), or moves it sideways only when the page would be out of sight. */
  function aside(n) { const b = box[n - 1], r = rows[rowNo(n)], W = vp.clientWidth, mid = b.x + b.w / 2; if (look.across && r.end - r.at <= W + 1) vp.scrollLeft = r.at; else if (mid < vp.scrollLeft || mid > vp.scrollLeft + W) vp.scrollLeft = b.x - PAD; if (look.across) tall(); }
  function back(at) { if (!doc) return; stop(); const n = clamp(at.n, 1, box.length), b = box[n - 1], was = page; page = n; aside(n); vp.scrollTop = b.y + (at.y ?? 0) * b.h - (at.y === undefined ? 8 : 0); now(); if (page !== was) on.moved(true); }
  function hold(fn) { const at = where(); fn(); if (at) back(at); }

  /* turning over */
  let goal = null, late = 0, spun = 0, turned = 0, moved = 0; // goal: the row a turn is on its way to
  const stop = () => { goal = null; clearTimeout(late); }, still = matchMedia('(prefers-reduced-motion:reduce)');
  /** One row on or back. Back over the upper edge of a long page (`low`) means its lower end. */
  function turn(d, low = false) {
    if (!doc) return; const i = clamp((goal ?? rowNo(page)) + d, 0, rows.length - 1), r = rows[i]; if (!look.across) return back({ n: r.a });
    if (goal === null && i === rowNo(page)) return; goal = i; page = r.a; clearTimeout(late); late = setTimeout(stop, 1200); const x = r.end - r.at <= vp.clientWidth + 1 ? r.at : d > 0 ? r.at : r.end - vp.clientWidth;
    host.style.height = Math.max(vp.clientHeight, parseFloat(host.style.height), r.low + PAD) + 'px'; vp.scrollTo({ left: x, top: low && d < 0 ? r.low + PAD - vp.clientHeight : 0, behavior: still.matches ? 'auto' : 'smooth' }); now(); on.moved(true);
  }
  /** How far the page in the window still goes on in this direction. */
  const room = dy => { const r = rows[goal ?? rowNo(page)]; return dy > 0 ? r.low + PAD - vp.scrollTop - vp.clientHeight : vp.scrollTop; };
  vp.addEventListener('wheel', e => {
    if (!doc || !look.across || e.ctrlKey || e.defaultPrevented) return; const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY), d = sideways ? e.deltaX : e.deltaY, r = rows[goal ?? rowNo(page)], t = performance.now(); if (!d) return;
    const left = sideways ? (d > 0 ? r.end - vp.scrollLeft - vp.clientWidth : vp.scrollLeft - r.at) : room(d); if (goal === null && left > 1) { moved = t; spun = 0; return; } // the page itself goes on
    e.preventDefault(); if (t - moved < 250 || t - turned < 220) return; // the end of a long page is not run over, and one push is one page
    spun = Math.sign(spun) === Math.sign(d) ? spun + d : d; if (Math.abs(spun) * (e.deltaMode ? 40 : 1) < 40) return; spun = 0; turned = t; turn(Math.sign(d), !sideways);
  }, { passive: false });
  /** Let go between two rows: the nearer one comes into the window. */
  vp.addEventListener('scrollend', () => { stop(); if (!doc || !look.across) return; const x = vp.scrollLeft, W = vp.clientWidth, r = rows[rowNo(page)]; if (r.end - r.at <= W + 1 ? Math.abs(x - r.at) > 1 : x < r.at - 1 || x > r.end - W + 1) vp.scrollTo({ left: clamp(x, r.at, r.end - W), behavior: still.matches ? 'auto' : 'smooth' }); now(); });

  vp.addEventListener('scroll', sync, { passive: true });
  let size = '';
  new ResizeObserver(() => { const s = `${vp.clientWidth}x${vp.clientHeight}`; if (s === size || !doc) return; size = s; hold(layout); }).observe(vp);
  return {
    live, where, back, scaleOf, under,
    get page() { return page; }, get zoom() { return zoom; }, get scale() { return box[page - 1]?.s || 1; }, turn,
    /** The last page in the window's row, and whether there is another row in a direction. */
    get last() { return rows[rowNo(page)]?.z || page; }, more: d => { const i = rowNo(page) + d; return i >= 0 && i < rows.length; },
    /** Scroll by so many pixels; sideways, where the page ends the next one comes. */
    by(dy, smooth) { if (!doc) return; if (look.across && (goal !== null || room(dy) <= 1)) return turn(Math.sign(dy), true); vp.scrollBy({ top: dy, behavior: smooth ? 'smooth' : 'auto' }); },
    /** The page the reader is at, of the two in the window. */
    touch(n) { const r = rows[rowNo(page)]; if (!r || n === page || n < r.a || n > r.z) return; page = n; on.moved(true); },
    /** Other rows or another way to go through them; what is being read stays. */
    arrange(to, z = zoom) { if (Object.keys(to).every(k => look[k] === to[k]) && z === zoom) return; stop(); if (!doc) { Object.assign(look, to); return; } const at = where(); Object.assign(look, to); zoom = z; host.style.height = ''; vp.scrollLeft = 0; layout(); back(z === 'page' ? { n: at.n } : at); },
    get doc() { return doc; },
    /** The file is about to be closed: the pages stay on screen until the next file is ready, but nothing more happens to them. */
    freeze() { epoch++; doc = null; },
    async load(d, at, z) {
      const my = ++epoch, n = clamp(at.n, 1, d.pages); let one, here;
      try { one = await d.page(1); here = n > 1 && await d.page(n).catch(() => null); } catch (e) { if (my === epoch) throw e; return; }
      if (my !== epoch) return; // from here on without waiting, so nobody sees pages and places of two files mixed
      for (const p of live.values()) { p.job?.cancel(); p.el.remove(); } live.clear(); host.dataset.doc = d.kind; host.dataset.ed = d.set?.kind || '';
      doc = d; zoom = z; page = n; dims = d.sizes || Array.from({ length: d.pages }, () => [one.w, one.h]);
      if (here) dims[n - 1] = [here.w, here.h];
      size = `${vp.clientWidth}x${vp.clientHeight}`; layout(); back(at); if (!d.sizes) measure(d, my);
    },
    /** A page got longer or shorter at the bottom of what is seen; nothing above that moves. */
    async regrow(n) { const my = epoch, pg = await doc.page(n); if (my !== epoch) return; dims[n - 1] = [pg.w, pg.h]; const y = vp.scrollTop; layout(); vp.scrollTop = y; now(); },
    clear() { epoch++; for (const p of live.values()) { p.job?.cancel(); p.el.remove(); } live.clear(); doc = null; },
    /** Zoom, keeping the given window point (or the middle) on the same spot of the page. */
    setZoom(z, x, y) {
      if (!doc) return;
      const r = vp.getBoundingClientRect(); x ??= r.left + vp.clientWidth / 2; y ??= r.top + vp.clientHeight / 2;
      stop(); const u = under(x, y); zoom = z; layout(); const b = box[u.n - 1], w = rows[rowNo(u.n)];
      vp.scrollLeft = look.across && w.end - w.at <= vp.clientWidth + 1 ? w.at : b.x + u.fx * b.w - (x - r.left); if (look.across) tall(); vp.scrollTop = b.y + u.fy * b.h - (y - r.top);
      crisp = performance.now() + 140; setTimeout(pump, 150); now();
    },
    /** Bring a rectangle (document coordinates) into view, or the top of the page without one. */
    async show(n, rect, block = 'center') {
      if (!doc) return; if (!rect) return back({ n });
      const my = epoch, pg = await doc.page(n); if (my !== epoch) return; const b = box[n - 1], v = pg.toView(rect, b.s), top = b.y + v.y, left = b.x + v.x;
      if (block === 'nearest' && top > vp.scrollTop + 8 && top + v.h < vp.scrollTop + vp.clientHeight - 8 && (!look.across || rowNo(page) === rowNo(n))) return page = n, undefined;
      stop(); page = n; if (look.across) aside(n);
      vp.scrollTop = block === 'top' ? top - 24 : top - Math.max(24, (vp.clientHeight - v.h) / 2);
      if (left < vp.scrollLeft || left + v.w > vp.scrollLeft + vp.clientWidth) vp.scrollLeft = left - Math.max(16, (vp.clientWidth - v.w) / 2);
      now();
    },
    repaint(n) { if (doc) for (const p of live.values()) if (p.pg && (!n || p.n === n)) on.paint(p.n, p); },
    at: el => live.get(+el?.closest?.('.pg')?.dataset.n) || null,
  };
}
