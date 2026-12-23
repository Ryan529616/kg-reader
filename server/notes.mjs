// The user's own notes: a folder of Markdown files, for example an Obsidian vault. Keyword search over it, and answers kept as new notes.
// Nothing that is already there is ever changed. The words of the notes are held in memory; a file that is new or was edited is read again
// before the next search, so there is no index on the disk that could be out of date.
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { config } from './config.mjs';
import { settings } from './settings.mjs';
import { InputError } from './store.mjs';

const MOST = 20000, LONGEST = 400_000, FRESH = 15_000, PATIENCE = 1500;
/** The folder: the one from the settings, or the one from config.mjs with what is special about it. */
export const place = () => { const own = settings().notes, set = config.notes; return own && own !== set.folder ? { folder: own, only: [], skip: [], less: '' } : set; };
const within = (dir, f) => { const r = path.relative(dir, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };

/* ---------- reading ---------- */
function parts(src) {
  const m = src.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/), head = m?.[1] || '', body = m ? src.slice(m[0].length) : src, bare = v => v.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  const line = head.match(/^aliases:[ \t]*\[(.*)\]/m)?.[1], list = head.match(/^aliases:[ \t]*\r?\n((?:[ \t]*-.*\r?\n?)*)/m)?.[1];
  return { body, status: head.match(/^status:\s*"?([\w-]+)"?/m)?.[1] || 'unknown', aliases: (line !== undefined ? line.split(',') : (list || '').split('\n').map(l => l.replace(/^\s*-\s*/, ''))).map(bare).filter(Boolean) };
}
const titleOf = (body, file) => body.match(/^#\s+(.+)$/m)?.[1].trim() || path.basename(file, '.md');
/** One note: {path, title, status, rid, body}, or null when it is not there or outside the folder. */
export function note(rel) {
  const { folder, only } = place(), p = String(rel || '').replace(/\\/g, '/'), full = folder && path.resolve(folder, p); if (!full || !p.endsWith('.md') || !(only.length ? only.map(d => path.join(folder, d)) : [folder]).some(d => within(d, full))) return null;
  let s; try { s = fs.readFileSync(full, 'utf8'); } catch { return null; } const { body, status } = parts(s);
  return { path: p, title: titleOf(body, p), status, rid: ridOf(p), body: body.trim() };
}
/** The name the review queue knows a note by. */
const ridOf = rel => 'ic:' + crypto.createHash('sha256').update(rel).digest('hex').slice(0, 32);

/* ---------- words ---------- */
const STOP = new Set(('the and for with that this are from into its not can use used using one two all each figure fig table page eq equation '
  + 'where when which has have been was were will also shown show more than between value values left right top bottom label axis text type name what why how does '
  + '解釋 這個 這張 這是 個公 公式 符號 號各 各是 是什 什麼 為什 麼這 這樣 樣設 設計 哪裡 如何 怎麼 請問 說明 圖中 本頁 我們 可以 以及 因為 所以 如果 就是 不是 沒有 一個 其中').split(' '));
// Two-character pieces that contain one of these are grammar, not a topic (的作, 用是, 一顆 …).
const GRAMMAR = /[的了是在和與及或會把被很也就都這那個一要有不為以之其到從而並後前時再只能可將則於由各每顆張條對比更最所若如嗎呢什麼怎樣哪]/;
/** Words of three letters or more, and pairs of characters for Chinese, Japanese and Korean, which are written without spaces or with endings. */
export function tokenize(s) {
  s = String(s || '').toLowerCase(); const toks = [];
  for (const w of s.match(/[\p{L}--[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]](?:[[\p{L}\p{N}+\-]--[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]]*[[\p{L}\p{N}]--[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]])?/gv) || []) {
    if (w.length >= 3) toks.push(w);
    if (w.includes('-')) for (const p of w.split('-')) if (p.length >= 3) toks.push(p);
  }
  for (const run of s.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー\p{sc=Hangul}]{2,}/gu) || []) for (let i = 0; i < run.length - 1; i++) { const b = run.slice(i, i + 2); if (!GRAMMAR.test(b)) toks.push(b); }
  return toks.filter(t => !STOP.has(t));
}

/* ---------- the index ---------- */
let ix = null, looking = null, looked = 0;
const empty = folder => ({ folder, docs: [], files: new Map(), post: new Map(), n: 0, gone: 0, missing: false });
/** `post`: word → [number of the note · 1024 + how often]. A note that was edited gets a new number; the old one counts as gone. */
function put(at, rel, text, stamp) {
  const { body, status, aliases } = parts(text), title = titleOf(body, rel), i = at.docs.length, tf = new Map(); for (const t of tokenize(body)) tf.set(t, (tf.get(t) || 0) + 1);
  // title, file name and aliases, each as its own list of words; a code in front of a title (3.2｜Bias) is dropped
  const names = [...new Set([title.replace(/^[^｜]*｜/, ''), path.basename(rel, '.md'), ...aliases])].map(x => [...new Set(tokenize(x))]).filter(x => x.length);
  at.docs.push({ path: rel, title, status, len: body.length, names }); at.files.set(rel, { i, stamp }); at.n++;
  for (const [t, f] of tf) { const l = at.post.get(t), v = i * 1024 + Math.min(f, 1023); if (l) l.push(v); else at.post.set(t, [v]); }
}
function drop(at, rel) { const f = at.files.get(rel); if (!f) return; at.docs[f.i] = null; at.files.delete(rel); at.n--; at.gone++; }

