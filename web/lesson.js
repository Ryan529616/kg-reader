// A lesson as a document of the reader. Its pages are text instead of pictures, laid out here at a fixed width and only scaled afterwards,
// so selecting, marking, asking, finding and citing work on them as on the pages of a PDF, and zooming never moves a line.
import { esc, icon, math } from './render.js';
import { KINDS, FACTS, SOURCES, PARTS, context, without, fill, label, many, uses, sourcesOf, figText, show } from './lesson-core.js';
import { plot } from './plot.js';
import { dayOf } from './lang.js';

const WIDTH = { textbook: 880, base: 880, paper: 794, slides: 960 }, MAIN = 560, TALL = 1123, CARD = 540;
export const NAMES = { ...KINDS, base: '底稿' };
/** What the user's notes are called in the list of references, in both languages. */
let kept = ['筆記', 'note'];
const FONTS = ['16px KaTeX_Main', 'bold 16px KaTeX_Main', 'italic 16px KaTeX_Math', '16px KaTeX_Size1', '16px KaTeX_Size2', '16px KaTeX_Size3', '16px KaTeX_Size4', '16px KaTeX_AMS'];
const VARS = ['--ink', '--dim', '--acc', '--line', '--paper', '--soft', '--warn', '--k1', '--k2', '--k3'], ATOM = '\uFFFC', HTML = { zh: 'zh-Hant', en: 'en' };
export const colours = () => { const s = getComputedStyle(document.documentElement); return { ...Object.fromEntries(VARS.map(k => [k, s.getPropertyValue(k).trim()])), 'color-scheme': document.documentElement.dataset.t === 'night' ? 'dark' : 'light' }; };
const el = (cls, html = '', tag = 'div') => { const e = document.createElement(tag); e.className = cls; e.innerHTML = html; return e; };

/* ---------- places in the text ---------- */
/* A piece of text is named `block|language|part` (data-t). A place in it is a number of characters, a formula counting as one,
   so a highlight finds its words again after the text around it, the layout or the zoom has changed. */
function pieces(host) {
  const out = []; let at = +host.dataset.o || 0;
  (function walk(e) {
    for (const c of e.childNodes) {
      if (c.nodeType === 3) { if (c.data) { out.push({ n: c, s: c.data, at }); at += c.data.length; } }
      else if (c.nodeType !== 1 || c.classList.contains('x')) continue;
      else if (c.classList.contains('katex')) { out.push({ n: c, s: ATOM, tex: c.querySelector('annotation')?.textContent || '', at }); at++; }
      else walk(c);
    }
  })(host);
  return out;
}
const spanOf = (p, a = 0, b = p.s.length) => { const r = document.createRange(); r.setStart(p.n, a); r.setEnd(p.n, b); return r; };
const boxes = (p, a, b) => (p.tex !== undefined ? [...p.n.querySelectorAll('.katex-html > .katex-base')].map(e => e.getBoundingClientRect()) : [...spanOf(p, a, b).getClientRects()]).filter(r => r.width > 0.3);
/** A selection inside the pages of a lesson: its words, formulas as LaTeX, and for each page the pieces it covers. */
export function lessonSelection(r, sheet) {
  const parts = [], rects = []; let text = '';
  for (const host of sheet.querySelectorAll('[data-t]')) {
    if (!r.intersectsNode(host) || !host.offsetParent) continue; let s = null, e = 0, q = '', said = '';
    for (const p of pieces(host)) {
      if (!r.intersectsNode(p.n)) continue; const whole = p.tex !== undefined, a = !whole && p.n === r.startContainer ? r.startOffset : 0, b = !whole && p.n === r.endContainer ? r.endOffset : p.s.length; if (b <= a) continue;
      if (whole && p.n.contains(r.startContainer) && r.collapsed) continue;
      s ??= p.at + a; e = p.at + b; q += p.s.slice(a, b); said += whole ? `$${p.tex}$` : p.s.slice(a, b); rects.push(...boxes(p, a, b).map(c => [c.left, c.top, c.right, c.bottom]));
    }
    if (s !== null && said.trim()) { parts.push({ t: host.dataset.t, s, e, q }); text += (text ? '\n' : '') + said; }
  }
  return parts.length ? { text, rects, parts } : null;
}

/**
 * @param {object} data   what the server knows about the lesson (GET lesson)
 * @param {{kind:string, lang:'zh'|'en'|'both', notes:boolean}} set
 * @param {{file:(name:string)=>Promise<Blob>}} io
 */
