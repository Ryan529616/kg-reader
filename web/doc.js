// Document layer: opens a PDF or an image and gives pages with one shared interface.
// Boxes are kept in document coordinates (PDF points, origin bottom-left; image pixels, origin top-left),
// so they stay put at any zoom and the crop is always re-rendered from the source, never taken from the screen.
import * as pdfjs from '/vendor/pdfjs/legacy/build/pdf.min.mjs';
import { letterHeight, splitWords, stretch } from './words.js';
import { original, read } from './pdfsave.js';
pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/legacy/build/pdf.worker.min.mjs';

export const CROP_LONG_EDGE = 1800;
const MAX_CROP_BYTES = 3.5e6, MAX_CANVAS = 16e6, CSS_PER_PT = 96 / 72;

export class DocError extends Error { }
const mb = n => Math.round(n / 1048576) + ' MB';
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const norm = ([a, b, c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
const blobOf = (cv, type, q) => new Promise((ok, no) => cv.toBlob(b => (b ? ok(b) : no(new DocError('裁切圖產生失敗。'))), type, q));
async function encode(cv) {
  let b = await blobOf(cv, 'image/png');
  // noisy scans make huge PNGs; a high-quality JPEG keeps them under the upload limit
  for (const q of [0.92, 0.8]) if (b.size > MAX_CROP_BYTES) b = await blobOf(cv, 'image/jpeg', q);
  return { blob: b, mime: b.type, w: cv.width, h: cv.height };
}
/** Whole page as a JPEG, for questions about the document. */
async function shot(cv) { const b = await blobOf(cv, 'image/jpeg', 0.86); return { blob: b, mime: b.type }; }
const PAGE_LONG_EDGE = 1568;

export async function openFile(file, limits) {
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const isPdf = new TextDecoder('latin1').decode(head).includes('%PDF-');
  const isImg = (head[0] === 0x89 && head[1] === 0x50) || (head[0] === 0xff && head[1] === 0xd8) || new TextDecoder('latin1').decode(head.slice(8, 12)) === 'WEBP';
  if (!file.size) throw new DocError('這個檔案是空的。');
  if (!isPdf && !isImg) throw new DocError('打不開這種檔案。請選 PDF，或 PNG、JPEG、WebP 圖片。');
  const max = isPdf ? limits.pdf : limits.image;
  if (file.size > max) throw new DocError(`檔案太大（${mb(file.size)}），上限是 ${mb(max)}。可以先把需要的幾頁另存成較小的檔案。`);
  const buf = await file.arrayBuffer();
  if (!isPdf) return openImage(file, { name: file.name, size: file.size, sha256: hex(await crypto.subtle.digest('SHA-256', buf)) });
  const { bytes, sha256, full } = await original(buf); // a file with our own highlights in it opens as the file it was before
  return { ...await openPdf(bytes, { name: file.name, size: bytes.length, sha256 }), written: full && (() => read(full)) };
}

async function openPdf(data, meta) {
  const V = '/vendor/pdfjs/', task = pdfjs.getDocument({ data, cMapUrl: V + 'cmaps/', cMapPacked: true, standardFontDataUrl: V + 'standard_fonts/', wasmUrl: V + 'wasm/', iccUrl: V + 'iccs/', isEvalSupported: false, enableXfa: false });
  let pdf;
  try { pdf = await task.promise; }
  catch (e) {
    task.destroy();
    if (e?.name === 'PasswordException') throw new DocError('這份 PDF 有密碼保護，請先用其他軟體移除密碼再開。');
    throw new DocError('這份 PDF 打不開，檔案可能損壞或不完整。');
  }
  const cache = new Map();
  /** Where a link or an outline entry leads: {page, y, x} in PDF points, y and x null when not given; or null. */
  async function place(dest) {
    try {
      const d = typeof dest === 'string' ? await pdf.getDestination(dest) : dest; if (!Array.isArray(d) || !d.length) return null;
      const page = Number.isInteger(d[0]) ? d[0] + 1 : await pdf.getPageIndex(d[0]) + 1, how = d[1]?.name, y = how === 'XYZ' ? d[3] : /^FitB?H$/.test(how) ? d[2] : how === 'FitR' ? d[5] : null, x = how === 'XYZ' || how === 'FitR' ? d[2] : null;
      return page >= 1 && page <= pdf.numPages ? { page, y: Number.isFinite(y) ? y : null, x: Number.isFinite(x) && x > 0 ? x : null } : null;
    } catch { return null; }
  }
  /** The outline as a flat list: {title, level, page, y, url}. */
  async function outline() {
    let tree; try { tree = await pdf.getOutline(); } catch { } const flat = [];
    const walk = (items, level) => { for (const i of items || []) { if (flat.length >= 2000) return; flat.push({ title: String(i.title || '').replace(/\s+/g, ' ').trim() || '（沒有標題）', level, dest: i.dest, url: webUrl(i.url) }); walk(i.items, level + 1); } };
    walk(tree, 0);
    return Promise.all(flat.map(async ({ dest, ...i }) => ({ ...i, ...(dest ? await place(dest) : null) })));
  }
  return { ...meta, kind: 'pdf', pages: pdf.numPages, close: () => task.destroy(), bytes: () => pdf.getData(), title: async () => (await pdf.getMetadata()).info?.Title, place, outline,
    page: n => { if (!cache.has(n)) cache.set(n, pdf.getPage(n).then(pdfPage)); return cache.get(n); } };
}

/** Only ordinary web addresses are ever opened from a file. */
function webUrl(u) { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } }

function pdfPage(pg) {
  const vp = s => pg.getViewport({ scale: s * CSS_PER_PT }), one = vp(1);
  let raw = null, text = null, links = null, words = null;
  const content = () => (raw ??= pg.getTextContent());
  /** The text cut into words at their real places, measured on the page as drawn (`cv` at scale `s`, or drawn again when that is too small to see the gaps). */
  const exact = (cv, s) => (words ??= content().then(async c => {
    if (!c.items.some(i => i.str?.trim().includes(' '))) return c;
    const h = letterHeight(c), k = cv ? cv.width / vp(s).width : 0; if (!(h * s * CSS_PER_PT * k >= 15)) {
      s = Math.min(22 / (h * CSS_PER_PT), Math.sqrt(9e6 / (one.width * one.height))); cv = document.createElement('canvas'); const v = vp(s); cv.width = Math.ceil(v.width); cv.height = Math.ceil(v.height); await pg.render({ canvas: cv, viewport: v, background: '#fff' }).promise;
      return splitWords(c, cv, v.transform);
    }
    return splitWords(c, cv, vp(s).transform.map(x => x * k));
  }));
  const toView = (r, s) => { const p = vp(s), v = norm([...p.convertToViewportPoint(r[0], r[1]), ...p.convertToViewportPoint(r[2], r[3])]); return { x: v[0], y: v[1], w: v[2] - v[0], h: v[3] - v[1] }; };
  return {
    w: one.width, h: one.height, toView,
    toDoc: ({ x, y, w, h }, s) => { const v = vp(s); return norm([...v.convertToPdfPoint(x, y), ...v.convertToPdfPoint(x + w, y + h)]); },
    render(cv, s) {
      const v = vp(s), k = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS / (v.width * v.height)));
      cv.width = Math.floor(v.width * k); cv.height = Math.floor(v.height * k);
      const t = pg.render({ canvas: cv, viewport: v, transform: k === 1 ? null : [k, 0, 0, k, 0, 0] });
      return { done: t.promise, cancel: () => t.cancel() };
    },
    async crop(rect, long = CROP_LONG_EDGE) {
      const r1 = toView(rect, 1), s = long / Math.max(r1.w, r1.h), r = toView(rect, s);
      const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(r.w)); cv.height = Math.max(1, Math.round(r.h));
      await pg.render({ canvas: cv, viewport: vp(s), transform: [1, 0, 0, 1, -r.x, -r.y], background: '#fff' }).promise;
      return encode(cv);
    },
    async picture() {
      const v = vp(PAGE_LONG_EDGE / Math.max(one.width, one.height)), cv = document.createElement('canvas'); cv.width = Math.round(v.width); cv.height = Math.round(v.height);
      await pg.render({ canvas: cv, viewport: v, background: '#fff' }).promise;
      return shot(cv);
    },
    /** The page's text as the file gives it: enough for reading and counting, places within a line are rough. */
    text: () => (text ??= content().then(c => layout(c.items))),
    /** The same text with exact places. Costs a look at the drawn page, so only for pages on screen. */
    exact: () => exact().then(c => layout(c.items)),
    /** Links on the page: {rect, url} to the web or {rect, dest} inside the file. */
    links: () => (links ??= pg.getAnnotations().then(a => a.filter(x => x.subtype === 'Link' && x.rect).map(x => ({ rect: norm(x.rect), url: webUrl(x.url), dest: x.dest })).filter(x => x.url || x.dest).slice(0, 500), () => [])),
    /** Invisible text over the page, so it can be selected and copied. Another zoom only needs another --total-scale-factor. */
    async textLayer(s, cv, drawn) {
      const el = document.createElement('div'); el.className = 'textLayer'; el.lang = 'en'; /* the language decides which fonts "serif" means; it has to be the one words.js measures with */ el.style.setProperty('--total-scale-factor', s * CSS_PER_PT); el.scaleTo = k => el.style.setProperty('--total-scale-factor', k * CSS_PER_PT);
      const c = await exact(cv, drawn), layer = new pdfjs.TextLayer({ textContentSource: c, container: el, viewport: vp(s) }); await layer.render(); stretch(c, layer.textDivs);
      const end = document.createElement('div'); end.className = 'endOfContent'; el.append(end);
      return el;
    },
  };
}

