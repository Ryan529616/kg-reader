// Lessons under data/lessons/<id>/: written by the user's own agent, checked here, shown by the reader.
//   base.json      the knowledge sheet as it is now          fixed.json   the sheet as the user last agreed to it
//   textbook.json, paper.json, slides.json   the editions    stamp.json   which state of the sheet each edition was written from
//   figs/  pictures      sims/  small simulations            history/     what was there before a change made in the reader
// The user's notes are only read. The tool for writing lessons uses the same checks, so the agent sees what the reader would complain about.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import katex from 'katex';
import { config, ROOT } from './config.mjs';
import { InputError } from './store.mjs';
import { note } from './notes.mjs';
import { KINDS, FACTS, SOURCES, BLOCKS, PARTS as CONTENT, context, fill, textsOf, uses, many, plotScope, withLets, run, compile, scope, solve } from '../web/lesson-core.js';

const ID = /^[a-z0-9][a-z0-9-]{1,60}$/, KEY = /^[A-Za-z][\w-]{0,40}$/, FILE = { image: /^[a-z0-9][\w-]{0,60}\.(svg|png|jpg|webp)$/i, sim: /^[a-z0-9][\w-]{0,60}\.html$/i };
export const home = () => path.join(config.dataDir, 'lessons');
export const dirOf = id => { if (!ID.test(id || '')) throw new InputError('教材的代號不對，只能用小寫英文、數字和連字號。'); return path.join(home(), id); };
export const checkKind = k => { if (!Object.hasOwn(KINDS, k)) throw new InputError('沒有這種版本。'); return k; };
const hash = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 12);
/** The reader keeps questions and highlights per document; an edition of a lesson is one, whatever its text is at the moment. */
export const docSha = (id, kind) => crypto.createHash('sha256').update(`lesson:${id}:${kind}`).digest('hex');

function read(file) {
  let s; try { s = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try { return JSON.parse(s.replace(/^\uFEFF/, '')); } catch (e) { throw new InputError(`${path.basename(file)} 不是完整的 JSON：${e.message}`, 'corrupt'); }
}
function write(file, v) {
  fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1) + '\n'); fs.renameSync(tmp, file);
}
const files = id => { const d = dirOf(id); return { d, base: path.join(d, 'base.json'), fixed: path.join(d, 'fixed.json'), stamp: path.join(d, 'stamp.json'), ed: k => path.join(d, checkKind(k) + '.json') }; };
export function raw(id) {
  const f = files(id), base = read(f.base); if (!base) throw new InputError('找不到這份教材。', 'gone');
  return { base, fixed: read(f.fixed), stamp: read(f.stamp) || {}, eds: Object.fromEntries(Object.keys(KINDS).map(k => [k, read(f.ed(k))]).filter(([, v]) => v)) };
}

/* ---------- the notes and other sources ---------- */
/** One of the user's notes: a source of the kind "kg". */
export const kgPage = note;
/** Letters and digits only, so line breaks, bold signs and brackets do not hide a quote. */
const letters = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const holds = (text, q) => { const a = letters(q); return a.length > 0 && letters(text).includes(a); };
/** Words and Chinese characters. */
const tokens = s => (String(s).match(/[\u3400-\u9fff]|[\p{L}\p{N}]+/gu) || []).reduce((n, w) => n + (/^[\u3400-\u9fff]{2,}/.test(w) ? w.length : 1), 0), wide = s => [...String(s || '')].reduce((n, c) => n + (c > '\u2e80' ? 2 : 1), 0);
const pdfs = new Map();
/** The text of one page of a PDF, as the quotes are compared with it. */
export async function pdfPage(file, n) {
  if (!pdfs.has(file)) pdfs.set(file, (async () => {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs'), data = new Uint8Array(fs.readFileSync(file)), sha = crypto.createHash('sha256').update(data).digest('hex');
    return { sha, pdf: await getDocument({ data, isEvalSupported: false, verbosity: 0 }).promise };
  })());
  const { sha, pdf } = await pdfs.get(file); if (!(n >= 1 && n <= pdf.numPages)) return { sha, pages: pdf.numPages, text: null };
  return { sha, pages: pdf.numPages, text: (await (await pdf.getPage(n)).getTextContent()).items.map(i => (i.str || '') + (i.hasEOL ? '\n' : '')).join('').replace(/([A-Za-z])-\n(?=[a-z])/g, '$1') };
}