/** Finds what is new, edited or gone since the last time. A few files at a time, so that the server goes on answering meanwhile. */
async function look() {
  const { folder, only, skip } = place(); let at = ix?.folder === folder && ix.gone < 500 + ix.n / 2 ? ix : empty(folder); const found = new Map(), dirs = folder ? (only.length ? only.map(d => path.join(folder, d)) : [folder]) : [];
  if (folder) try { at.missing = !(await fs.promises.stat(folder)).isDirectory(); } catch { at.missing = true; }
  while (dirs.length && !at.missing) {
    const some = dirs.splice(0, 16), lists = await Promise.all(some.map(d => fs.promises.readdir(d, { withFileTypes: true }).catch(() => [])));
    lists.forEach((l, k) => { for (const e of l) { if (e.name.startsWith('.') || e.name === 'node_modules' || skip.includes(e.name)) continue; const p = path.join(some[k], e.name); if (e.isDirectory()) dirs.push(p); else if (e.isFile() && e.name.endsWith('.md') && found.size < MOST) found.set(path.relative(folder, p).replace(/\\/g, '/'), p); } });
  }
  // a folder that is away for a moment, for example on a cloud drive that is not running, keeps the notes it had
  if (!at.missing) {
    for (const rel of [...at.files.keys()]) if (!found.has(rel)) drop(at, rel); const all = [...found];
    for (let i = 0; i < all.length; i += 32) {
      const some = await Promise.all(all.slice(i, i + 32).map(async ([rel, p]) => { try { const s = await fs.promises.stat(p), stamp = `${s.mtimeMs} ${s.size}`; return at.files.get(rel)?.stamp === stamp ? null : { rel, stamp, text: (await fs.promises.readFile(p, 'utf8')).slice(0, LONGEST) }; } catch { return null; } }));
      for (const x of some) if (x) { drop(at, x.rel); put(at, x.rel, x.text, x.stamp); }
    }
  }
  if (place().folder === folder) { ix = at; looked = Date.now(); }
}
/** Up to date, or as it was a moment ago when looking takes long; the first time it is waited for. */
export async function refresh(now = false) {
  if (looking) { if (!ix || ix.folder !== place().folder) await looking; return; }
  if (!now && ix?.folder === place().folder && Date.now() - looked < FRESH) return;
  const first = ix?.folder !== place().folder; looking = look().catch(e => { console.error('notes:', e.message); ix ??= empty(place().folder); looked = Date.now(); }).finally(() => { looking = null; });
  let late; await (first ? looking : Promise.race([looking, new Promise(ok => { late = setTimeout(ok, PATIENCE); })])); clearTimeout(late);
}
/** {name, folder, count, missing}, or null when no folder is chosen. `count` is null until it has been read once. */
export function notesNow() { const { folder } = place(), on = ix?.folder === folder; return folder ? { name: folder === config.notes.folder ? config.notes.name : '', folder, count: on ? ix.n : null, missing: on && ix.missing } : null; }