async function openImage(file, meta) {
  let bm; try { bm = await createImageBitmap(file); } catch { throw new DocError('這張圖片打不開，檔案可能損壞。'); }
  if (bm.width * bm.height > 120e6) throw new DocError(`圖片太大（${bm.width}×${bm.height}），請先縮小。`);
  const page = {
    w: bm.width, h: bm.height,
    toView: (r, s) => ({ x: r[0] * s, y: r[1] * s, w: (r[2] - r[0]) * s, h: (r[3] - r[1]) * s }),
    toDoc: ({ x, y, w, h }, s) => [x / s, y / s, (x + w) / s, (y + h) / s],
    render(cv, s) {
      const k = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS / (bm.width * bm.height * s * s)));
      cv.width = Math.max(1, Math.floor(bm.width * s * k)); cv.height = Math.max(1, Math.floor(bm.height * s * k));
      const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(bm, 0, 0, cv.width, cv.height);
      return { done: Promise.resolve(), cancel() { } };
    },
    async crop([x0, y0, x1, y1], long = CROP_LONG_EDGE) {
      const w = x1 - x0, h = y1 - y0, s = Math.min(long / Math.max(w, h), 3);
      const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w * s)); cv.height = Math.max(1, Math.round(h * s));
      const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(bm, x0, y0, w, h, 0, 0, cv.width, cv.height);
      return encode(cv);
    },
    async picture() {
      const s = Math.min(1, PAGE_LONG_EDGE / Math.max(bm.width, bm.height)), cv = document.createElement('canvas'); cv.width = Math.round(bm.width * s); cv.height = Math.round(bm.height * s);
      const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(bm, 0, 0, cv.width, cv.height);
      return shot(cv);
    },
    text: async () => ({ has: false, items: [], lines: [] }), exact: async () => ({ has: false, items: [], lines: [] }),
    links: async () => [],
    textLayer: async () => { const el = document.createElement('div'); el.scaleTo = () => { }; return el; },
  };
  return { ...meta, kind: 'image', pages: 1, page: async () => page, close: () => bm.close(), place: async () => null, outline: async () => [] };
}

