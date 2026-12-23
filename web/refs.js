// What a citation, a figure number or a link inside the file points to, as an area of a page that can be shown without going there.
// Many papers have no links at all, so [12], Fig. 3 and Table I are also recognised from the text.
import { cover, locate } from './doc.js';
import { strips } from './marks.js';

const ROMAN = /^[IVXL]+$/, REF = /^\s*\[(\d{1,3})\]/, HEAD = /^\s*(?:[IVX\d]+\.?\s*)?(?:r\s?eferences|bibliography|參考文獻|參考資料|引用文獻)\s*$/i;
const CAP = /^\s*(fig(?:ure|\.)?|圖|table|tab\.|表)\s*(\d+|[IVXL]+)\s*([.:：．|]?)\s*(\S?)/i, EQ = /\((\d{1,3}[a-z]?)\)\s*$/;
const kindOf = w => (/^(fig|圖)/i.test(w) ? 'fig' : 'table');
const NAME = { fig: n => `圖 ${n}`, table: n => `表 ${n}`, eq: n => `式 (${n})`, ref: n => `[${n}]` };
const tall = b => b[3] - b[1], wide = b => b[2] - b[0], join = bs => bs.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);

/** One per open file. Areas are {page, rect, marks?} in document coordinates (y goes up). */
export function makeRefs(doc) {
  const where = new Map(); // "fig 3" → {page, i: line number, score}
  const index = (async () => {
    let list = null; const refs = new Map();
    for (let n = 1; n <= Math.min(doc.pages, 3000); n++) {
      const pg = await doc.page(n), t = await pg.text(); let cols = null;
      /** "…the results in / Table I. The next sentence": a sentence that happens to break there, not a caption. */
      const midway = i => { const l = t.lines[i], p = t.lines[i - 1]; if (!p || p.box[1] < l.box[1] || p.box[1] - l.box[3] > 0.6 * tall(l.box) || /[.:;!?。：]\s*$/.test(p.s)) return false; cols ??= columns(t, pg); return prose(p, cols.of(p.box)); };
      t.lines.forEach((l, i) => {
        if (HEAD.test(l.s)) { list = { n, i }; refs.clear(); return; } // the last heading counts, not a line in the contents
        const c = CAP.exec(l.s), r = REF.exec(l.s), e = EQ.exec(l.s);
        if (c) { const k = `${kindOf(c[1])} ${c[2].toUpperCase()}`, score = midway(i) ? 0 : c[3] || !c[4] ? 2 : /[A-Z\u3000-\u9fff]/.test(c[4]) ? 1 : 0; if (score && score > (where.get(k)?.score || 0)) where.set(k, { page: n, i, score }); }
        if (r && !(list && refs.has(r[1]))) refs.set(r[1], { page: n, i });
        if (e && !/\beqs?\b|equation|式/i.test(l.s) && !where.has('eq ' + e[1])) where.set('eq ' + e[1], { page: n, i });
      });
    }
    for (const [k, v] of refs) where.set('ref ' + k, v);
    return where;
  })();

  /** The page's text block, and the column a line stands in. */
  function columns(t, pg) {
    const page = pg.toDoc({ x: 0, y: 0, w: pg.w, h: pg.h }, 1), all = t.lines.length ? join(t.lines.map(l => l.box)) : page, body = [Math.max(page[0], all[0]), page[1], Math.min(page[2], all[2]), page[3]], half = (body[0] + body[2]) / 2;
    const two = t.lines.filter(l => l.box[0] > half - 6 && wide(l.box) > 0.3 * wide(body)).length >= 6;
    return { page, of: b => (!two || (b[0] < half - 12 && b[2] > half + 12) ? [body[0], body[2]] : b[0] < half - 12 ? [body[0], half] : [half, body[2]]) };
  }
  const within = (b, [x0, x1]) => Math.min(b[2], x1) - Math.max(b[0], x0) > 0.5 * wide(b);
  /** A line of running text, not a label in a figure and not the row of a table: it fills the column, and densely. */
  const prose = (l, [x0, x1]) => wide(l.box) > 0.72 * (x1 - x0) && l.s.length * tall(l.box) * 0.42 > 0.8 * wide(l.box);
  const area = (c, n, [x0, x1], y0, y1) => ({ page: n, rect: [Math.max(c.page[0], x0 - 5), Math.max(c.page[1], y0), Math.min(c.page[2], x1 + 5), Math.min(c.page[3], y1)] });

  async function around({ page: n, i }, kind) {
    const pg = await doc.page(n), t = await pg.text(), c = columns(t, pg), l = t.lines[i], x = c.of(l.box), h = tall(l.box); let end = l.box[1];
    const next = k => { const m = t.lines[k]; return m && within(m.box, [x[0] - 4, x[1] + 4]) && m.box[3] < end + 0.6 * h && end - m.box[3] < 1.3 * h ? m : null; };
    if (kind === 'ref') { for (let k = i + 1; k < i + 10; k++) { const m = next(k); if (!m || REF.test(m.s)) break; end = m.box[1]; } return area(c, n, x, end - 3, l.box[3] + 1.5); }
    if (kind === 'eq') return area(c, n, x, l.box[1] - 26, l.box[3] + 26);
    for (let k = i + 1; k < i + 7; k++) { const m = next(k); if (!m) break; end = m.box[1]; }
    const col = t.lines.filter((m, k) => k !== i && within(m.box, x) && prose(m, x)), top = Math.min(c.page[3], l.box[3] + 330, ...col.filter(m => m.box[1] > l.box[3] - 2).map(m => m.box[1] - 2)), low = Math.max(c.page[1], l.box[1] - 260, ...col.filter(m => m.box[3] < end - 2).map(m => m.box[3] + 2));
    const above = top - l.box[3] > 44, below = end - low > 44; // a figure stands above its caption, a table below, unless there is no room for it
    return (kind === 'fig' ? above || !below : !below && above) ? area(c, n, x, end - 4, top) : area(c, n, x, low, l.box[3] + 5);
  }

  const lists = new Map();
  /** The places on a page that name something else in the file: [{key, rects, names, to: [where]}]. */
  function mentions(n) {
    if (!lists.has(n)) lists.set(n, (async () => {
      const w = await index, t = await (await doc.page(n)).exact(), out = []; if (!w.size || !t.has) return out;
      let s = ''; const from = []; t.items.forEach((it, i) => { const cs = [...it.s]; cs.forEach((c, j) => { for (const u of c) { s += u; for (let q = 0; q < u.length; q++) from.push([i, j / cs.length, (j + 1) / cs.length]); } }); if (it.eol) { s += ' '; from.push(null); } });
      const own = await (await doc.page(n)).text(), self = (r, to) => { const b = to.page === n && own.lines[to.i]?.box; return b && r.some(q => (q[1] + q[3]) / 2 > b[1] - 2 && (q[1] + q[3]) / 2 < b[3] + 2 && q[0] < b[0] + 60 && q[2] > b[0] - 2); };
      const add = (m, keys) => { const to = keys.map(k => w.get(k)); if (!to.length || to.some(x => !x)) return; const rects = strips(cover(t, from.slice(m.index, m.index + m[0].length).filter(Boolean))); if (!rects.length || self(rects, to[0])) return; out.push({ key: `${n} ${m.index}`, rects, to: to.map((x, i) => ({ ...x, kind: keys[i].split(' ')[0], name: NAME[keys[i].split(' ')[0]](keys[i].split(' ')[1]) })) }); };
      const many = [...s.matchAll(/\[(\d{1,3})\]\s*[-–—]\s*\[(\d{1,3})\]/g)]; // [9]–[11] is three of them
      for (const m of many) add(m, Array.from({ length: Math.max(1, Math.min(4, m[2] - m[1] + 1)) }, (_, k) => 'ref ' + (+m[1] + k)));
      for (const m of s.matchAll(/\[\s*(\d{1,3}(?:\s*[-–—,]\s*\d{1,3})*)\s*\]/g)) {
        if (many.some(x => m.index >= x.index && m.index < x.index + x[0].length)) continue; const nums = []; for (const p of m[1].split(',')) { const [a, b] = p.split(/[-–—]/).map(x => +x); for (let k = a; k <= Math.min(b || a, a + 5); k++) nums.push(k); } add(m, nums.slice(0, 4).map(k => 'ref ' + k));
      }
      for (const m of s.matchAll(/(?<![A-Za-z])(figs?\.|figures?|圖|tables?|tab\.|表)\s*(\d+|[IVXL]+)(?![A-Za-z\d]{2})/gi)) if (/^\d/.test(m[2]) || ROMAN.test(m[2])) add(m, [`${kindOf(m[1])} ${m[2]}`]);
      for (const m of s.matchAll(/(?:\beqs?\.|\bequations?|式)\s*\((\d{1,3}[a-z]?)\)/gi)) add(m, ['eq ' + m[1]]);
      return out;
    })().catch(e => { console.warn(e); return []; }));
    return lists.get(n);
  }

  /** Where a link inside the file leads. A target at a reference or a caption shows that thing, not just the lines below the point; `from` is what the link says, which finds it when the point is a little off. */
  async function link(dest, from = '') {
    const to = await doc.place(dest); if (!to) return null; const w = await index, said = /(fig|圖|tab|表)[a-z.]*\s*(\d+|[IVXL]+)/i.exec(from), num = /^\W*(\d{1,3})\W*$/.exec(from)?.[1];
    const known = async (...keys) => { for (const k of keys) { const x = w.get(k), [kind, n] = k.split(' '); if (x?.page === to.page) return { title: `${NAME[kind](n)}，第 ${to.page} 頁`, parts: [await around(x, kind)] }; } return null; };
    const by = said && await known(`${kindOf(said[1])} ${said[2].toUpperCase()}`); if (by) return by; const pg = await doc.page(to.page), t = await pg.text(), c = columns(t, pg); if (to.y == null) return { title: `第 ${to.page} 頁`, parts: [{ page: to.page, rect: c.page }] };
    const near = t.lines.map((l, i) => [l, i]).filter(([l]) => l.box[3] < to.y + 6 && l.box[3] > to.y - 40 && (to.x == null || l.box[2] > to.x) && (to.x == null || l.box[0] > to.x - 40)).sort(([a], [b]) => (Math.abs(b.box[3] - a.box[3]) > 3 ? b.box[3] - a.box[3] : a.box[0] - b.box[0]))[0];
    if (near) { const [l, i] = near, cap = CAP.exec(l.s), r = REF.exec(l.s); if (r) return { title: `[${r[1]}]，第 ${to.page} 頁`, parts: [await around({ page: to.page, i }, 'ref')] }; if (cap && (cap[3] || !cap[4])) return { title: `${NAME[kindOf(cap[1])](cap[2])}，第 ${to.page} 頁`, parts: [await around({ page: to.page, i }, kindOf(cap[1]))] }; }
    const same = num && await known('ref ' + num, 'fig ' + num, 'table ' + num, 'eq ' + num); if (same) return same;
    const x = near && to.x != null ? c.of(near[0].box) : [c.page[0] + 20, c.page[2] - 20]; return { title: `第 ${to.page} 頁`, parts: [area(c, to.page, x, to.y - 190, to.y + 8)] };
  }
  /** A quoted sentence in its surroundings. */
  async function quote(n, q) {
    const pg = await doc.page(n), t = await pg.exact(), own = await pg.text(), c = columns(own, pg), rects = q ? locate(t, q) : []; if (!rects.length) return { title: `第 ${n} 頁`, parts: [{ page: n, rect: c.page }] };
    const b = join(rects), x = c.of(b), all = join([b, ...own.lines.map(l => l.box).filter(l => within(l, x) && l[3] < b[3] + 42 && l[1] > b[1] - 42)]); return { title: `第 ${n} 頁`, parts: [{ ...area(c, n, x, all[1] - 3, all[3] + 3), marks: rects }] };
  }
  const show = async m => ({ title: m.to.length === 1 ? `${m.to[0].name}，第 ${m.to[0].page} 頁` : m.to.map(x => x.name).join(' '), parts: await Promise.all(m.to.map(x => around(x, x.kind))) });
  return { mentions, show, link, quote };
}