/* ---------- searching ---------- */
function excerpt(body, terms, n = 1300) {
  const clean = body.replace(/\r/g, '').replace(/^\s*#\s+.+\n/, ''), low = clean.toLowerCase(); let best = -1, pos = 0;
  for (let i = 0; i < clean.length; i += 250) { const w = low.slice(i, i + n); let s = 0; for (const t of terms) if (w.includes(t)) s++; if (s > best) { best = s; pos = i; } }
  if (pos) { const nl = clean.lastIndexOf('\n', pos); if (nl > pos - 300) pos = nl + 1; }
  return clean.slice(pos, pos + n).trim();
}
/**
 * The notes closest to a question. Those marked needs-source are returned without an excerpt: they are empty shells.
 * `loose`: for an agent that picks notes itself; also those that only share a word or two with the question.
 */
export async function searchNotes(query, k = 3, { loose = false } = {}) {
  if (!place().folder) return []; await refresh(); if (!ix?.n) return [];
  const { docs, post, n } = ix, { less } = place(), count = new Map(); for (const t of tokenize(query)) count.set(t, (count.get(t) || 0) + 1);
  const df = new Map([...count.keys()].map(t => [t, (post.get(t) || []).reduce((a, v) => a + (docs[Math.floor(v / 1024)] ? 1 : 0), 0)]));
  // only words the notes know, weighted by rarity; the most telling 24 are enough
  const idf = t => Math.log(1 + n / (1 + (df.get(t) ?? post.get(t)?.length ?? 0))), q = [...count.keys()].filter(t => df.get(t)).sort((a, b) => idf(b) * Math.log(1 + count.get(b)) - idf(a) * Math.log(1 + count.get(a))).slice(0, 24); if (!q.length) return [];
  const sum = new Map(); for (const t of q) for (const v of post.get(t)) { const i = Math.floor(v / 1024), f = v % 1024; if (!docs[i]) continue; const x = sum.get(i) || { s: 0, hits: 0, rare: false }; x.s += idf(t) * (1 + Math.log(f)); x.hits++; if (f >= 3 && df.get(t) <= 8 && /^[a-z]{4,}$/.test(t)) x.rare = true; sum.set(i, x); }
  const scored = [];
  docs.forEach((d, i) => {
    if (!d) return; let { s, hits, rare } = sum.get(i) || { s: 0, hits: 0, rare: false };
    // how much of one of its names the question contains: "Differential Pair" 1.0, "Gate-Induced Drain Leakage" with only "drain" 0.25
    let cover = 0; for (const name of d.names) { if (!name.some(t => count.has(t))) continue; const all = name.reduce((a, t) => a + idf(t), 0), got = name.reduce((a, t) => a + (count.has(t) ? idf(t) : 0), 0); if (got / all > cover) cover = got / all; }
    // a note must match by most of a name, or share at least half of the words asked for, or be one of the few that keep using a rare technical word; a few shared words are a coincidence
    const named = cover >= 0.6; if (loose ? !hits : !named && !rare && (hits < 5 || hits < q.length / 2)) return;
    s = (s + (named ? 30 * cover : rare ? 15 : 0)) / Math.sqrt(1 + d.len / 4000); if (less && d.path.startsWith(less)) s *= 0.6; scored.push([s, d]);
  });
  scored.sort((a, b) => b[0] - a[0]); const top = scored[0]?.[0] || 0;
  return scored.filter(([s]) => s >= (loose ? 0 : Math.max(18, top * 0.45))).slice(0, k).map(([score, d]) => ({ path: d.path, title: d.title, status: d.status, rid: ridOf(d.path), score: +score.toFixed(1), excerpt: d.status === 'needs-source' ? '' : excerpt(note(d.path)?.body || '', q) }));
}

/* ---------- an answer as a new note ---------- */
const HERE = 'KG Reader';
/** A folder to offer when there is none yet. It is made only when the user takes it. */
export const usual = () => path.join(process.env.KGR_DOCUMENTS || path.join(os.homedir(), 'Documents'), HERE);
/** The full path of a folder that can be taken for the notes, '' for none. Only the one that is offered may be new. */
export function usable(folder) {
  const s = String(folder ?? '').replace(/[\r\n"]/g, '').trim(); if (!s) return ''; if (!path.isAbsolute(s) || s.length > 250) throw new InputError('請寫完整的路徑，例如 D:\\Notes。', 'notes');
  const full = path.resolve(s), is = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
  if (full === path.parse(full).root || full.toLowerCase() === os.homedir().toLowerCase()) throw new InputError('這裡面的東西太多了，請選放筆記的那個資料夾。', 'notes');
  if (!is(full)) { if (full.toLowerCase() !== path.resolve(usual()).toLowerCase() || !is(path.dirname(full))) throw new InputError('找不到這個資料夾。', 'notes'); fs.mkdirSync(full); } return full;
}
const yaml = v => (typeof v === 'number' ? v : JSON.stringify(String(v)));
/** Writes it into a folder of its own among the notes and says where. An older note of the same name stays. */
export function keep({ title, text, head = {}, image, ext }) {
  const { folder, only } = place(); if (!folder) throw new InputError('還沒有選筆記資料夾。', 'notes'); if (only.length) throw new InputError('這個筆記資料夾只讀不寫。', 'notes'); let there = false; try { there = fs.statSync(folder).isDirectory(); } catch { } if (!there) throw new InputError(`找不到筆記資料夾：${folder}`, 'notes');
  const dir = path.basename(folder) === HERE ? folder : path.join(folder, HERE), plain = String(title).replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'note'; let name = plain;
  fs.mkdirSync(dir, { recursive: true }); for (let i = 2; fs.existsSync(path.join(dir, name + '.md')); i++) name = `${plain} ${i}`;
  let pic = ''; if (image) { const f = `${crypto.createHash('sha256').update(image).digest('hex').slice(0, 16)}.${ext}`; fs.mkdirSync(path.join(dir, 'images'), { recursive: true }); fs.writeFileSync(path.join(dir, 'images', f), image); pic = `![](images/${f})\n\n`; }
  const file = path.join(dir, name + '.md'); fs.writeFileSync(file, `---\n${Object.entries(head).filter(([, v]) => v !== undefined && v !== '').map(([a, b]) => `${a}: ${yaml(b)}`).join('\n')}\n---\n\n# ${plain}\n\n${pic}${text.trim()}\n`, { flag: 'wx' }); looked = 0;
  return path.relative(folder, file).replace(/\\/g, '/');
}