/* ---------- text layer ---------- */
function layout(raw) {
  const items = [], lines = []; let cur = null;
  for (const it of raw) {
    if (it.str === undefined) continue;
    const [a, b, c, d, e, f] = it.transform, lu = Math.hypot(a, b) || 1, lv = Math.hypot(c, d) || 1, w = it.width, h = it.height || lv;
    const xs = [e, e + a / lu * w, e + c / lv * h, e + a / lu * w + c / lv * h], ys = [f, f + b / lu * w, f + d / lv * h, f + b / lu * w + d / lv * h];
    const o = { s: it.str, eol: it.hasEOL, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    items.push(o);
    if (it.str.trim()) { cur ??= { s: '', box: [...o.box] }; cur.box = [Math.min(cur.box[0], o.box[0]), Math.min(cur.box[1], o.box[1]), Math.max(cur.box[2], o.box[2]), Math.max(cur.box[3], o.box[3])]; }
    if (cur) cur.s += it.str;
    if (it.hasEOL && cur) { lines.push(cur); cur = null; }
  }
  if (cur) lines.push(cur);
  return { has: items.reduce((n, i) => n + i.s.trim().length, 0) >= 8, items, lines };
}
const join = its => its.map(i => i.s + (i.eol ? '\n' : '')).join('').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
const mid = b => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
const inside = ([x, y], r) => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];
const CAP = /^\s*(fig(ure)?\.?|table|tab\.|圖|表)\s*[\dA-Z]/i;