/* ---------- what changed ---------- */
const NAMES = /\{\{\s*([\w-]+)\s*\}\}/g, namesIn = s => [...String(s ?? '').matchAll(NAMES)].map(m => m[1]);
/** Every piece of the sheet with a fingerprint: f: facts, v: values, g: figures. */
function pieces(base) {
  let v = {}; try { v = solve(base.values || {}); } catch { /* the check reports it */ } const out = {};
  for (const f of many(base.facts)) { const { src, ...said } = f; out['f:' + f.id] = hash([said, namesIn(JSON.stringify(said)).map(k => v[k])]); }
  for (const [k, x] of Object.entries(base.values || {})) out['v:' + k] = hash([v[k], x.d, x.unit]);
  for (const [k, g] of Object.entries(base.figs || {})) out['g:' + k] = hash(g);
  return out;
}
function usedBy(ed) {
  const s = new Set(); for (const b of many(ed?.blocks)) { for (const u of uses(b)) s.add('f:' + u); if (b.t === 'fig') s.add('g:' + b.fig); for (const l of ['zh', 'en']) for (const t of textsOf(b, l)) for (const k of namesIn(t)) s.add('v:' + k); }
  return s;
}
/** What an edition has not caught up with: pieces it uses that changed since it was written, and facts that are new since then. */
export function behind(base, ed, stamp) {
  if (!ed) return null; if (!stamp) return { never: true, changed: [], added: [] };
  const now = pieces(base), used = usedBy(ed); return { changed: [...used].filter(k => now[k] !== stamp.pieces[k]), added: Object.keys(now).filter(k => k.startsWith('f:') && !(k in stamp.pieces) && !used.has(k)) };
}
/** What is different from the sheet the user agreed to: [{what, id, was, now}]. */
export function pending(base, fixed) {
  if (!fixed) return []; const a = fixed.base, out = [], same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const by = (what, x, y) => { for (const id of new Set([...Object.keys(x), ...Object.keys(y)])) if (!same(x[id], y[id])) out.push({ what, id, was: x[id] ?? null, now: y[id] ?? null }); };
  const facts = b => Object.fromEntries(many(b.facts).map(f => [f.id, f]));
  if (!same([a.title, a.lede], [base.title, base.lede])) out.push({ what: 'title', id: '', was: { ...a.title }, now: { ...base.title } });
  by('fact', facts(a), facts(base)); by('value', a.values || {}, base.values || {}); by('fig', a.figs || {}, base.figs || {}); by('source', a.sources || {}, base.sources || {});
  return out;
}

/* ---------- checks ---------- */
const texOk = (t, display) => { try { katex.renderToString(t, { displayMode: display, throwOnError: true, strict: 'ignore' }); return ''; } catch (e) { return e.message.replace(/^KaTeX parse error: /, ''); } };
const numbersIn = s => [...String(s).replace(/\{,\}/g, ',').replace(/−/g, '-').matchAll(/(?<![\w.])\d[\d,]*(?:\.\d+)?/g)].map(m => +m[0].replace(/,/g, '')).filter(Number.isFinite);
const telling = n => !Number.isInteger(n) || n >= 11; // small whole numbers are mostly counting words
const MAINLAND = /默認|視頻|軟件|硬件|網絡|帶寬|內存|信息|程序|質量好|優化器件|通過率高|用戶|屏幕|打印|緩存|兼容性好/;
const say = o => o?.zh || o?.en || '';

/**
 * Everything that is wrong with a lesson, in words the writer can act on.
 * @param {{kind?:string, pdf?:boolean}} [o] kind: only this edition; pdf: also look up quotes in PDF files (slower)
 * @returns {Promise<{problems:{level:'error'|'warn', file:string, at:string, text:string}[]}>}
 */
