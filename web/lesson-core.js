// What a lesson is, without any layout: shared by the page, the server and the tool for writing lessons.
// A lesson has one knowledge sheet (base.json: facts, formulas, numbers, figures, each with its source) and up to three
// editions written from it (textbook, paper, slides). An edition points to facts with `use`; it never brings its own formula or number.
import { compile, scope, solve, show, sci, power } from './expr.js';

export const KINDS = { textbook: '課本', paper: '論文', slides: '投影片' };
export const FACTS = { claim: '說法', eq: '公式', ex: '例子', q: '題目' };
/** Where a statement can come from. "kg" is a note of the user. */
export const SOURCES = { kg: '筆記', doc: '文件', ext: '外部', sim: '計算', syn: '解說', qa: '問答' };
export const BLOCKS = {
  textbook: ['h', 'p', 'eq', 'fig', 'ex', 'q', 'list', 'table', 'key', 'care'],
  paper: ['abstract', 'h', 'p', 'eq', 'fig', 'list', 'table'],
  slides: ['slide', 'p', 'eq', 'fig', 'list', 'table', 'key', 'big', 'say'],
};
/** What a reader may not want in a lesson: it is not written in new ones, and not shown in those there are. */
export const PARTS = { q: ['題目', '考你的題目和答案'], ex: ['例子', '用數字算一遍給你看'], key: ['重點', '一節最後的一句結論'], care: ['容易弄錯的地方', '常見的誤解和前提'], table: ['表格', '並排比較的資料'] };
const LABEL = { zh: { eq: '式', fig: '圖', ex: '例', q: '題', table: '表' }, en: { eq: 'Eq.', fig: 'Figure', ex: 'Example', q: 'Question', table: 'Table' } };
export const label = (kind, no, lang) => `${LABEL[lang][kind]} ${no}`;
export const many = v => (Array.isArray(v) ? v : v ? [v] : []);
export const uses = b => many(b.use);
/** The blocks without the kinds in `off`. A section or slide that then only has linking words left goes with them. */
export function without(blocks, off) {
  if (!many(off).length) return blocks; const parts = []; for (const b of blocks) { if (!parts.length || ['h', 'slide'].includes(b.t)) parts.push([]); parts.at(-1).push(b); }
  const says = b => !['h', 'slide', 'say'].includes(b.t) && (b.t !== 'p' || uses(b).length > 0), left = parts.flatMap(p => { const l = p.filter(b => !off.includes(b.t)); return l.length === p.length || l.some(says) ? l : []; }); return left.length ? left : blocks;
}

/** Everything needed to turn the text of one edition into sentences: numbers of figures and formulas, values, facts. */
export function context(base, ed) {
  const facts = new Map(many(base.facts).map(f => [f.id, f])), no = new Map(), at = new Map(), count = {};
  const put = (kind, key, id) => { const k = `${kind}:${key}`; if (no.has(k)) return; no.set(k, count[kind] = (count[kind] || 0) + 1); at.set(k, id); };
  for (const b of many(ed?.blocks)) { if (b.t === 'eq') put('eq', uses(b)[0], b.id); if (b.t === 'fig') put('fig', b.fig, b.id); if (['ex', 'q', 'table'].includes(b.t)) put(b.t, b.id, b.id); }
  let values = scope(); try { values = solve(base.values || {}); } catch { /* the check names the value that is wrong */ }
  return { base, ed, facts, no, at, values };
}

const TOKEN = /\{\{\s*([a-z]+:)?([\w-]+)\s*\}\}/g;
/** Fills {{h0}} with the number and {{fig:pulse}} with 圖 1. `ref` may wrap the second kind. Unknown names go to `miss`. */
export function fill(s, lang, cx, { ref = (k, t) => t, miss = k => `{{${k}}}` } = {}) {
  const value = (k, math) => { const v = cx.base.values?.[k]; if (!v || cx.values[k] === undefined) return miss(k); const t = show(cx.values[k], v.d); return math ? t.replace(/,/g, '{,}') : t; };
  return String(s ?? '').split(/(\$[^$]+\$)/).map((part, i) => part.replace(TOKEN, (_, kind, key) => {
    if (!kind) return value(key, i % 2 === 1);
    const k = kind + key, n = cx.no.get(k); return n ? ref(k, label(kind.slice(0, -1), n, lang)) : miss(k);
  })).join('');
}