/** Text sent along with a crop: inside the box, around it, the nearest caption, and the page. */
export function boxContext(t, rect) {
  if (!t.has) return { boxText: '', nearText: '', caption: '', pageText: '' };
  const wide = [rect[0] - 60, rect[1] - 48, rect[2] + 60, rect[3] + 48];
  let cap = '', best = 130;
  t.lines.forEach((l, i) => {
    if (!CAP.test(l.s) || l.box[2] < rect[0] - 40 || l.box[0] > rect[2] + 40) return;
    const gap = Math.max(rect[1] - l.box[3], l.box[1] - rect[3], 0);
    if (gap < best) { best = gap; cap = [l, ...t.lines.slice(i + 1, i + 4).filter((m, j) => l.box[1] - m.box[3] < 16 * (j + 1) && l.box[1] > m.box[1] && !CAP.test(m.s))].map(x => x.s).join(' '); }
  });
  return {
    boxText: join(t.items.filter(i => inside(mid(i.box), rect))),
    nearText: join(t.items.filter(i => inside(mid(i.box), wide) && !inside(mid(i.box), rect))),
    caption: cap.trim(), pageText: join(t.items),
  };
}

/* ---------- related passages on other pages ---------- */
const STOP = new Set('the and for with that this are from into its not can use used using one two all each figure fig table page where when which has have been was were will also shown show more than between value values 解釋 這個 什麼 為什 符號 公式 設計 各是 這樣 可以'.split(' '));
const toks = s => { const o = []; s = s.toLowerCase(); for (const w of s.match(/[a-z][a-z0-9\-]{2,}/g) || []) o.push(w); for (const r of s.match(/[一-鿿]{2,}/g) || []) for (let i = 0; i < r.length - 1; i++) o.push(r.slice(i, i + 2)); return o.filter(t => !STOP.has(t)); };
function rank(pages, query) {
  const q = [...new Set(toks(query))]; if (!pages.length || !q.length) return { list: [], w: new Map(), q };
  const low = pages.map(([n, s]) => [n, s, s.toLowerCase()]), df = t => low.filter(([, , l]) => l.includes(t)).length;
  const w = new Map(q.map(t => { const d = df(t); return [t, d ? Math.log(1 + low.length / d) : 0]; }));
  return { q, w, list: low.map(([n, s, l]) => { let v = 0, hits = 0; for (const [t, x] of w) if (x && l.includes(t)) { v += x; hits++; } return { n, s, l, v, hits }; }).sort((a, b) => b.v - a.v) };
}
export function relatedPages(pages, current, query) {
  const { list, w, q } = rank([...pages].filter(([n, s]) => n !== current && s.length > 40), query);
  return list.filter(p => p.hits >= Math.min(3, q.length)).slice(0, 2).map(p => {
    let best = -1, pos = 0; for (let i = 0; i < p.s.length; i += 250) { const win = p.l.slice(i, i + 1300); let v = 0; for (const [t, x] of w) if (win.includes(t)) v += x; if (v > best) { best = v; pos = i; } }
    return { page: p.n, text: p.s.slice(pos, pos + 1300) };
  });
}