export async function lessonDoc(data, set, io) {
  const lay = el('lay'), now = {}, opened = new Set(), simSays = new Map(), art = new Map(); let sheets = [], cx, blocks, gone = new Set(), refs, closed = false; // gone: blocks the reader does not want to see
  document.body.append(lay);
  await Promise.all(FONTS.map(f => document.fonts.load(f).catch(() => { })));
  const loadArt = () => Promise.all(Object.entries(data.base.figs || {}).filter(([, f]) => f.t === 'image').map(async ([k, f]) => { try { const b = await io.file(f.file); if (art.get(k)?.url) URL.revokeObjectURL(art.get(k).url); art.set(k, { raw: f.file.endsWith('.svg') ? await b.text() : b, f }); await paintArt(k); } catch (e) { console.warn(e); } }));
  /** Pictures cannot see the colours of the page, so the names in an SVG are replaced before it is shown. */
  async function paintArt(k) {
    const a = art.get(k), c = colours(), blob = typeof a.raw === 'string' ? new Blob([a.raw.replace(/var\(\s*(--[\w-]+)\s*(?:,[^()]*)?\)/g, (all, n) => c[n] || all)], { type: 'image/svg+xml' }) : a.raw; if (a.url) URL.revokeObjectURL(a.url); a.url = URL.createObjectURL(blob);
    const i = new Image(); i.src = a.url; await i.decode().catch(() => { }); a.ratio = i.naturalWidth && i.naturalHeight ? i.naturalHeight / i.naturalWidth : 0.5;
  }

  /* ---- pieces of a page ---- */
  const langs = () => (set.lang === 'both' ? ['zh', 'en'] : [set.lang]), main = () => (set.lang === 'en' ? 'en' : 'zh');
  const OPEN = '\uE010', MID = '\uE011', END = '\uE012';
  /** Text of the lesson as HTML: numbers filled in, formulas set, figure names as links. Everything from the file is escaped. */
  const rich = (s, lang) => fill(s, lang, cx, { ref: (k, t) => (gone.has(cx.at.get(k)) ? OPEN + '-' + MID + t + END : OPEN + k + MID + t + END) }).split(/(\$[^$]+\$)/).map((x, i) => (i % 2 ? math(x.slice(1, -1)) : esc(x))).join('')
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<b>$1</b>').replace(new RegExp(`${OPEN}([^${MID}]+)${MID}([^${END}]+)${END}`, 'g'), (_, k, t) => (k === '-' ? `<span class="rf0" title="你把這種內容收起來了，在「版面」可以再打開">${t}</span>` : `<a class="rf1" data-ref="${esc(k)}">${t}</a>`));
  const T = (id, part, says, tag = 'p', cls = '', after = '') => langs().map((l, i, all) => { const s = says(l); return s === undefined || s === '' ? '' : `<${tag} class="${cls}${i ? ' two' : ''}" lang="${HTML[l]}" data-t="${esc(id)}|${l}|${part}">${rich(s, l)}${i === all.length - 1 ? after : ''}</${tag}>`; }).join('');
  const word = (zh, en) => (main() === 'en' ? en : zh);
  const texOf = (id, tex) => `<div class="tex" data-t="${esc(id)}|x|0">${math(tex, true)}</div>`;
  const eqHtml = b => `<div class="eq">${texOf(b.id, cx.facts.get(uses(b)[0])?.tex || '')}<span class="no x">(${cx.no.get('eq:' + uses(b)[0]) || ''})</span></div>`;
  const tableHtml = b => { const cell = (x, tag, i) => { const o = x && typeof x === 'object' ? x : { zh: x, en: x }, one = o.zh === o.en; return `<${tag}>${T(b.id, i, l => (one && l !== langs()[0] ? '' : String(o[l] ?? '')), 'span')}</${tag}>`; }, w = many(b.head).length; return `<div class="tw"><table><thead><tr>${many(b.head).map((c, i) => cell(c, 'th', i)).join('')}</tr></thead><tbody>${many(b.rows).map((r, j) => `<tr>${r.map((c, i) => cell(c, 'td', (j + 1) * w + i)).join('')}</tr>`).join('')}</tbody></table></div>`; };
  const listHtml = b => `<ul>${many(b.items).map((x, i) => `<li>${T(b.id, i, l => x[l], 'span')}</li>`).join('')}</ul>`;
  const askBtn = k => `<button type="button" class="x af" data-askfig="${esc(k)}" title="問這張圖">${icon('ask')}</button>`;
  function figure(b, W, o = {}) {
    const f = data.base.figs?.[b.fig], e = el('', `<div class="drw"></div><figcaption><span class="cl x">${label('fig', cx.no.get('fig:' + b.fig) || '', main())}</span>${T(b.id, 0, l => b[l], 'span', 'ca')}</figcaption>${askBtn(b.fig)}`, 'figure');
    e.dataset.fig = b.fig; e.firstChild.append(drawn(b.fig, f, W, o)); return e;
  }
  /** The figure itself, for a given width. `H` is the height of a plot, or the most a picture may take. */
  function drawn(k, f, W, { H, live = true } = {}) {
    if (!f) return el('x', '');
    if (f.t === 'plot') return plot(f, cx, main(), W, live ? now[k] ??= {} : { ...now[k] }, H ? { H } : {});
    if (f.t === 'image') { const a = art.get(k), w = Math.min(W, H && a ? H / a.ratio : W), i = el('art', '', 'img'); i.alt = f.about?.[main()] || ''; i.draggable = false; i.dataset.art = k; if (a) { i.src = a.url; i.style.cssText = `width:${w}px;height:${w * a.ratio}px`; } return i; }
    const e = el('sim x'); e.style.height = (f.h || 300) + 'px'; e.style.width = W + 'px'; e.dataset.sim = k; return e;
  }
  /** A small simulation runs in a frame of its own that can reach neither the reader nor the network. It starts when its page is on screen. */
  function wake(sheet) {
    for (const e of sheet.querySelectorAll('.sim:not(:has(iframe))')) {
      const f = data.base.figs[e.dataset.sim], i = document.createElement('iframe'); i.setAttribute('sandbox', 'allow-scripts'); i.title = f.about?.[main()] || ''; i.dataset.k = e.dataset.sim;
      i.src = `/sim/${encodeURIComponent(data.id)}/${encodeURIComponent(f.file)}?lang=${main()}#${encodeURIComponent(JSON.stringify(colours()))}`; e.append(i);
    }
  }
  const heard = e => { if (typeof e.data?.kgrSim !== 'string') return; for (const s of sheets) for (const i of s.el.querySelectorAll('iframe')) if (i.contentWindow === e.source) simSays.set(i.dataset.k, e.data.kgrSim.replace(/\s+/g, ' ').slice(0, 400)); };
  addEventListener('message', heard);

  /* ---- where it comes from ---- */
  const SRC = { doc: s => s.title, ext: s => s.title, sim: () => word('本教材的計算', 'Own calculation'), syn: () => word('解說', 'Explanation'), qa: () => word('問答補充，未查證', 'From a question, unchecked') };
  const nameOf = key => { const s = data.base.sources[key] || {}; return s.kind === 'kg' ? s.title || data.kg[key]?.title || key : (SRC[s.kind] || (() => key))(s); };
  const cited = (b, all) => { const by = new Map(); for (const s of all) by.set(s.key, [...(by.get(s.key) || []), s]); return [...by].map(([key, l]) => { const s = data.base.sources[key] || {}, pages = [...new Set(l.map(x => x.p).filter(Boolean))], st = data.kg[key]?.status; return { key, kind: s.kind, id: b.id, name: (s.kind !== 'sim' && s.short) || nameOf(key), page: pages.length ? word(`PDF 第 ${pages.join('、')} 頁`, `PDF p. ${pages.join(', ')}`) : '', weak: s.kind === 'qa' || (s.kind === 'kg' && st !== 'reviewed') }; }); };
  const chips = (b, all = sourcesOf(b, cx)) => cited(b, all).map(s => `<button type="button" class="x sc${s.weak ? ' weak' : ''}" data-src="${esc(s.key)}" data-of="${esc(s.id)}" data-kind="${esc(s.kind)}">${s.kind === 'kg' ? `<i>${SOURCES.kg}</i>` : ''}${esc(s.name)}${s.page ? `<small>${esc(s.page)}</small>` : ''}</button>`).join('');
  const PROSE = new Set(['p', 'list', 'table', 'key', 'care', 'ex', 'q']);

  /* ---- textbook ---- */
  const sheet = (cls, w, title = '') => { const s = { el: el('leaf ' + cls), w, h: 0, title }; s.el.dataset.lang = set.lang; s.el.style.width = w + 'px'; lay.append(s.el); sheets.push(s); return s; };
  const row = (b, left, body, right = '') => { const e = el(`row r-${b.t}`, `<div class="gl x">${left}</div><div class="bd"></div><div class="sd x">${right}</div>`); e.dataset.b = b.id; const at = e.children[1]; if (typeof body === 'string') at.innerHTML = body; else at.append(body); return e; };
  const answer = b => { const on = opened.has(b.id); return `<button type="button" class="x ln ans" data-ans="${esc(b.id)}" aria-expanded="${on}">${on ? '收起答案' : '看答案'}</button><div class="an1"${on ? '' : ' hidden'}>${T(b.id, 'a', l => b['a' + l])}</div>`; };
  function textbook() {
    let s = null, no = 0;
    for (const b of blocks) {
      if (b.t === 'h' || !s) { s = sheet('tb', WIDTH.textbook, b.t === 'h' ? b : null); if (sheets.length === 1) s.el.append(el('top', T('title', 0, l => data.base.title[l], 'h1') + T('lede', 0, l => data.base.lede[l], 'p', 'lede'))); }
      const side = PROSE.has(b.t) || b.t === 'fig' || b.t === 'eq' ? chips(b) || (PROSE.has(b.t) ? `<span class="sc">${word('解說', 'Explanation')}</span>` : '') : '';
      s.el.append(b.t === 'h' ? row(b, String(++no), T(b.id, 0, l => b[l], 'h2')) : b.t === 'eq' ? row(b, '', eqHtml(b), side) : b.t === 'fig' ? row(b, '', figure(b, MAIN), side)
        : b.t === 'list' ? row(b, '', listHtml(b), side) : b.t === 'table' ? row(b, label('table', cx.no.get('table:' + b.id), main()), tableHtml(b), side)
          : b.t === 'ex' ? row(b, label('ex', cx.no.get('ex:' + b.id), main()), T(b.id, 0, l => b[l]), side) : b.t === 'q' ? row(b, label('q', cx.no.get('q:' + b.id), main()), T(b.id, 0, l => b[l]) + answer(b), side)
            : row(b, b.t === 'key' ? word('重點', 'Key') : b.t === 'care' ? word('小心', 'Careful') : '', T(b.id, 0, l => b[l]), side));
    }
  }

  /* ---- paper: two columns of fixed height ---- */
  /** Moves what stands below `limit` into a new paragraph, two lines at least on both sides; null if it cannot be divided. */
  function cut(p, limit) {
    const r = p.getBoundingClientRect(), lh = parseFloat(getComputedStyle(p).lineHeight), total = Math.round(r.height / lh); let fit = Math.floor((limit - r.top + 1) / lh); fit = Math.min(fit, total - 2); if (fit < 2) return null;
    const end = r.top + fit * lh, mid = c => (c.top + c.bottom) / 2; let at = null;
    for (const q of pieces(p)) {
      if (q.tex !== undefined) { const c = q.n.getBoundingClientRect(); if (mid(c) > end) { at = { q, i: 0 }; break; } continue; }
      const last = [...spanOf(q).getClientRects()].at(-1); if (!last || mid(last) <= end) continue;
      let a = 0, z = q.s.length - 1; while (a < z) { const m = (a + z) >> 1, c = [...spanOf(q, m, m + 1).getClientRects()].at(-1); if (c && mid(c) > end) z = m; else a = m + 1; } at = { q, i: a }; break;
    }
    if (!at) return null; const x = document.createRange(); if (at.q.tex !== undefined) x.setStartBefore(at.q.n); else x.setStart(at.q.n, at.i); x.setEnd(p, p.childNodes.length);
    const rest = p.cloneNode(false); rest.append(x.extractContents()); rest.dataset.o = at.q.at + at.i; rest.classList.add('cont'); p.classList.add('cutp'); return rest;
  }
  function paper() {
    const COL = 326, order = [], num = k => { let i = order.indexOf(k); if (i < 0) i = order.push(k) - 1; return i + 1; };
    const marks = b => { const l = cited(b, sourcesOf(b, cx)).filter(s => s.kind !== 'syn'); return l.length ? `<span class="x cts">[${l.map(s => [num(s.key), s.key]).sort((a, z) => a[0] - z[0]).map(([n, k]) => `<button type="button" class="x" data-src="${esc(k)}" data-of="${esc(b.id)}">${n}</button>`).join(', ')}]</span>` : ''; };
    let s, cols, col, no = 0; const floats = [];
    const page = () => { s = sheet('pp', WIDTH.paper); s.h = TALL; s.el.style.height = TALL + 'px'; if (sheets.length === 1) s.el.append(head()); else s.el.append(el('run x', esc(data.base.title[main()]))); s.el.append(el('duoc', '<div class="col"></div><div class="col"></div>'), el('pn x', String(sheets.length))); const box = s.el.querySelector('.duoc'); box.style.top = (sheets.length === 1 ? s.el.querySelector('.ph').getBoundingClientRect().bottom - s.el.getBoundingClientRect().top + 20 : 58) + 'px'; cols = [...s.el.querySelectorAll('.col')]; col = cols[0]; };
    const head = () => { const a = blocks.find(b => b.t === 'abstract'); const h = el('ph', T('title', 0, l => data.base.title[l], 'h1') + (a ? `<div class="abs" data-b="${esc(a.id)}"><b class="x">${word('摘要', 'Abstract')}</b>${T(a.id, 0, l => a[l], 'p', '', marks(a))}</div>` : '')); return h; };
    const low = () => col.getBoundingClientRect().bottom, fits = () => !col.lastElementChild || col.lastElementChild.getBoundingClientRect().bottom <= low() + 1;
    const next = () => { const i = cols.indexOf(col); if (i === 0) col = cols[1]; else page(); while (floats.length) { const f = floats[0]; col.append(f); if (!fits() && col.childElementCount > 1) { f.remove(); break; } floats.shift(); } };
    const put = e => {
      col.append(e); if (e.classList.contains('eq')) shrink(e); if (fits()) return;
      if (e.classList.contains('fl')) { if (col.childElementCount === 1) return; e.remove(); floats.push(e); return; }
      const rest = e.nodeName === 'P' && cut(e, low()); if (rest) { next(); return put(rest); }
      if (col.childElementCount === 1) { e.dataset.over = `第 ${sheets.length} 頁`; return; }
      e.remove(); const h = col.lastElementChild?.nodeName === 'H2' ? col.lastElementChild : null; h?.remove(); next(); if (h) col.append(h); put(e);
    };
    const add = (e, b) => { if (b) e.dataset.b = b.id; put(e); }, each = (html, b) => { for (const e of [...el('', html).children]) add(e, b); };
    page();
    for (const b of blocks) {
      if (b.t === 'h') { no++; langs().forEach((l, i) => { const h = el('', `${i ? '' : `<span class="x">${no}</span>`}${rich(b[l], l)}`, 'h2'); if (i) h.className = 'two'; h.lang = HTML[l]; h.dataset.t = `${b.id}|${l}|0`; add(h, b); }); }
      else if (b.t === 'p') each(T(b.id, 0, l => b[l], 'p', '', marks(b)), b); else if (b.t === 'eq') each(eqHtml(b), b); else if (b.t === 'list') each(listHtml(b), b);
      else if (b.t === 'fig') { const f = figure(b, COL, { H: 170 }); f.classList.add('fl'); f.querySelector('figcaption').insertAdjacentHTML('beforeend', marks(b)); add(f, b); }
      else if (b.t === 'table') { const t = el('fl', `<div class="cap2"><span class="x">${label('table', cx.no.get('table:' + b.id), main())}</span>${T(b.id, 'c', l => b[l], 'span', 'ca')}</div>${tableHtml(b)}`); add(t, b); }
    }
    if (order.length) {
      put(el('', word('參考資料', 'References'), 'h2'));
      order.forEach((k, i) => { const x = data.base.sources[k] || {}, kg = data.kg[k], more = x.kind === 'kg' ? word(`${kept[0]}，${STATUS(kg?.status)}`, `${kept[1]}, ${kg?.status || 'missing'}`) : x.kind === 'qa' ? word('未查證', 'unchecked') : [x.note, x.url && new URL(x.url).host].filter(Boolean).join(word('。', '. ')); const e = el('ref', `<span class="x">[${i + 1}]</span>${esc(x.kind === 'sim' ? x.title : nameOf(k))}${more ? word('。', '. ') + esc(more) : ''}`, 'p'); e.dataset.t = `ref-${k}|x|0`; e.dataset.b = 'ref-' + k; put(e); });
    }
    while (floats.length) { const f = floats.shift(); col.append(f); if (!fits()) { f.remove(); floats.unshift(f); next(); } }
  }
  const STATUS = s => ({ reviewed: '已審核', draft: '草稿', 'needs-source': '空殼', superseded: '已被取代' }[s] || '找不到');
  /** A formula wider than its column gets smaller, down to a point; after that it is reported. */
  function shrink(e) { const t = e.querySelector('.tex'), k = t.querySelector('.katex-html'); if (!k) return; t.style.fontSize = ''; const w = [...k.children].reduce((n, c) => n + c.getBoundingClientRect().width, 0), r = t.clientWidth / w; if (r < 1) { t.style.fontSize = Math.max(0.62, r * 0.98) + 'em'; if (r < 0.62) e.dataset.over = '公式太長：' + (e.closest('[data-b]')?.dataset.b || ''); } }

  /* ---- slides ---- */
  function slides() {
    const said = JSON.stringify(blocks), groups = []; for (const b of blocks) { if (b.t === 'slide' || !groups.length) groups.push([]); groups.at(-1).push(b); }
    const card = (cls, n) => { const s = sheet('sl', WIDTH.slides); s.el.append(el('card ' + cls)); if (n) s.el.firstChild.dataset.n = n; return s; };
    const cover = card('cover'); cover.title = data.base.title; cover.el.firstChild.innerHTML = T('title', 0, l => data.base.title[l], 'h1') + T('lede', 0, l => data.base.lede[l], 'p');
    groups.forEach((g, i) => {
      const h = g[0].t === 'slide' ? g[0] : null, says = g.filter(b => b.t === 'say'), rest = g.filter(b => b !== h && b.t !== 'say'), show1 = rest.filter(b => b.t === 'fig' || b.t === 'table'), text = rest.filter(b => !show1.includes(b)), s = card('', i + 2), c = s.el.firstChild, lang = main(); s.title = h;
      // a slide shows one language; the other one of 對照 stands below it, where the notes are
      const one = f => { const was = set.lang; set.lang = lang; try { return f(); } finally { set.lang = was; } };
      one(() => {
        c.innerHTML = `${h ? T(h.id, 0, l => h[l], 'h2') : ''}<div class="sb ${show1.length && text.length ? 'duo' : show1.length ? 'solo' : 'words'}"></div><div class="foot x"><span class="so">${chips({ id: g[0].id }, rest.flatMap(b => sourcesOf(b, cx)))}</span><span>${i + 2}</span></div>`; if (h) c.dataset.b = h.id;
        const body = c.querySelector('.sb'), W = show1.length && text.length ? 500 : 848, put = (to, b) => { const e = b.t === 'fig' ? figure(b, W, { H: 200 }) : el('b-' + b.t, b.t === 'table' ? tableHtml(b) : b.t === 'eq' ? eqHtml(b) : b.t === 'list' ? listHtml(b) : T(b.id, 0, l => b[l])); e.dataset.b = b.id; to.append(e); if (b.t === 'eq') { shrink(e.firstChild); if (!said.includes(`{{eq:${uses(b)[0]}}}`)) e.querySelector('.no').remove(); } return e; };
        const a = show1.length ? body.appendChild(el('pic')) : null, w = text.length ? body.appendChild(el('txt')) : null; for (const b of show1) put(a, b); for (const b of text) put(w, b);
        const f = show1.find(b => b.t === 'fig'), spec = f && data.base.figs?.[f.fig];
        if (spec && spec.t !== 'sim') { const room = body.clientHeight - (a.scrollHeight - 200) - (spec.t === 'image' ? 0 : 2), H = Math.max(110, Math.min(340, spec.t === 'image' ? body.clientHeight - a.querySelector('figcaption').offsetHeight - 14 : room)); a.querySelector('.drw').replaceChildren(drawn(f.fig, spec, W, { H })); }
      });
      const others = set.lang === 'both' ? [h, ...text].filter(b => b && b.t !== 'eq').map(b => `<div data-b="${esc(b.id)}">${b.t === 'list' ? `<ul>${many(b.items).map((x, j) => `<li lang="en" data-t="${esc(b.id)}|en|${j}">${rich(x.en, 'en')}</li>`).join('')}</ul>` : `<p lang="en"${b === h ? ' class="h"' : ''} data-t="${esc(b.id)}|en|0">${rich(b.en, 'en')}</p>`}</div>`).join('') : '';
      if (set.notes && (says.length || others)) s.el.append(el('talk', `<span class="x">${word('講稿', 'Notes')}</span><div>${says.map(b => `<div data-b="${esc(b.id)}">${T(b.id, 0, l => b[l])}</div>`).join('')}${others}</div>`));
      const b = c.querySelector('.sb'); if (b.scrollHeight > b.clientHeight + 2 || b.scrollWidth > b.clientWidth + 2 || [...b.children].some(x => x.scrollHeight > b.clientHeight + 2)) { c.dataset.over = `第 ${i + 2} 張：${h?.[lang] || ''}`; }
    });
  }

  /* ---- the knowledge sheet itself ---- */
  function sheetOfFacts() {
    const { base, pending } = data, wrong = data.errors.filter(e => e.file === 'base.json'), s = sheet('tb bs', WIDTH.base), part = (id, zh, en, note = '') => { const e = row({ t: 'h', id: 'h-' + id }, '', `<h2 data-t="h-${id}|x|0">${word(zh, en)}</h2>${note}`); s.el.append(e); return e; };
    const factHtml = f => (f.t === 'eq' ? texOf(f.id, f.tex) : '') + T(f.id, 0, l => f[l]) + (f.if ? T(f.id, 'if', l => word('成立條件：', 'Holds when: ') + f.if[l], 'p', 'cond') : ''), text = x => (x === null ? `<em>${word('沒有', 'none')}</em>` : x.zh || x.tex || x.title ? `${x.tex ? math(x.tex, true) : ''}${rich(x.zh || x.title || '', 'zh')}` : esc(x.calc || x.v !== undefined ? `${x.calc || x.v}${x.unit ? ' ' + x.unit : ''}` : JSON.stringify(x).slice(0, 240)));
    const n = pending.length, day = data.fixedAt && dayOf(new Date(data.fixedAt), true); s.el.append(el('top', T('title', 0, l => base.title[l], 'h1') + T('lede', 0, l => base.lede[l], 'p', 'lede')
      + `<div class="x fixb">${wrong.length ? `<p class="fg">有 ${wrong.length} 個地方要先改好：</p><ul>${wrong.slice(0, 8).map(e => `<li>${esc(e.at || '')}：${esc(e.text)}</li>`).join('')}</ul>` : ''}<p>${!data.fixedAt ? '這份底稿還沒有固定。固定後，三種版本都以它為準，之後的改動會逐條列在這裡給你看。' : n ? `${day} 固定過。之後有 ${n} 處改動，等你看過。` : `已固定（${day}），沒有等你看的改動。`}</p>
        <div class="acts">${!data.fixedAt || n ? `<button type="button" class="pri" data-les="fix"${wrong.length ? ' disabled' : ''}>${data.fixedAt ? '接受改動並固定' : '固定底稿'}</button>` : ''}${data.fixedAt && n ? '<button type="button" class="ln" data-les="revert">全部退回固定的內容</button>' : ''}</div></div>`));
    if (data.fixedAt && n) { part('new', '等你看的改動', 'Changes to look at'); const WHAT = { fact: '內容', value: '數值', fig: '圖', source: '來源', title: '標題' }; for (const c of pending) s.el.append(row({ t: 'chg', id: `chg-${c.what}-${c.id}` }, c.was === null ? '新增' : c.now === null ? '刪除' : '改動', `<div class="x"><p class="k">${WHAT[c.what]} ${esc(c.id)}</p>${c.was ? `<div class="was">${text(c.was)}</div>` : ''}${c.now ? `<div class="is">${text(c.now)}</div>` : ''}</div>`)); }
    part('facts', '內容', 'Facts'); for (const f of many(base.facts)) s.el.append(row({ t: f.t === 'eq' ? 'feq' : 'fact', id: f.id }, word(FACTS[f.t], f.t), factHtml(f), chips({ id: f.id, use: [f.id] })));
    const vals = Object.entries(base.values || {}); if (vals.length) { part('values', '數值', 'Values'); s.el.append(row({ t: 'table', id: 'values' }, '', `<div class="tw"><table><tbody>${vals.map(([k, v], i) => `<tr><td><span data-t="values|x|${i * 2}">${esc(k)}</span></td><td class="n"><span data-t="values|x|${i * 2 + 1}">${cx.values[k] === undefined ? '？' : show(cx.values[k], v.d)}${v.unit ? ' ' + esc(v.unit) : ''}</span></td><td class="x">${v.calc ? '= ' + esc(v.calc) : ''}</td></tr>`).join('')}</tbody></table></div>`)); }
    const figs = Object.entries(base.figs || {}); if (figs.length) { part('figs', '圖', 'Figures'); for (const [k, f] of figs) { const e = el('', `<div class="drw"></div><figcaption><span class="ca" data-t="fig-${esc(k)}|x|0">${esc(k)}${f.about ? '：' + esc(f.about[main()]) : ''}</span></figcaption>${askBtn(k)}`, 'figure'); e.dataset.fig = k; e.firstChild.append(drawn(k, f, MAIN)); s.el.append(row({ t: 'fig', id: 'fig-' + k }, '', e, chips({ id: 'fig-' + k, t: 'fig', fig: k }))); } }
    part('sources', '來源', 'Sources'); for (const [k, x] of Object.entries(base.sources || {})) { const g = data.kg[k]; s.el.append(row({ t: 'src', id: 'src-' + k }, SOURCES[x.kind], `<p data-t="src-${esc(k)}|x|0">${esc(x.kind === 'kg' ? g?.title || x.title : x.title || nameOf(k))}</p><p class="cond x">${esc([x.kind === 'kg' && (g?.missing ? `${SOURCES.kg} 已經沒有這一頁` : STATUS(g.status)), g?.lost?.length && `有 ${g.lost.length} 句引文對不上了`, x.kind === 'syn' && '沒有出處，是寫的人自己的說明', x.kind === 'qa' && '閱讀時問出來的，還沒有查證', x.note, x.path].filter(Boolean).join('。'))}</p>`, `<button type="button" class="x sc" data-src="${esc(k)}" data-of="">看來源</button>`)); }
  }

  /* ---- all of it ---- */
  function build() {
    for (const s of sheets) s.el.remove(); sheets = []; lay.innerHTML = ''; const ed = set.kind === 'base' ? null : data.eds[set.kind]; cx = context(data.base, ed); const all = many(ed?.blocks); blocks = without(all, set.off); gone = new Set(all.filter(b => !blocks.includes(b)).map(b => b.id));
    if (set.kind === 'base') { many(data.base.facts).filter(f => f.t === 'eq').forEach((f, i) => cx.no.set('eq:' + f.id, i + 1)); Object.keys(data.base.figs || {}).forEach((k, i) => cx.no.set('fig:' + k, i + 1)); }
    ({ textbook, paper, slides, base: sheetOfFacts })[set.kind]();
    // what the sheet says differently since this edition was written
    const late = new Set((data.behind?.[set.kind]?.changed || []).map(k => k.slice(2))); if (late.size) for (const b of blocks) if ([...uses(b), b.fig].some(k => late.has(k))) for (const s of sheets) for (const e of s.el.querySelectorAll(`[data-b="${CSS.escape(b.id)}"]`)) e.dataset.late = '';
    for (const s of sheets) { for (const e of s.el.querySelectorAll('.tb .eq, .tb .r-feq')) shrink(e); size(s); }
  }
  const size = s => { if (s.el.classList.contains('pp')) return; s.h = Math.ceil(s.el.offsetHeight); s.t = null; };
  /** Measuring needs the page in the document; one that is not on screen comes back for a moment. */
  const inDoc = (s, f) => { const out = !s.el.isConnected; if (out) { s.el.style.transform = ''; lay.append(s.el); } try { return f(); } finally { if (out) s.el.remove(); } };
  const frame = s => { const o = s.el.getBoundingClientRect(), k = o.width / s.w; return c => [(c.left - o.left) / k, s.h - (c.bottom - o.top) / k, (c.right - o.left) / k, s.h - (c.top - o.top) / k]; };
  /** The words of a page with their places, as the reader has them for a PDF page. */
  function read(s) {
    if (s.t) return s.t; const items = [];
    inDoc(s, () => {
      const box = frame(s), put = (t, c, eol, xs) => items.push({ s: t, box: box(c), eol, ...(xs && { xs: xs.map(x => box({ left: x, right: x, top: 0, bottom: 0 })[0]) }) });
      for (const h of s.el.querySelectorAll('[data-t], figure[data-fig]')) {
        if (h.nodeName === 'FIGURE') { put(`（${label('fig', cx.no.get('fig:' + h.dataset.fig) || '', main())}${figText(data.base.figs?.[h.dataset.fig], main())}）`, h.querySelector('.drw').getBoundingClientRect(), true); items.at(-1).aside = true; continue; } // said for the model, not written on the page
        if (!h.offsetParent) continue;
        for (const p of pieces(h)) {
          if (p.tex !== undefined) { put(`$${p.tex}$`, p.n.querySelector('.katex-html').getBoundingClientRect(), false); continue; }
          let a = 0, y = null, last = null, xs = []; for (let i = 0; i < p.s.length; i++) { const c = [...spanOf(p, i, i + 1).getClientRects()].at(-1); if (!c) continue; if (y !== null && Math.abs(c.top - y) > 4) { put(p.s.slice(a, i), last, false, xs); a = i; last = null; xs = []; } if (!xs.length) xs.push(c.left); xs.push(c.right); y = c.top; last = last ? { left: Math.min(last.left, c.left), right: Math.max(last.right, c.right), top: last.top, bottom: last.bottom } : c; }
          if (last) put(p.s.slice(a), last, false, xs);
        }
        if (items.length) items.at(-1).eol = true;
      }
    });
    return s.t = { has: items.length > 0, items, lines: [] };
  }
  const pageOf = s => ({
    get w() { return s.w; }, get h() { return s.h; },
    toView: (r, k) => ({ x: r[0] * k, y: (s.h - r[3]) * k, w: (r[2] - r[0]) * k, h: (r[3] - r[1]) * k }), toDoc: ({ x, y, w, h }, k) => [x / k, s.h - (y + h) / k, (x + w) / k, s.h - y / k],
    render: cv => { cv.width = cv.height = 1; return { done: Promise.resolve(), cancel() { } }; },
    text: async () => read(s), exact: async () => read(s), links: async () => [], picture: null, crop: null,
    async textLayer() { s.el.scaleTo = k => { s.el.style.transform = `scale(${k})`; }; s.el.selection = r => lessonSelection(r, s.el); wake(s.el); return s.el; },
  });
  const pages = new Map(), page = n => { const s = sheets[n - 1]; if (!pages.has(s)) pages.set(s, pageOf(s)); return Promise.resolve(pages.get(s)); };
  const hosts = t => sheets.flatMap((s, i) => [...s.el.querySelectorAll(`[data-t="${CSS.escape(t)}"]`)].map(h => ({ h, s, n: i + 1 })));
  const placeOf = (h, s) => inDoc(s, () => 1 - frame(s)(h.getBoundingClientRect())[3] / s.h);
  /** The first place of a block: {n, y} with y as a fraction of the page. */
  function find(id) { for (const [i, s] of sheets.entries()) { const h = s.el.querySelector(`[data-b="${CSS.escape(id)}"]`); if (h) return { n: i + 1, y: placeOf(h, s) }; } return null; }

  await loadArt(); build();
  const doc = {
    kind: 'lesson', id: data.id, data, get set() { return set; }, name: `${data.base.title.zh}（${NAMES[set.kind]}）`, sha256: data.shas[set.kind], size: 0, get pages() { return sheets.length; }, page, bytes: null,
    // slides fill the window; a page of text stops where its lines are comfortable to read
    fit: { textbook: 1.35, base: 1.2, paper: 1.6, slides: 3 }[set.kind],
    place: async () => null,
    outline: async () => (set.kind === 'base' ? [...sheets[0].el.querySelectorAll('.r-h')].map(h => ({ title: h.querySelector('h2').textContent, level: 0, page: 1, y: sheets[0].h * (1 - placeOf(h, sheets[0])) })) : set.kind === 'slides' ? sheets.map((s, i) => ({ title: s.title?.[main()] || '', level: 0, page: i + 1, y: s.h }))
      : blocks.filter(b => b.t === 'h').map(b => { const at = find(b.id); return { title: b[main()], level: 0, page: at.n, y: sheets[at.n - 1].h * (1 - at.y) }; })),
    /** The size all pages are fitted by; the notes under a slide do not make it smaller. */
    same: set.kind === 'slides' ? [WIDTH.slides, 540] : null,
    get sizes() { return sheets.map(s => [s.w, s.h]); },
    find, block: id => blocks.find(b => b.id === id) || null, context: () => cx, nameOf, STATUS,
    /** Finds the words of a highlight again and gives it its page and rectangles; without them it is `lost`, or `away` in the language that is not shown. */
    spot(m) {
      if (!m.a) return m; const got = []; let away = false;
      for (const a of m.a) {
        let l = hosts(a.t); if (!l.length) { const [b, g, part] = a.t.split('|'), other = hosts(`${b}|${g === 'en' ? 'zh' : 'en'}|${part}`); if (other.length) { away = true; m.page = other[0].n; continue; } }
        let { s: from, e: to } = a; const whole = l.map(x => pieces(x.h).map(p => p.s).join('')).join('');
        if (whole.slice(from, to) !== a.q) { from = whole.indexOf(a.q); if (from < 0) { l = []; for (const s of sheets) for (const h of s.el.querySelectorAll('[data-t]')) { const i = l.length ? -1 : pieces(h).map(p => p.s).join('').indexOf(a.q); if (i >= 0 && !h.dataset.o) { l = [{ h, s, n: sheets.indexOf(s) + 1 }]; from = i; } } } to = from + a.q.length; }
        for (const { h, s, n } of l) inDoc(s, () => { const box = frame(s); for (const p of pieces(h)) { const x = Math.max(from, p.at), y = Math.min(to, p.at + p.s.length); if (y > x) for (const c of boxes(p, x - p.at, y - p.at)) got.push([n, box(c)]); } });
      }
      const n = got[0]?.[0]; m.rects = got.filter(g => g[0] === n).map(g => g[1]); if (n) m.page = n; m.away = !got.length && away; m.shut = !got.length && !away && m.a.some(a => gone.has(a.t.split('|')[0])); m.lost = !got.length && !away && !m.shut; return m;
    },
    /** The kinds of content in this edition that can be put away: [kind, name, how many]. */
    parts: () => Object.entries(PARTS).map(([k, [name]]) => [k, name, many(data.eds[set.kind]?.blocks).filter(b => b.t === k).length]).filter(p => p[2]),
    /** Lay everything out again: other language, notes on or off, or new content. */
    async relay(patch, fresh) { Object.assign(set, patch); if (fresh) { data = doc.data = fresh; await loadArt(); doc.name = `${data.base.title.zh}（${NAMES[set.kind]}）`; } build(); pages.clear(); doc.refs = null; },
    /** Which block is at this height of a page. */
    blockAt(n, y) { const s = sheets[n - 1]; if (!s) return null; return inDoc(s, () => { const f = frame(s), at = s.h * (1 - y); let best = null; for (const e of s.el.querySelectorAll('[data-b]')) { const b = f(e.getBoundingClientRect()); if (b[3] <= b[1]) continue; if (b[1] < at - 4) { best = e; break; } best = e; } return best?.dataset.b || null; }); },
    facts: id => { const b = blocks.find(x => x.id === id); return b ? uses(b) : cx.facts.has(id) ? [id] : []; },
    /** A heading stands for what follows it. */
    meant(id) { const i = blocks.findIndex(b => b.id === id); return i >= 0 && ['h', 'slide'].includes(blocks[i].t) && blocks[i + 1] ? blocks[i + 1].id : id; },
    /** The facts told around a block, the nearest first: what follows, then what came before. Another edition may tell only some of them. */
    around(id) { const i = blocks.findIndex(b => b.id === id); return i < 0 ? [doc.facts(id)] : [...blocks.slice(i, i + 8), ...blocks.slice(0, i).reverse(), ...blocks.slice(i + 8)].map(uses).filter(l => l.length); },
    fact: id => cx.facts.get(id) || null, sources: id => { const b = blocks.find(x => x.id === id) || (cx.facts.has(id) ? { id, use: [id] } : id.startsWith('fig-') ? { id, t: 'fig', fig: id.slice(4) } : null); return b ? sourcesOf(b, cx) : []; },
    html: rich, blockOf: k => blocks.find(b => b.t === 'fig' && b.fig === k)?.id || null,
    /** The paragraph of a page that holds these words, for a look at it from an answer. */
    said(n, q) { const flat = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''), want = flat(q); if (!want) return ''; const said = h => pieces(h).map(p => (p.tex === undefined ? p.s : `$${p.tex}$`)).join(''); const h = [...sheets[n - 1]?.el.querySelectorAll('[data-t]') || []].find(x => flat(said(x)).includes(want)); return h ? said(h) : ''; },
    /** The block that says most of the same facts, to stay with the same subject in another edition. */
    withFacts(lists) { for (const l of lists) { const b = doc.tells(l); if (b) return b; } return null; },
    tells(list) { if (set.kind === 'base') return list.find(f => cx.facts.has(f)) || null; let best = null, most = 0; for (const b of blocks) { const k = uses(b).filter(f => list.includes(f)).length; if (k > most) { most = k; best = b.id; } } const i = blocks.findIndex(b => b.id === best); for (let j = i - 1; j >= 0 && (set.kind === 'slides' || j === i - 1); j--) if (['h', 'slide'].includes(blocks[j].t)) return blocks[j].id; return best; }, // with its heading, or its whole slide
    toggle(id) { const on = !opened.delete(id); if (on) opened.add(id); const h = sheets.find(s => s.el.querySelector(`[data-ans="${CSS.escape(id)}"]`)), b = h.el.querySelector(`[data-ans="${CSS.escape(id)}"]`); b.setAttribute('aria-expanded', on); b.textContent = on ? '收起答案' : '看答案'; b.nextElementSibling.hidden = !on; const was = h.el.style.transform; h.el.style.transform = ''; size(h); h.el.style.transform = was; return sheets.indexOf(h) + 1; },
    /** A figure in words with what is set on it right now. */
    figure(k) { const f = data.base.figs?.[k], e = sheets.map(s => s.el.querySelector(`figure[data-fig="${CSS.escape(k)}"]`)).find(Boolean), n = label('fig', cx.no.get('fig:' + k) || '', main()), says = e?.querySelector('.plot')?.state?.() || simSays.get(k) || ''; return `${n}：${e?.querySelector('.ca')?.textContent || f?.about?.[main()] || ''}${says ? `（現在的設定：${says}）` : ''}`; },
    drawing: (k, W, H) => drawn(k, data.base.figs?.[k], W, { H, live: false }), eq: id => cx.facts.get(id)?.tex || '',
    caption: k => { const b = blocks.find(x => x.t === 'fig' && x.fig === k); return b ? rich(b[main()], main()) : ''; }, label: k => { const [a, b] = k.split(':'); return label(a, cx.no.get(k) || '', main()) + (b ? '' : ''); }, goal: k => cx.at.get(k),
    async retheme() { for (const [k] of art) { await paintArt(k); for (const s of sheets) for (const i of s.el.querySelectorAll(`[data-art="${CSS.escape(k)}"]`)) i.src = art.get(k).url; } const h = '#' + encodeURIComponent(JSON.stringify(colours())); for (const s of sheets) for (const i of s.el.querySelectorAll('iframe')) i.src = i.src.replace(/#.*$/, h); },
    close() { if (closed) return; closed = true; removeEventListener('message', heard); for (const a of art.values()) URL.revokeObjectURL(a.url); lay.remove(); },
    /** All pages one below the other at their real size, for pictures of them. */
    async print(host) { for (const [i, s] of sheets.entries()) { const p = el('pg'); p.dataset.n = i + 1; p.style.cssText = `position:relative;width:${s.w}px;height:${s.h}px;margin:0 auto 24px`; p.append(s.el); host.append(p); wake(s.el); } },
  };
  return doc;
}
