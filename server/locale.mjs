// The interface is written in Traditional Chinese. locales/<language>.json gives every text of it in another language, with the
// Chinese as the key, and the server swaps the texts when it sends a file: the sources stay readable and need no wrapper around each text.
//   "第 {0} 頁": "Page {0}"                    {0}, {1} … stand for the ${…} of a template, in the order of the source
//   "{0} 個問題": "{0} {0|question|questions}"  one or many
//   "關@web/view.js": "Close"                   only for the text in that file
//   "一般知識": null                            not a text but a value the program compares: it stays
// What stands in the source in both languages next to each other is left alone: {zh: …, en: …}, and word('…', '…'), which picks by the language of a lesson.
// `node tools/locale.mjs` lists what is missing or no longer used.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'acorn';

export const HAN = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/;
const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../locales');
const SLOT = /\{(\d+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g;

/* ---------- finding the texts ---------- */
const ESC = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };
const cook = raw => raw.replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|(\r\n|[^]))/gi, (_, a, b, c, d) => (d !== undefined ? (d === '\n' || d === '\r\n' ? '' : ESC[d] ?? d) : String.fromCodePoint(parseInt(a || b || c, 16))));
/** Splits markup into the runs a reader sees: text between tags, and values of attributes. `items` are {at, ch} or {node}. */
function runs(items) {
  const out = []; let state = 'text', quote = '', run = [];
  const close = () => { if (run.length) out.push({ items: run, attr: state === 'attr' }); run = []; };
  for (let i = 0; i < items.length; i++) {
    const x = items[i];
    if (x.node) { if (state !== 'tag') { if (x.node.type === 'CallExpression' && x.node.callee.name === 'icon') close(); else run.push(x); } continue; }
    const next = items[i + 1]?.ch;
    if (state === 'text') { if (x.ch === '<' && next && /[a-z/!]/i.test(next)) { close(); state = 'tag'; } else run.push(x); }
    else if (state === 'tag') { if (x.ch === '>') state = 'text'; else if (x.ch === '"' || x.ch === "'") { quote = x.ch; state = 'attr'; } }
    else if (x.ch === quote) { close(); state = 'tag'; } else run.push(x);
  }
  close(); return out;
}
/** One text of the interface: where it stands in the source, its key, and the expressions in it. */
function unit({ items, attr }, quote) {
  while (items.length && items[0].ch !== undefined && /\s/.test(items[0].ch)) items = items.slice(1);
  while (items.length && items.at(-1).ch !== undefined && /\s/.test(items.at(-1).ch)) items = items.slice(0, -1);
  if (!items.some(x => x.ch && HAN.test(x.ch))) return null;
  let key = '', raw = ''; const args = [], flush = () => { key += cook(raw).replace(/[{}]/g, c => c + c); raw = ''; };
  for (const x of items) if (x.node) { flush(); key += `{${args.push(x.node) - 1}}`; } else raw += x.ch;
  flush(); return { start: items[0].at, end: items.at(-1).to, key, args, attr, quote };
}
const chars = (code, from, to) => { const l = []; for (let i = from; i < to;) { const n = code[i] === '\\' ? (/^\\u\{[\da-f]+\}|^\\u[\da-f]{4}|^\\x[\da-f]{2}|^\\\r\n|^\\[^]/i.exec(code.slice(i, i + 12))?.[0].length || 1) : 1; l.push({ at: i, to: i + n, ch: code.slice(i, i + n) }); i += n; } return l; };

/** Texts of a script, in the order of the source. `node` is the literal each one is in, `up` the nodes around it. */
export function inScript(code) {
  const found = [], add = (items, quote, node, up) => { for (const r of runs(items)) { const u = unit(r, quote); if (u) found.push({ ...u, node, up }); } };
  const walk = (n, up) => {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'Literal') { if (typeof n.value === 'string' && HAN.test(n.value) && !isKey(n, up[0])) add(chars(code, n.start + 1, n.end - 1), code[n.start], n, up); return; }
    if (n.type === 'TemplateLiteral' && up[0]?.type !== 'TaggedTemplateExpression') {
      const items = []; n.quasis.forEach((q, i) => { items.push(...chars(code, q.start, q.end)); const e = n.expressions[i]; if (e) items.push({ node: e, at: q.end, to: n.quasis[i + 1].start }); }); add(items, '`', n, up);
    }
    if (n.type === 'Property' && (n.key.name || n.key.value) === 'zh' && up[0]?.properties.some(p => (p.key?.name || p.key?.value) === 'en')) return;
    const both = n.type === 'CallExpression' && /^(word|part)$/.test(n.callee.name || '') ? n.arguments : [];
    for (const k of Object.keys(n)) { const v = n[k]; if (k === 'type' || !v || typeof v !== 'object') continue; if (Array.isArray(v)) for (const [i, x] of v.entries()) { if (v === both && /^(Literal|TemplateLiteral)$/.test(x.type) && HAN.test(code.slice(x.start, x.end)) && both[i + 1] && /^(Literal|TemplateLiteral)$/.test(both[i + 1].type) && !HAN.test(code.slice(both[i + 1].start, both[i + 1].end))) continue; walk(x, [n, ...up]); } else walk(v, [n, ...up]); }
  };
  walk(parse(code, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true }), []); return found.sort((a, b) => a.start - b.start || b.end - a.end);
}
/** Names of properties are not texts, and neither is what stands in both languages next to each other: {zh: '…', en: '…'}. */
const isKey = (n, up) => (up?.type === 'Property' && ((up.key === n && !up.computed) || (up.value === n && (up.key.name || up.key.value) === 'zh'))) || (up?.type === 'MemberExpression' && up.property === n) || /^(Import|Export)/.test(up?.type || '');
/** Texts of a page. */
export const inPage = code => runs(chars(code.replace(/<!--[^]*?-->|<(script|style)[^>]*>[^]*?<\/\1>/g, m => ' '.repeat(m.length)), 0, code.length)).map(r => unit(r, '')).filter(Boolean);