export async function check(id, { kind, pdf = false, off = [] } = {}) {
  const problems = [], { d } = files(id); let all;
  const note = (level, file, at, text) => problems.push({ level, file, at, text }), done = () => ({ problems: problems.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1)) });
  try { all = raw(id); } catch (e) { note('error', '', '', e.message); return done(); }
  const { base, eds } = all, B = 'base.json', bad = (at, t) => note('error', B, at, t), hint = (at, t) => note('warn', B, at, t);
  const both = (o, at, file = B) => { for (const l of ['zh', 'en']) if (!String(o?.[l] ?? '').trim()) note('error', file, at, l === 'zh' ? '少了中文' : '少了英文'); };
  const cx = context(base, null);
  /** Text checks that hold everywhere: names exist, formulas can be set, no markup, Taiwanese wording. */
  const text = (s, lang, at, file, c) => {
    const lost = []; const full = fill(s, lang, c, { miss: k => { lost.push(k); return '0'; } });
    for (const k of new Set(lost)) note('error', file, at, k.includes(':') ? `提到 {{${k}}}，但這一版沒有放它` : `用到 {{${k}}}，底稿的 values 沒有這個數值`);
    for (const m of full.matchAll(/\$([^$]+)\$/g)) { const e = texOk(m[1]); if (e) note('error', file, at, `公式排不出來：${m[1]}（${e}）`); }
    if ((full.match(/\$/g) || []).length % 2) note('error', file, at, '有一個 $ 沒有成對');
    if (/<\/?[a-z][^>]*>/i.test(full.replace(/\$[^$]*\$/g, ''))) note('warn', file, at, '文字裡有 HTML 標籤，會原樣顯示出來');
    if (lang === 'zh') { const w = full.match(MAINLAND); if (w) note('warn', file, at, `「${w[0]}」不是台灣的說法`); }
    return full;
  };

  if (base.id !== id) bad('id', `id 要和資料夾名稱一樣（${id}）`);
  both(base.title, 'title'); both(base.lede, 'lede');
  const sources = base.sources || {}, seen = {};
  for (const [k, s] of Object.entries(sources)) {
    const at = 'sources.' + k; if (!KEY.test(k)) bad(at, '代號只能用英文、數字、連字號');
    if (!Object.hasOwn(SOURCES, s.kind)) { bad(at, `kind 要是 ${Object.keys(SOURCES).join('、')} 其中一種`); continue; }
    if (!s.title && !['syn', 'qa'].includes(s.kind)) bad(at, '少了 title');
    if (s.kind === 'kg') { const p = seen[k] = kgPage(s.path); if (!p) bad(at, `${SOURCES.kg} 沒有這一頁：${s.path}`); else { if (p.status === 'needs-source') hint(at, `${SOURCES.kg} 這一頁還是空殼（needs-source），不能當依據`); if (s.status && s.status !== p.status) hint(at, `status 寫 ${s.status}，${SOURCES.kg} 現在是 ${p.status}`); } }
    if (wide(s.short || s.title) > 34 && !['sim', 'syn', 'qa'].includes(s.kind)) hint(at, '名稱太長，頁邊每一段都會出現。加一個 short，例如「課本 §10.6」');
    if (s.kind === 'ext' && !/^https?:\/\//.test(s.url || '')) hint(at, '外部來源最好附網址');
    if (s.kind === 'doc' && !s.path) hint(at, '沒有 path，檢查不了引文；閱讀器裡也只能從最近開過的檔案找');
  }
  try { solve(base.values || {}); } catch (e) { bad('values', e.message); }
  for (const [k, v] of Object.entries(base.values || {})) { if (!KEY.test(k)) bad('values.' + k, '名稱只能用英文、數字、底線'); if ((v.v === undefined) === (v.calc === undefined)) bad('values.' + k, 'v 和 calc 要剛好寫一個'); if (v.v !== undefined && typeof v.v !== 'number') bad('values.' + k, 'v 要是數字'); }

  const facts = many(base.facts), ids = new Set(); if (!facts.length) bad('facts', '底稿沒有內容');
  for (const f of facts) {
    const at = f.id || '（沒有 id）'; if (!KEY.test(f.id || '')) bad(at, 'fact 的 id 不對'); if (ids.has(f.id)) bad(at, 'id 重複'); ids.add(f.id);
    if (!Object.hasOwn(FACTS, f.t)) bad(at, `t 要是 ${Object.keys(FACTS).join('、')} 其中一種`);
    if (f.t === 'eq') { const e = f.tex ? texOk(f.tex, true) : '沒有 tex'; if (e) bad(at, `公式排不出來：${e}`); }
    both(f, at); for (const l of ['zh', 'en']) { text(f[l], l, at, B, cx); if (f.if) text(f.if[l], l, at, B, cx); }
    if (!many(f.src).length) bad(at, '沒有出處。真的找不到就用 kind 為 syn 的來源，讓讀者知道這是解說');
    for (const s of many(f.src)) {
      const o = sources[s.s]; if (!o) { bad(at, `出處 ${s.s} 不在 sources 裡`); continue; }
      if (s.q && (o.kind === 'kg' || o.kind === 'doc') && tokens(s.q) < 4) hint(at, `引文「${s.q}」太短，看不出支持什麼`);
      if (o.kind === 'kg') { if (!s.q) bad(at, `${SOURCES.kg} 出處（${s.s}）要附一句原文 q`); else if (seen[s.s] && !holds(seen[s.s].body, s.q)) bad(at, `${SOURCES.kg} 的「${seen[s.s].title}」裡找不到這句：${s.q}`); if (seen[s.s]?.status === 'needs-source') bad(at, `「${seen[s.s].title}」是空殼，不能當依據`); }
      if (o.kind === 'ext' && !s.q && !o.note) hint(at, `外部出處（${s.s}）請用 q 或 note 寫清楚在哪裡`);
      if (o.kind === 'doc') {
        if (!s.p || !s.q) bad(at, `文件出處（${s.s}）要有頁碼 p 和原文 q`);
        else if (pdf && o.path) try { const g = await pdfPage(o.path, s.p); if (o.sha256 && o.sha256 !== g.sha) hint('sources.' + s.s, 'sha256 和檔案對不上'); if (g.text === null) bad(at, `這份文件只有 ${g.pages} 頁，沒有第 ${s.p} 頁`); else if (!g.text.trim()) hint(at, `第 ${s.p} 頁沒有文字層，引文沒有核對`); else if (!holds(g.text, s.q)) bad(at, `第 ${s.p} 頁找不到這句：${s.q}`); } catch (e) { hint('sources.' + s.s, `讀不到文件，引文沒有核對：${e.message}`); }
      }
    }
  }
  for (const [k, g] of Object.entries(base.figs || {})) {
    const at = 'figs.' + k; if (!KEY.test(k)) bad(at, '代號不對');
    if (g.t === 'plot') plotCheck(g, cx, t => bad(at, t));
    else if (g.t === 'sim' || g.t === 'image') {
      both(g.about, at + '.about'); const sub = g.t === 'sim' ? 'sims' : 'figs'; if (!FILE[g.t].test(g.file || '')) { bad(at, 'file 的名稱不對'); continue; }
      let s; try { s = fs.readFileSync(path.join(d, sub, g.file)); } catch { bad(at, `找不到 ${sub}/${g.file}`); continue; }
      if (s.length > (g.t === 'sim' ? 300e3 : 3e6)) bad(at, '檔案太大'); const src = g.t === 'sim' || g.file.endsWith('.svg') ? s.toString('utf8') : '';
      if (g.t === 'sim') { if (/https?:\/\/(?!www\.w3\.org)|\bfetch\s*\(|XMLHttpRequest|WebSocket|\bimport\s*\(|<script[^>]+src=/.test(src)) hint(at, '模擬不能連網，也載不到外部檔案，要全部寫在這個檔案裡'); if (/localStorage|sessionStorage|document\.cookie/.test(src)) bad(at, '模擬裡不能用 localStorage 或 cookie，會直接出錯'); if (!/var\(--/.test(src)) hint(at, '沒有用 var(--ink)、var(--acc) 這些顏色，夜間模式會看不清楚'); }
      else if (src && !/var\(--/.test(src)) hint(at, 'SVG 沒有用 var(--ink)、var(--acc) 這些顏色，夜間模式會看不清楚');
    } else bad(at, 't 要是 plot、sim 或 image');
  }

  for (const [k, ed] of Object.entries(eds)) {
    if (kind && k !== kind) continue; const F = k + '.json', err = (at, t) => note('error', F, at, t), tip = (at, t) => note('warn', F, at, t), c = context(base, ed), blocks = many(ed.blocks), had = new Set();
    if (ed.kind !== k) err('kind', `kind 要寫 ${k}`); if (!blocks.length) { err('blocks', '沒有內容'); continue; }
    const extra = off.filter(t => blocks.some(b => b.t === t)); if (extra.length) tip('', `使用者關掉了${extra.map(t => CONTENT[t][0]).join('、')}，這些段落在閱讀器裡不會顯示。新寫的版本不要放；以前寫好的留著就好`);
    let slide = null, own = 0, prose = 0; const spoken = [], bare = () => { if (slide?.all && !slide.chars && !slide.figs) tip(slide.at, '這張只有公式。加一句話或一張圖，說它代表什麼'); };
    for (const b of blocks) {
      const at = b.id || '（沒有 id）'; if (!KEY.test(b.id || '')) err(at, 'block 的 id 不對'); if (had.has(b.id)) err(at, 'id 重複'); had.add(b.id);
      if (!BLOCKS[k].includes(b.t)) { err(at, `${KINDS[k]}版沒有 ${b.t} 這種段落，可以用 ${BLOCKS[k].join('、')}`); continue; }
      for (const u of uses(b)) if (!ids.has(u)) err(at, `use 的 ${u} 不在底稿裡`);
      if (b.t === 'eq') { if (uses(b).length !== 1 || c.facts.get(uses(b)[0])?.t !== 'eq') err(at, 'eq 要用 use 指到底稿裡的一條公式'); continue; }
      if (b.t === 'fig' && !base.figs?.[b.fig]) err(at, `底稿沒有 ${b.fig} 這張圖`);
      if (b.t === 'list') { if (!many(b.items).length) err(at, 'items 是空的'); for (const x of many(b.items)) both(x, at, F); }
      else if (b.t === 'table') { if (!many(b.head).length || !many(b.rows).length) err(at, '表格要有 head 和 rows'); if (many(b.rows).some(r => r.length !== many(b.head).length)) err(at, '每一列的格數要和 head 一樣'); }
      else both(b, at, F);
      if (b.t === 'q') both({ zh: b.azh, en: b.aen }, at + ' 的答案', F);
      const said = {}; for (const l of ['zh', 'en']) said[l] = textsOf(b, l).map(s => text(s, l, at, F, c)); spoken.push(...textsOf(b, 'zh'));
      // numbers: the same in both languages, and none that the sheet does not know (the 12 of 圖 12 is not one of them)
      const n = l => new Set(textsOf(b, l).flatMap(s => numbersIn(fill(s, l, c, { ref: () => ' ' }))).filter(telling)), zh = n('zh'), en = n('en'), odd = [...zh].filter(x => !en.has(x) && !en.has(x * 1e4) && !en.has(x * 1e8)).concat([...en].filter(x => !zh.has(x) && !zh.has(x / 1e4) && !zh.has(x / 1e8)));
      if (odd.length) err(at, `中文和英文的數字不一樣：${[...new Set(odd)].join('、')}`);
      const known = new Set([...uses(b).map(u => c.facts.get(u)), base.figs?.[b.fig]].filter(Boolean).flatMap(f => numbersIn(['zh', 'en'].map(l => fill(JSON.stringify(f), l, c)).join(' ')))), given = new Set(textsOf(b, 'zh').flatMap(s => namesIn(s)).flatMap(x => numbersIn(fill(`{{${x}}}`, 'zh', c))));
      const loose = [...zh].filter(x => !known.has(x) && !given.has(x)); if (loose.length) err(at, `這些數字不在它用到的底稿裡：${loose.join('、')}。補進底稿，或用 {{名稱}} 帶入`);
      if (['p', 'key', 'care', 'big', 'abstract', 'list', 'table'].includes(b.t)) { prose++; if (!uses(b).length) own++; }
      if (['ex', 'q'].includes(b.t) && !uses(b).length) err(at, '例子和題目要用 use 指到底稿，答案才對得回去');
      if (k === 'slides') {
        if (b.t === 'slide') { bare(); slide = { at, chars: 0, figs: 0, items: 0, all: 0 }; if (say(b).length > 34) tip(at, '標題太長，一行放不下'); }
        else if (!slide) err(at, '第一個段落要是 slide');
        else if (b.t !== 'say') { slide.all++; slide.chars += said.zh.join('').replace(/\$[^$]*\$/g, '□□').length; slide.items += many(b.items).length; slide.figs += b.t === 'fig' || b.t === 'table'; if (slide.chars > 130 && !slide.told) { slide.told = true; tip(slide.at, '這張投影片的字太多（超過 130 字），講稿請放到 say'); } if (slide.figs > 1) tip(slide.at, '一張投影片放一張圖或表就好'); if (slide.items > 5 && !slide.long) { slide.long = true; tip(slide.at, '條列超過 5 點'); } }
      }
    }
    if (k === 'paper' && blocks[0].t !== 'abstract') err(blocks[0].id, '論文版要從 abstract 開始'); if (k === 'textbook' && blocks[0].t !== 'h') err(blocks[0].id, '課本版要從 h 開始');
    if (prose > 4 && own / prose > 0.4) tip('blocks', `${prose} 段裡有 ${own} 段沒有指到底稿，會標成「解說」`);
    bare(); if (k !== 'slides') for (const key of c.no.keys()) if (/^(fig|table):/.test(key) && !spoken.some(s => s.includes(`{{${key}}}`))) tip(c.at.get(key), `文字裡沒有提到這張${key[0] === 'f' ? '圖' : '表'}，請用 {{${key}}} 引它`);
    const late = behind(base, ed, all.stamp[k]); if (late.never) tip('', `還沒有標成寫好。檢查通過後執行 done ${id} ${k}`); else { if (late.changed.length) tip('', `底稿改過，這一版還沒跟上：${late.changed.map(x => x.slice(2)).join('、')}`); if (late.added.length) tip('', `底稿有新的內容，這一版還沒用到：${late.added.map(x => x.slice(2)).join('、')}`); }
  }
  return done();
}
function plotCheck(g, cx, bad) {
  const names = new Set([...Object.keys(cx.values), ...Object.keys(g.data || {}), ...many(g.params).map(p => p.id)]);
  const tryIt = (e, extra = []) => { try { for (const n of compile(e).names) if (!names.has(n) && !extra.includes(n)) throw new Error(`不知道 ${n} 是什麼`); return true; } catch (x) { bad(`算式「${e}」：${x.message}`); return false; } };
  for (const p of many(g.params)) { if (![p.min, p.max, p.value].every(Number.isFinite) || !(p.min < p.max) || p.value < p.min || p.value > p.max) bad(`拉桿 ${p.id} 的 min、max、value 不對`); if (!p.zh || !p.en) bad(`拉桿 ${p.id} 要有中英文名稱`); }
  let fine = true; for (const [k, e] of many(g.let)) { fine = tryIt(e) && fine; names.add(k); }
  if (!many(g.panels).length) bad('panels 是空的');
  for (const p of many(g.panels)) {
    if (p.y?.log && (p.t === 'bars' || [p.y.from, p.y.to].some(v => v !== undefined && !(v > 0)))) { bad('對數的縱軸只給曲線用，from 和 to 要大於 0'); fine = false; } if (p.x?.log && !(p.x.from > 0)) { bad('對數的橫軸要從大於 0 的數開始'); fine = false; }
    if (p.t === 'bars') { if (!many(p.bars).length) bad('bars 是空的'); for (const b of many(p.bars)) { fine = tryIt(b.y) && fine; if (b.was !== undefined) fine = tryIt(b.was) && fine; } }
    else if (p.t === 'lines') { if (!p.x?.id || !Number.isFinite(p.x.from) || !(p.x.to > p.x.from)) { bad('曲線要有 x.id、x.from、x.to'); fine = false; } for (const l of many(p.lines)) fine = tryIt(l.y, [p.x?.id]) && fine; for (const m of many(p.marks)) fine = tryIt(m.x) && tryIt(m.y) && fine; if (!many(p.lines).length) bad('lines 是空的'); }
    else bad('panels 的 t 要是 bars 或 lines');
  }
  for (const s of many(g.show)) fine = tryIt(s.y) && fine; if (!fine) return;
  // the numbers must stay finite wherever the sliders can go
  for (const end of ['value', 'min', 'max']) try {
    const s = plotScope(g, cx, Object.fromEntries(many(g.params).map(p => [p.id, p[end]]))), ok = v => { if (!Number.isFinite(v)) throw new Error('算出來不是有限的數字'); };
    for (const p of many(g.panels)) { for (const b of many(p.bars)) ok(run(b.y, s)); for (const l of many(p.lines)) for (let i = 0; i <= 8; i++) { const t = scope(s); t[p.x.id] = p.x.from + (p.x.to - p.x.from) * i / 8; run(l.y, withLets(g, t)); } for (const m of many(p.marks)) { ok(run(m.x, s)); ok(run(m.y, s)); } } for (const x of many(g.show)) ok(run(x.y, s));
  } catch (e) { return bad(`拉桿在 ${end} 時：${e.message}`); }
}

/* ---------- for the reader ---------- */
export function list() {
  let names; try { names = fs.readdirSync(home(), { withFileTypes: true }).filter(e => e.isDirectory() && ID.test(e.name)).map(e => e.name); } catch { return []; }
  return names.map(id => {
    try { const { base, fixed, stamp, eds } = raw(id); return { id, title: base.title, lede: base.lede, facts: many(base.facts).length, fixed: !!fixed, waiting: pending(base, fixed).length, at: Math.max(...[files(id).base, ...Object.keys(eds).map(files(id).ed)].map(f => fs.statSync(f).mtimeMs)), kinds: Object.fromEntries(Object.entries(eds).map(([k, ed]) => { const b = behind(base, ed, stamp[k]); return [k, { sha: docSha(id, k), late: !!(b.changed.length + b.added.length) }]; })) }; }
    catch (e) { return { id, title: { zh: id, en: id }, broken: e.message, at: 0, kinds: {} }; }
  }).sort((a, b) => b.at - a.at);
}
/** The records of a lesson: one for each edition and one for the sheet, [{kind, sha}]. A conversation is about the lesson, whichever of them it was begun in. */
export const EDITIONS = { base: '底稿', ...KINDS };
export const records = id => Object.keys(EDITIONS).map(kind => ({ kind, sha: docSha(id, kind) }));
export async function load(id) {
  const { base, fixed, stamp, eds } = raw(id), kg = {};
  for (const [k, s] of Object.entries(base.sources || {})) if (s.kind === 'kg') { const p = kgPage(s.path); kg[k] = p ? { title: p.title, status: p.status, rid: p.rid, lost: many(base.facts).flatMap(f => many(f.src)).filter(x => x.s === k && x.q && !holds(p.body, x.q)).map(x => x.q) } : { missing: true }; }
  return { id, base, kg, eds, shas: Object.fromEntries(['base', ...Object.keys(eds)].map(k => [k, docSha(id, k)])), behind: Object.fromEntries(Object.entries(eds).map(([k, ed]) => [k, behind(base, ed, stamp[k])])), fixedAt: fixed?.at || '', pending: pending(base, fixed), undo: !!last(id), errors: (await check(id)).problems.filter(p => p.level === 'error') };
}
/** Changes whenever a file of the lesson does, so a page that shows it can tell that the agent has written something new. */
export function version(id) {
  const d = dirOf(id), all = []; for (const sub of ['.', 'figs', 'sims']) try { for (const n of fs.readdirSync(path.join(d, sub)).sort()) { const s = fs.statSync(path.join(d, sub, n)); if (s.isFile() && !n.endsWith('.tmp')) all.push([sub, n, s.size, s.mtimeMs]); } } catch { /* no such folder */ }
  if (!all.length) throw new InputError('找不到這份教材。', 'gone'); return hash(all);
}
/** The PDF a lesson names as a source, for a reader that cannot open a path by itself. */
export function sourceFile(id, key) {
  const s = raw(id).base.sources?.[key]; if (s?.kind !== 'doc' || !/^[a-z]:[\\/].*\.pdf$/i.test(s.path || '')) throw new InputError('這個來源不是 PDF。', 'gone');
  let b; try { if (fs.statSync(s.path).size > config.maxPdfBytes) throw new InputError('檔案太大。', 'too-big'); b = fs.readFileSync(s.path); } catch (e) { if (e instanceof InputError) throw e; throw new InputError('找不到這個檔案，可能搬走或改名了。', 'gone'); }
  if (b.subarray(0, 1024).indexOf('%PDF-') < 0) throw new InputError('這個檔案不是 PDF。', 'gone'); return b;
}
export function file(id, sort, name) {
  if (!FILE[sort]?.test(name || '')) throw new InputError('檔名不對。'); try { return fs.readFileSync(path.join(dirOf(id), sort === 'sim' ? 'sims' : 'figs', name)); } catch { throw new InputError('找不到這個檔案。', 'gone'); }
}

/* ---------- for a question or a change while reading ---------- */
const WHERE = { ...SOURCES, ext: '外部資料', qa: '問答，未查證' };
const plainFact = f => ({ id: f.id, t: f.t, zh: f.zh, en: f.en, ...(f.tex ? { tex: f.tex } : {}) });
/** Said to the model with the pages of a lesson. With tools it also learns where the files are. */
export function about(id, tools) {
  const { base } = raw(id), src = Object.values(base.sources || {}).map(s => { const p = s.kind === 'kg' && kgPage(s.path); return `- ${s.title}（${WHERE[s.kind]}${s.kind === 'kg' ? '，' + (p ? p.status : '找不到') : ''}）`; });
  return `這份文件是使用者自己的 agent 寫的教材，不是論文。文字是完整的，公式是 LaTeX，圖在文字裡用（圖…）說明。內容的來源：\n${src.join('\n')}\n教材也可能寫錯。發現說法有問題時直接指出來，並說明依據。${tools ? `\n教材的檔案在 ${dirOf(id)}，格式說明在 ${path.join(ROOT, 'docs', 'lesson-guide.md')}。只有使用者明確要你改教材時才改檔案，照那份說明做；否則只回答問題，畫面上另有按鈕讓他把回答寫進教材。` : ''}`;
}
const edition = (eds, kind) => { if (kind === 'base') return { blocks: [] }; const ed = eds[checkKind(kind)]; if (!ed) throw new InputError('這份教材沒有這一版。', 'gone'); return ed; };
/** What the model gets to write a change with. */
export function forDraft(id, kind, look) {
  const { base, eds } = raw(id), ed = edition(eds, kind); let v = {}; try { v = solve(base.values || {}); } catch { /* shown by the check */ }
  const say = b => ({ id: b.id, t: b.t, ...(b.zh !== undefined && { zh: b.zh, en: b.en }), ...(b.items && { items: b.items }), ...(b.fig && { fig: b.fig }), ...(uses(b).length && { use: uses(b) }) });
  return { title: base.title.zh, edition: kind === 'base' ? '底稿' : KINDS[kind], sheet: kind === 'base', limit: kind === 'slides' ? 60 : 0, facts: many(base.facts).map(plainFact), values: Object.fromEntries(Object.entries(base.values || {}).map(([k, x]) => [k, `${v[k]}${x.unit ? ' ' + x.unit : ''}`])), blocks: ed.blocks.map(say), look: many(look).filter(x => (kind === 'base' ? base.facts : ed.blocks).some(b => b.id === x)).slice(0, 5) };
}
/** What stands there now, and whether the change would hold together. */
export function preview(id, kind, change) {
  const { base, eds } = raw(id), was = { facts: many(change.facts).map(x => { const f = x.op === 'change' && base.facts.find(f => f.id === x.id); return f ? plainFact(f) : null; }), blocks: many(change.blocks).map(x => { const b = edition(eds, kind).blocks.find(b => b.id === x.at); return b ? { id: b.id, t: b.t, zh: b.zh || '', en: b.en || '' } : null; }) };
  let problem = ''; try { apply(id, kind, change, {}, { dry: true }); } catch (e) { problem = e.message; } return { was, problem };
}

/* ---------- changes ---------- */
/** The agent says that an edition is written from the sheet as it is now. */
export async function done(id, kind) {
  const { problems } = await check(id, { kind: checkKind(kind), pdf: true }), errors = problems.filter(p => p.level === 'error'); if (errors.length) return { errors };
  const { base, stamp, eds } = raw(id); if (!eds[kind]) throw new InputError(`還沒有${KINDS[kind]}版。`); write(files(id).stamp, { ...stamp, [kind]: { at: new Date().toISOString(), pieces: pieces(base) } }); return { errors: [] };
}
/** The user agrees to the sheet as it is now. */
export function fix(id) { const { base } = raw(id); keep(id); write(files(id).fixed, { at: new Date().toISOString(), base }); mark(id); }
/** The user says that an edition needs no change for what is new in the sheet. */
export function seen(id, kind) { const { base, stamp, eds } = raw(id); if (!eds[checkKind(kind)]) throw new InputError(`還沒有${KINDS[kind]}版。`); keep(id); write(files(id).stamp, { ...stamp, [kind]: { at: new Date().toISOString(), pieces: pieces(base) } }); mark(id); }
/** The user does not want the changes made since: the sheet goes back to what was agreed. */
export function revert(id) { const { fixed } = raw(id); if (!fixed) throw new InputError('這份底稿還沒有固定過。'); keep(id); write(files(id).base, fixed.base); mark(id); }

const PARTS = ['base.json', 'fixed.json', 'stamp.json', ...Object.keys(KINDS).map(k => k + '.json')], state = d => Object.fromEntries(PARTS.map(n => [n, read(path.join(d, n))]));
const history = id => path.join(dirOf(id), 'history');
function last(id) { let l; try { l = fs.readdirSync(history(id)).filter(n => /^\d{13}\.json$/.test(n)).sort(); } catch { return null; } const f = l.at(-1) && path.join(history(id), l.at(-1)), h = f && read(f); return h && h.after === hash(state(dirOf(id))) ? { f, h } : null; }
let kept = null;
function keep(id) { kept = state(dirOf(id)); }
function mark(id) {
  const d = dirOf(id), f = path.join(history(id), Date.now() + '.json'); write(f, { before: kept, after: hash(state(d)) }); kept = null;
  const l = fs.readdirSync(history(id)).filter(n => /^\d{13}\.json$/.test(n)).sort(); for (const n of l.slice(0, -30)) fs.unlinkSync(path.join(history(id), n));
}
/** Takes back the last change made in the reader, as long as nothing else has touched the lesson since. */
export function undo(id) {
  const l = last(id); if (!l) throw new InputError('教材後來又改過，沒辦法復原這一步。', 'gone'); const d = dirOf(id);
  for (const n of PARTS) { if (l.h.before[n]) write(path.join(d, n), l.h.before[n]); else fs.rmSync(path.join(d, n), { force: true }); } fs.unlinkSync(l.f);
}

/**
 * An accepted change from the reader: facts go into the sheet, blocks into the edition that is open. The other editions then show that they are behind.
 * @param {{facts:{op:'add'|'change', id:string, t:string, zh:string, en:string, tex:string}[], blocks:{op:'after'|'replace', at:string, t:string, zh:string, en:string, use:string[]}[]}} change
 * @param {{question:string, from:string[]}} why  the question it came from, and the facts the reader was looking at
 */
export function apply(id, kind, change, why, { dry = false } = {}) {
  const { base, fixed, stamp, eds } = structuredClone(raw(id)), ed = edition(eds, kind);
  const str = (v, n) => String(v ?? '').trim().slice(0, n), name = new Map(), changed = [], facts = many(change?.facts), blocks = many(change?.blocks); if ((!facts.length && !blocks.length) || facts.length > 3 || blocks.length > 3) throw new InputError('改寫稿的格式不對。');
  const from = many(why?.from).flatMap(u => many(base.facts.find(f => f.id === u)?.src)).filter(s => s.s !== 'qa'), asked = { s: 'qa', q: str(why?.question, 500), at: new Date().toISOString().slice(0, 10) };
  base.sources.qa ??= { kind: 'qa', title: '閱讀時的提問' };
  for (const x of facts) {
    const said = { zh: str(x.zh, 4000), en: str(x.en, 4000), ...(x.t === 'eq' ? { tex: str(x.tex, 4000) } : {}) }; if (!said.zh || !said.en || (x.t === 'eq' && !said.tex)) throw new InputError('中文、英文和公式都要有內容。');
    const old = x.op === 'change' && base.facts.find(f => f.id === x.id);
    if (old) { if ((old.t === 'eq') !== (x.t === 'eq')) throw new InputError('公式和說法不能互換。'); Object.assign(old, said, { src: [...many(old.src).filter(s => s.s !== 'qa' || s.q !== asked.q), asked] }); name.set(x.id, old.id); changed.push('f:' + old.id); }
    else { let n = 1; while (base.facts.some(f => f.id === 'n' + n)) n++; base.facts.push({ id: 'n' + n, t: x.t === 'eq' ? 'eq' : 'claim', ...said, src: [...from.filter((s, i) => from.findIndex(o => o.s === s.s && o.q === s.q) === i).slice(0, 4), asked] }); name.set(x.id, 'n' + n); changed.push('f:n' + n); }
  }
  for (const x of blocks) {
    const i = ed.blocks.findIndex(b => b.id === x.at); if (i < 0) throw new InputError('找不到要改的段落，教材可能已經改過，請重新整理。', 'gone'); const old = ed.blocks[i];
    const use = [...new Set(many(x.use).map(u => name.get(u) || u).filter(u => base.facts.some(f => f.id === u)))], t = x.t === 'eq' ? 'eq' : 'p';
    if (x.op === 'replace') { if (old.t === 'eq' || old.t === 'fig') throw new InputError('公式和圖要在底稿裡改。'); if (old.t === 'list' || old.t === 'table') throw new InputError('清單和表格不能整段換掉，請在它後面加一段。'); if (!str(x.zh, 1) || !str(x.en, 1)) throw new InputError('中文和英文都要有內容。'); Object.assign(old, { zh: str(x.zh, 6000), en: str(x.en, 6000) }, use.length ? { use: old.t === 'h' || old.t === 'slide' ? undefined : [...new Set([...uses(old), ...use])] } : {}); }
    else { if (kind === 'slides' && t !== 'eq' && str(x.zh, 200).length > 130) throw new InputError('投影片放不下這麼多字，請縮短。'); let n = 1; while (ed.blocks.some(b => b.id === `${old.id}-${n}`)) n++; ed.blocks.splice(i + 1 + blocks.slice(0, blocks.indexOf(x)).filter(y => y.op !== 'replace' && y.at === x.at).length, 0, t === 'eq' ? { id: `${old.id}-${n}`, t, use: use.slice(0, 1) } : { id: `${old.id}-${n}`, t, zh: str(x.zh, 6000), en: str(x.en, 6000), use }); }
  }
  // the text must hold together before it is kept
  const cx = context(base, ed), bad = []; for (const b of ed.blocks) { if (b.t === 'eq' && cx.facts.get(uses(b)[0])?.t !== 'eq') bad.push('公式沒有接到底稿'); for (const l of ['zh', 'en']) for (const s of textsOf(b, l)) for (const m of fill(s, l, cx, { miss: k => { bad.push(`{{${k}}}`); return '0'; } }).matchAll(/\$([^$]+)\$/g)) if (texOk(m[1])) bad.push(m[1]); }
  for (const f of base.facts) if (f.t === 'eq' && texOk(f.tex, true)) bad.push(f.tex); if (bad.length) throw new InputError('這些地方排不出來，請改好再存：' + [...new Set(bad)].join('　'));
  const at = blocks.length ? blocks[0].op === 'replace' ? blocks[0].at : ed.blocks[ed.blocks.findIndex(b => b.id === blocks[0].at) + 1].id : null; if (dry) return { base, ed, at };
  // accepting a change is agreeing to it; other waiting changes of the agent stay waiting
  const agreed = fixed && { ...fixed, at: new Date().toISOString(), base: { ...fixed.base, sources: { ...fixed.base.sources, qa: base.sources.qa }, facts: [...fixed.base.facts] } };
  if (agreed) for (const k of changed) { const f = base.facts.find(x => 'f:' + x.id === k), i = agreed.base.facts.findIndex(x => x.id === f.id); if (i < 0) agreed.base.facts.push(f); else agreed.base.facts[i] = f; }
  const now = pieces(base); if (stamp[kind]) for (const k of changed) stamp[kind].pieces[k] = now[k];
  const f = files(id); keep(id); write(f.base, base); if (kind !== 'base') write(f.ed(kind), ed); write(f.stamp, stamp); if (agreed) write(f.fixed, agreed); mark(id); return { base, ed, at };
}