/* ---------- the whole document ---------- */
const TOKEN_BUDGET = 110000;
export const tokens = s => { const cjk = (s.match(/[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/g) || []).length; return cjk * 1.1 + (s.length - cjk) * 0.3; };
/** All pages when they fit; otherwise the first two, the ones around the reader, then the best matches for the question. */
export function choosePages(texts, current, query, budget = TOKEN_BUDGET) {
  const all = [...texts].filter(([, s]) => s.trim()).sort((a, b) => a[0] - b[0]);
  if (all.reduce((n, [, s]) => n + tokens(s), 0) <= budget) return { pages: all.map(([n, text]) => ({ n, text })), omitted: 0 };
  const first = [1, 2, current, current - 1, current + 1], order = [...first, ...rank(all, query).list.map(p => p.n), ...all.map(p => p[0])];
  const got = new Map(); let left = budget;
  for (const n of order) { const s = texts.get(n); if (got.has(n) || !s?.trim()) continue; const c = tokens(s); if (c > left) { if (first.includes(n)) continue; break; } got.set(n, s); left -= c; }
  return { pages: [...got].sort((a, b) => a[0] - b[0]).map(([n, text]) => ({ n, text })), omitted: all.length - got.size };
}

/* ---------- finding a quoted sentence again ---------- */
const key = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Where the quote sits in the page's letters and digits, or null. Up to 40% may differ at either end (hyphenation, garbled formulas). */
function match(hay, quote) {
  const q = key(quote); if (q.length < 6) return null;
  const at = hay.indexOf(q); if (at >= 0) return [at, at + q.length];
  const w = Math.max(12, Math.ceil(q.length * 0.6));
  for (let i = 0; i + w <= q.length; i++) { const p = hay.indexOf(q.slice(i, i + w)); if (p >= 0) return [p, p + w]; }
  return null;
}
/** Checks a citation against the text: {page, state} with state ok, moved (found on another page), missing, or page (no quote to check). */
export function checkQuote(texts, keys, n, quote, total) {
  const k = p => { if (!texts.has(p)) return ''; if (!keys.has(p)) keys.set(p, key(texts.get(p))); return keys.get(p); };
  if (n < 1 || n > total) return { page: null, state: 'missing' };
  if (key(quote).length < 6 || !k(n)) return { page: n, state: 'page' };
  if (match(k(n), quote)) return { page: n, state: 'ok' };
  for (const p of [...texts.keys()].sort((a, b) => Math.abs(a - n) - Math.abs(b - n))) if (match(k(p), quote)) return { page: p, state: 'moved' };
  return { page: n, state: 'missing' };
}
const CJK = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/, HYPHEN = /[-\u2010\u2011\u00ad]/;
/** Rectangles for a run of [item, from, to] pieces (fractions of an item's width). */
export function cover(t, pieces) {
  const got = new Map();
  for (const [i, a, b] of pieces) { const g = got.get(i); got.set(i, g ? [Math.min(g[0], a), Math.max(g[1], b)] : [a, b]); }
  return [...got].map(([i, [a, b]]) => { const { box: [x0, y0, x1, y1], xs } = t.items[i], w = x1 - x0; if (xs) return [xs[Math.round(a * (xs.length - 1))], y0, xs[Math.round(b * (xs.length - 1))], y1]; return w >= y1 - y0 ? [x0 + a * w, y0, x0 + b * w, y1] : [x0, y0, x1, y1]; }); // `xs`: where each letter of a lesson ends
}
/** Rectangles (document coordinates) that cover the quote on this page. */
export function locate(t, quote) {
  let s = ''; const from = [];
  t.items.forEach((it, i) => { const cs = [...it.s]; cs.forEach((c, j) => { const k = key(c); for (let u = 0; u < k.length; u++) from.push([i, j / cs.length, (j + 1) / cs.length]); s += k; }); });
  const m = match(s, quote); return m ? cover(t, from.slice(m[0], m[1])) : [];
}

/* ---------- searching ---------- */
/* Spaces and hyphens are taken out and remembered as gaps, so a word split over two lines is still found. */
const squeeze = (chars, add) => { let gap = ''; for (const [c, at] of chars) { if (/\s/.test(c)) { gap ||= ' '; continue; } if (HYPHEN.test(c)) { gap = '-'; continue; } for (const k of c.normalize('NFKC').toLowerCase()) { add(k, gap, at); gap = ''; } } };
export function searchIndex(t) {
  let s = ''; const gaps = [], from = [], chars = [];
  t.items.forEach((it, i) => { if (it.aside) return; const cs = [...it.s]; cs.forEach((c, j) => chars.push([c, [i, j / cs.length, (j + 1) / cs.length]])); if (it.eol) chars.push([' ', null]); });
  squeeze(chars, (k, gap, at) => { s += k; for (let u = 0; u < k.length; u++) { gaps.push(u ? '' : gap); from.push(at); } });
  return { t, s, gaps, from };
}
/** Every place where the words stand on this page, as lists of rectangles. */
export function findIn(ix, query) {
  let q = ''; const want = [], out = []; squeeze([...query.trim()].map(c => [c, null]), (k, gap) => { q += k; for (let u = 0; u < k.length; u++) want.push(u ? '' : gap); });
  if (!q) return out;
  for (let p = ix.s.indexOf(q); p >= 0 && out.length < 500; p = ix.s.indexOf(q, p + 1)) {
    let fits = true;
    for (let i = 1; fits && i < q.length; i++) { const g = ix.gaps[p + i], w = want[i]; if (g !== '-' && w !== '-' && !!g !== !!w && !CJK.test(ix.s[p + i]) && !CJK.test(ix.s[p + i - 1])) fits = false; }
    if (fits) out.push(cover(ix.t, ix.from.slice(p, p + q.length)));
  }
  return out;
}
/** The letters under some rectangles, for marks that come without their text. */
export const lettersIn = (t, rects) => rects.map(r => t.items.map(({ s, box: [x0, y0, x1, y1] }) => [...s].filter((c, i, all) => inside([x0 + (i + 0.5) / all.length * (x1 - x0), (y0 + y1) / 2], r)).join('')).join('')).join(' ').replace(/\s+/g, ' ').trim();
/** What a flat stroke that began beside the text runs over: that line, from one end of the stroke to the other. */
export function strokeIn(t, rect) {
  const y = (rect[1] + rect[3]) / 2, rects = t.items.filter(i => i.s.trim() && i.box[1] - 1 <= y && y <= i.box[3] + 1 && Math.min(i.box[2], rect[2]) - Math.max(i.box[0], rect[0]) > 1).map(({ box: b }) => [Math.max(b[0], rect[0]), b[1], Math.min(b[2], rect[2]), b[3]]);
  return { rects, text: rects.length ? lettersIn(t, [[Math.min(...rects.map(r => r[0])) - 0.1, Math.min(...rects.map(r => r[1])), Math.max(...rects.map(r => r[2])) + 0.1, Math.max(...rects.map(r => r[3]))]]) : '' };
}
/** Text pieces whose middle lies in the rectangle, line by line: for highlighting a drawn area. */
export function linesIn(t, rect) {
  const its = t.items.filter(i => inside(mid(i.box), rect));
  return { text: join(its), rects: its.filter(i => i.s.trim()).map(i => { const [x0, y0, x1, y1] = i.box; return [Math.max(x0, rect[0]), y0, Math.min(x1, rect[2]), y1]; }).filter(r => r[2] - r[0] > 1) };
}