/** Where a block gets what it says: [{key, q, p, fact}], one entry per place. A block without facts is the writer's own linking text. */
export function sourcesOf(b, cx) {
  const out = [], add = (s, fact) => { if (!out.some(o => o.key === s.s && o.q === (s.q || '') && o.p === s.p)) out.push({ key: s.s, q: s.q || '', p: s.p, fact }); };
  for (const id of uses(b)) for (const s of many(cx.facts.get(id)?.src)) add(s, id);
  if (b.t === 'fig') for (const s of many(cx.base.figs?.[b.fig]?.src)) add(s);
  return out;
}

/** The pieces of text of a block in one language. */
export function textsOf(b, lang) {
  const t = lang === 'en' ? 'en' : 'zh', pick = x => (x && typeof x === 'object' ? x[t] : x), o = [b[t]];
  if (b.t === 'q') o.push(b['a' + t]);
  for (const x of many(b.items)) o.push(pick(x)); for (const x of many(b.head)) o.push(pick(x)); for (const r of many(b.rows)) for (const c of r) o.push(pick(c));
  return o.filter(x => x !== undefined && x !== null && x !== '').map(String);
}

/** A figure in words, for the model that answers questions about the lesson. */
export function figText(f, lang) {
  if (!f) return ''; const t = x => x?.[lang] || x?.zh || '';
  if (f.t !== 'plot') return `（${f.t === 'sim' ? '可以操作的模擬' : '圖'}：${t(f.about)}）`;
  const panel = p => (p.t === 'bars' ? many(p.bars).map(b => `長條 ${b.label}：${b.y}`) : many(p.lines).map(l => `曲線 ${t(l)}：${l.y}`)).join('；');
  return `（可以操作的圖。${many(f.params).map(p => `拉桿 ${t(p)}：${p.min} 到 ${p.max}，預設 ${p.value}`).join('；')}。${many(f.let).map(([k, e]) => `${k} = ${e}`).join('；')}。${many(f.panels).map(panel).join('。')}）`;
}

/** One block as plain text with LaTeX, as sent along with a question. */
export function plainOf(b, lang, cx) {
  const f = s => fill(s, lang, cx).replace(/\*\*/g, ''), n = k => (cx.no.get(k) ? label(k.split(':')[0], cx.no.get(k), lang) + ' ' : ''), body = textsOf(b, lang).map(f);
  if (b.t === 'eq') return `${n('eq:' + uses(b)[0])}$$${cx.facts.get(uses(b)[0])?.tex || ''}$$`;
  if (b.t === 'fig') return `${n('fig:' + b.fig)}${body.join(' ')} ${figText(cx.base.figs?.[b.fig], lang)}`;
  if (b.t === 'h' || b.t === 'slide') return '# ' + body.join(' ');
  if (b.t === 'list') return body.map(x => '- ' + x).join('\n');
  return (['ex', 'q', 'table'].includes(b.t) ? n(`${b.t}:${b.id}`) : '') + body.join(b.t === 'q' ? '\n答：' : ' ');
}

/* ---------- plots ---------- */
export function withLets(f, s) { for (const [k, e] of many(f.let)) s[k] = run(e, s); return s; }
export const run = (e, s) => (typeof e === 'number' ? e : compile(e).run(s));
/** The numbers of a plot for the given slider positions: the lesson's values, the data, the sliders, and every `let` in order. */
export function plotScope(f, cx, now = {}) {
  const s = scope(cx.values, f.data || {}); for (const p of many(f.params)) s[p.id] = now[p.id] ?? p.value;
  return withLets(f, s);
}
export { compile, scope, solve, show, sci, power };