/* ---------- swapping them ---------- */
const lookup = (dict, key, file) => { const own = dict[`${key}@${file}`]; return own !== undefined ? own : dict[key]; };
const quoted = (s, q) => (q ? s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replaceAll(q, '\\' + q).replace(/\$\{/g, q === '`' ? '\\${' : '${') : s);
/** The same file with the texts of `dict`. A text that is not in there stays as it is; `missing` hears of it. */
export function swap(file, code, dict, missing) {
  if (!HAN.test(code)) return code; const html = file.endsWith('.html'), list = (html ? inPage(code) : inScript(code)).map(u => { const to = lookup(dict, u.key, file); if (to === undefined) missing?.(u.key, file); return { ...u, to }; }).filter(u => typeof u.to === 'string');
  const piece = (from, to, all) => { // everything between two places, with the texts in there swapped, also those inside an expression of another one
    let out = '', at = from;
    for (let i = 0; i < all.length;) {
      const u = all[i], inner = []; let j = i + 1; while (j < all.length && all[j].start < u.end) inner.push(all[j++]); i = j;
      let s = '', last = 0; for (const m of u.to.matchAll(/\{\{|\}\}|\{(\d+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g)) {
        s += quoted(plainAttr(u, u.to.slice(last, m.index)), u.quote); last = m.index + m[0].length; if (m[1] === undefined) { s += m[0][0]; continue; }
        const e = u.args[+m[1]]; if (!e) throw new Error(`locales: ${file}: {${m[1]}} is not in "${u.key}"`);
        const x = piece(e.start, e.end, inner.filter(v => v.start >= e.start && v.end <= e.end)); s += m[2] === undefined ? `\${${x}}` : `\${(${x}) == 1 ? ${JSON.stringify(m[2])} : ${JSON.stringify(m[3])}}`;
      }
      out += code.slice(at, u.start) + s + quoted(plainAttr(u, u.to.slice(last)), u.quote); at = u.end;
    }
    return out + code.slice(at, to);
  };
  return piece(0, code.length, list);
}
const plainAttr = (u, s) => (u.attr ? s.replace(/"/g, '&quot;') : s);

/* ---------- the language that is shown ---------- */
/** The languages there are words for. */
export const LANGUAGES = Object.fromEntries(Object.entries({ zh: '繁體中文', en: 'English' }).filter(([k]) => k === 'zh' || fs.existsSync(path.join(DIR, k + '.json'))));
const dicts = new Map(), sent = new Map();
function dictOf(lang) { if (!dicts.has(lang)) { let d = null; try { d = JSON.parse(fs.readFileSync(path.join(DIR, lang + '.json'), 'utf8')); } catch { } dicts.set(lang, d); } return dicts.get(lang); }
let shown = 'zh';
export const language = () => shown;
/** From the setting, or, when that says 'auto', from what the browser asks for. */
export function choose(want, accepts = '') { shown = want in LANGUAGES ? want : /^\s*zh\b/i.test(accepts) || !accepts || !LANGUAGES.en ? 'zh' : 'en'; return shown; }
/** A file of the page in the language that is shown. */
export function inLanguage(file, code) {
  const dict = shown === 'zh' ? null : dictOf(shown); if (!dict) return code; const id = shown + file, had = sent.get(id); if (had?.code === code) return had.out;
  const out = swap(file, code, dict); sent.set(id, { code, out }); return out;
}
const patterns = new Map();
/** A message of the server in the language that is shown. The parts that were filled in are found by the words around them. */
export function say(text, lang = shown) {
  if (lang === 'zh' || typeof text !== 'string' || !HAN.test(text)) return text; const dict = dictOf(lang); if (!dict) return text; if (typeof dict[text] === 'string') return dict[text].replace(/\{\{|\}\}/g, m => m[0]);
  if (!patterns.has(lang)) patterns.set(lang, Object.entries(dict).filter(([k, v]) => /\{\d+\}/.test(k) && typeof v === 'string' && !/@[\w/]+\.\w+$/.test(k)).map(([k, v]) => ({ re: new RegExp('^' + k.split(/\{\d+\}/).map(s => s.replace(/\{\{|\}\}/g, m => m[0]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([^]*?)') + '$'), v, n: k.replace(/\{\d+\}/g, '').length })).sort((a, b) => b.n - a.n));
  for (const p of patterns.get(lang)) { const m = p.re.exec(text); if (m) return p.v.replace(SLOT, (_, i, one, many) => { const x = say(m[+i + 1], lang); return one === undefined ? x : +x === 1 ? one : many; }).replace(/\{\{|\}\}/g, m => m[0]); }
  return text;
}
