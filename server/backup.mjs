// A copy of the questions, highlights, workspaces and lessons in a folder of the user's choice, such as one that Google Drive keeps in the
// cloud. One way only: nothing in that folder is ever read back by itself, and nothing here is changed or removed because of it. Every
// computer writes to a folder of its own, so two of them never overwrite each other. PDF files and private questions are not copied.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { config, ROOT } from './config.mjs';
import { InputError, checkSha, newId, readJson, writeJson } from './store.mjs';
import * as shelves from './shelves.mjs';
import { language, say } from './locale.mjs';

const io = fs.promises, NAMES = { zh: 'KG Reader 備份', en: 'KG Reader backup' }, MARK = 'kg-reader-backup.json', HELP = { zh: '怎麼找回.txt', en: 'How to restore.txt' };
const FILES = ['shelves.json', 'settings.json'], DIRS = ['docs', 'crops', 'lessons'];
const FILE = () => path.join(config.dataDir, 'backup.json'), SOON = +process.env.KGR_BACKUP_MS || 10000;
const there = p => io.access(p).then(() => true, () => false);

let now = null, timer = 0, late = 0, running = null, trouble = null;
const state = () => (now ??= (() => { try { return readJson(FILE()) || {}; } catch { return {}; } })());
const keep = patch => { now = { v: 1, ...state(), ...patch }; writeJson(FILE(), now); };

/* ---------- drives: a stick or a cloud drive can come back under another letter ---------- */
/** The roots to look in, one after the other. A test gives folders that stand in for drives. */
async function roots() {
  if (process.env.KGR_DRIVES) return process.env.KGR_DRIVES.split(';').filter(Boolean);
  const l = []; for (const c of 'CDEFGHIJKLMNOPQRSTUVWXYZ') if (await there(c + ':\\')) l.push(c + ':\\'); return l;
}
/** A path without its drive. */
const rest = p => { const r = (process.env.KGR_DRIVES || '').split(';').find(r => r && p.toLowerCase().startsWith(r.toLowerCase())); return p.slice(r ? r.length : 3); };
/** The place of a file when its drive has another letter by now, or null. Never a guess between two. */
export async function place(p) {
  if (typeof p !== 'string' || !/^[a-z]:[\\/]/i.test(p) || p.length > 1000) return null; if (await there(p)) return p;
  const l = []; for (const r of await roots()) { const q = path.join(r, rest(p)); if (q.toLowerCase() !== path.normalize(p).toLowerCase() && await there(q)) l.push(q); }
  return l.length === 1 ? l[0] : null;
}
/** Folders of Google Drive on this computer: its own drive, or a folder in the user's home when it mirrors. */
async function clouds() {
  const l = []; for (const r of [...await roots(), ...(process.env.KGR_DRIVES ? [] : [os.homedir()])]) for (const n of ['我的雲端硬碟', 'My Drive']) if (await there(path.join(r, n))) { const all = [language(), 'zh', 'en'].map(k => path.join(r, n, NAMES[k] || NAMES.en)); let had; for (const f of all) if (!had && await there(f)) had = f; l.push(had || all[0]); } // one that is there already goes before the name in this language
  return l;
}

/* ---------- copying ---------- */
const mine = () => state().dir || 'computer';
/** The folder of this computer, or null while the drive is away. The folder above the chosen one must exist: never build one on a wrong drive. */
async function target() {
  const s = state(); if (!s.folder) return null;
  if (await there(path.dirname(s.folder))) return path.join(s.folder, mine());
  for (const r of await roots()) { const f = path.join(r, rest(s.folder)), m = await io.readFile(path.join(f, mine(), MARK), 'utf8').then(JSON.parse, () => null); if (m && m.id === s.id) { keep({ folder: f }); return path.join(f, mine()); } }
  return null;
}
async function sources() {
  const out = [], add = async rel => { const f = path.join(config.dataDir, rel), i = await io.stat(f).catch(() => null); if (i?.isFile()) out.push({ rel, f, sig: `${Math.round(i.mtimeMs)} ${i.size}` }); };
  for (const f of FILES) await add(f);
  for (const d of DIRS) for (const e of await io.readdir(path.join(config.dataDir, d), { recursive: true }).catch(() => [])) if (!e.endsWith('.tmp')) await add(path.join(d, e));
  return out;
}
/** A record without what was asked in private. null: nothing else is in it. */
function open(rec) {
  const pub = l => (l || []).filter(t => t.mode !== 'private').map(t => (t.alts ? { ...t, alts: t.alts.filter(a => a.mode !== 'private') } : t));
  const fine = m => (m && !m.private ? m : null), { old, ...top } = rec.map || {}, map = rec.map && fine(top) ? { ...top, ...(fine(old) && { old }) } : fine(old);
  const { map: any, ...rest } = rec, r = { ...rest, ...(map && { map }), boxes: (rec.boxes || []).map(b => ({ ...b, turns: pub(b.turns) })).filter(b => b.turns.length), ...(rec.chats && { chats: rec.chats.map(({ session, ...c }) => ({ ...c, turns: pub(c.turns) })).filter(c => c.turns.length) }) };
  return r.boxes.length || r.chats?.length || r.marks?.length || r.map || r.saved ? r : null;
}
async function copyAll() {
  const to = await target(), s = state(); if (!to) { trouble = 'away'; return; } // only then the state: looking may have found the folder under another letter
  const m = await io.readFile(path.join(to, MARK), 'utf8').then(JSON.parse, () => null), done = m?.id === s.id ? { ...s.done } : {};
  await io.mkdir(to, { recursive: true });
  const write = async (rel, body) => { const f = path.join(to, rel); await io.mkdir(path.dirname(f), { recursive: true }); await io.writeFile(f, body); };
  const list = await sources(), kept = new Set(), bad = []; let n = 0;
  // the pictures of boxes: only of those that are in the records that were copied
  const recs = new Map(); for (const x of list) if (/^docs[\\/][a-f0-9]{64}\.json$/.test(x.rel)) { try { const r = open(JSON.parse(await io.readFile(x.f, 'utf8'))); recs.set(x.rel, r); for (const b of r?.boxes || []) kept.add(path.normalize(b.crop)); } catch { bad.push(x.rel); recs.set(x.rel, null); } }
  for (const x of list) {
    if (state().folder !== s.folder) return; // stopped, or pointed elsewhere, meanwhile
    const top = x.rel.split(path.sep)[0]; if (done[x.rel] === x.sig || (top === 'crops' && !kept.has(x.rel)) || (top === 'docs' && !recs.get(x.rel))) continue;
    if (top === 'docs') await write(x.rel, JSON.stringify(recs.get(x.rel), null, 1));
    else { const b = await io.readFile(x.f).catch(() => null); if (!b) continue; if (FILES.includes(x.rel)) try { JSON.parse(b); } catch { bad.push(x.rel); continue; } await write(x.rel, b); }
    done[x.rel] = x.sig; n++;
  }
  if (!n && m?.id === s.id) { trouble = bad.length ? 'bad' : null; return keep({ seen: new Date().toISOString(), bad }); }
  const at = new Date().toISOString(); await write(MARK, JSON.stringify({ v: 1, id: s.id, computer: os.hostname(), at, files: Object.keys(done).length }, null, 1));
  if (m?.id !== s.id) await write(HELP[language()] || HELP.en, say(`這是 KG Reader 在「${os.hostname()}」的備份：問答、畫線、截圖${await there(path.join(config.dataDir, 'lessons')) ? '、工作區和教材' : '和工作區'}。\r\nPDF 本身和匿名的問答不在這裡。\r\n\r\n要找回：打開 KG Reader 的設定，選「備份」，按「找回」。\r\n只會補上電腦裡沒有的，已經有的不會動。\r\n`));
  if (state().folder === s.folder) keep({ done, at, seen: at, files: Object.keys(done).length, bad }); trouble = bad.length ? 'bad' : null;
}
/** Copies what is new. Calls that come while it runs wait for one more round. */
export function run() {
  clearTimeout(timer); late = 0; if (!state().folder) return Promise.resolve();
  const go = () => copyAll().catch(e => { trouble = 'failed'; console.error(new Date().toISOString(), 'backup', e.message); });
  return (running = (running || Promise.resolve()).then(go));
}
/** Something may have been saved. Copied a little later, together with what follows it, but not put off for ever. */
export function touch() {
  if (!state().folder) return; const t = Date.now(); late ||= t; clearTimeout(timer);
  timer = setTimeout(run, Math.max(0, Math.min(SOON, late + SOON * 6 - t))); timer.unref();
}
export function begin() { if (state().folder) setTimeout(run, SOON / 2).unref(); setInterval(() => { if (state().folder) run(); }, 15 * 60000).unref(); }

/* ---------- what the settings page asks for ---------- */
export async function info() { if (state().folder && trouble === 'away') await run(); const { folder = '', at = '', files = 0, bad = [] } = state(); return { folder, at, files, bad: bad.length, trouble: folder ? trouble : null, clouds: folder ? [] : await clouds(), others: folder && trouble !== 'away' ? (await copies()).map(({ dir, ...c }) => c) : [] }; }
/** Days since the copy was last up to date, for a word when the reader opens. 0 without a folder. */
export async function overdue() { const days = () => (state().folder ? Math.floor((Date.now() - Date.parse(state().seen)) / 864e5) || 0 : 0); if (days() >= 3) await run(); return days(); }
export async function choose({ folder }) {
  if (!folder) { clearTimeout(timer); keep({ folder: '', done: {}, at: '', files: 0, bad: [] }); trouble = null; return info(); } // what was copied stays there
  const f = path.normalize(String(folder).trim().replace(/^"|"$/g, '')).replace(/[\\/]+$/, ''), inside = (a, b) => { const r = path.relative(a, b); return !r || (!r.startsWith('..') && !path.isAbsolute(r)); };
  if (!/^[a-z]:\\./i.test(f) || f.length > 200) throw new InputError('請填完整的資料夾位置，例如 E:\\備份\\KG Reader。');
  if (inside(ROOT, f) || inside(config.dataDir, f) || inside(f, config.dataDir)) throw new InputError('不能備份到 KG Reader 自己的資料夾裡。');
  if (!await there(path.dirname(f))) throw new InputError(`找不到 ${path.dirname(f)}。`);
  try { await io.mkdir(f, { recursive: true }); const t = path.join(f, `.${newId()}.tmp`); await io.writeFile(t, ''); await io.rm(t); } catch { throw new InputError('這個資料夾寫不進去。'); }
  // never on top of a copy that is not this one's: after a new installation it is what there is to put back
  const id = state().id || newId(), host = os.hostname().replace(/[\\/:*?"<>|\s]+/g, '_') || 'computer'; let dir = host;
  for (let i = 2; ; i++) { const m = await io.readFile(path.join(f, dir, MARK), 'utf8').then(JSON.parse, () => null); if (m ? m.id === id : !await there(path.join(f, dir))) break; dir = `${host}-${i}`; }
  keep({ folder: f, id, dir, done: {}, at: '', seen: new Date().toISOString(), files: 0, bad: [] }); await run(); return info();
}
/** The copies in the chosen folder, of this computer and of others. */
async function copies() {
  const { folder } = state(), l = []; if (!folder) return l;
  for (const d of await io.readdir(folder).catch(() => [])) { const m = await io.readFile(path.join(folder, d, MARK), 'utf8').then(JSON.parse, () => null); if (m?.v === 1) l.push({ dir: path.join(folder, d), name: d, computer: String(m.computer).slice(0, 60), at: m.at, files: m.files, here: d === mine() }); }
  return l;
}
/** Puts back what is not here. What is here stays as it is, also when the copy is newer. */
export async function restore({ name }) {
  const c = (await copies()).find(x => x.name === name); if (!c) throw new InputError('找不到這份備份。', 'gone');
  const n = { docs: 0, lessons: 0, shelves: 0, kept: 0 }, here = (...p) => path.join(config.dataDir, ...p);
  for (const f of await io.readdir(path.join(c.dir, 'docs')).catch(() => [])) {
    const sha = f.replace(/\.json$/, ''); if (!/^[a-f0-9]{64}\.json$/.test(f)) continue; if (await there(here('docs', f))) { n.kept++; continue; }
    let r; try { r = JSON.parse(await io.readFile(path.join(c.dir, 'docs', f), 'utf8')); } catch { continue; } if (r?.sha256 !== checkSha(sha) || !Array.isArray(r.boxes)) continue;
    for (const b of r.boxes) { if (!new RegExp(`^crops/${sha}/[a-z0-9]{6,40}\\.(png|jpe?g|webp)$`).test(b.crop || '')) continue; const g = here(b.crop); if (!await there(g)) { await io.mkdir(path.dirname(g), { recursive: true }); await io.copyFile(path.join(c.dir, b.crop), g).catch(() => { }); } }
    if (!await there(here('docs', f))) { writeJson(here('docs', f), r); n.docs++; }
  }
  for (const d of await io.readdir(path.join(c.dir, 'lessons'), { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory() || !/^[a-z0-9-]{2,61}$/.test(d.name)) continue; if (await there(here('lessons', d.name))) { n.kept++; continue; }
    await io.cp(path.join(c.dir, 'lessons', d.name), here('lessons', d.name), { recursive: true, errorOnExist: true, force: false }); n.lessons++;
  }
  let l = []; try { l = JSON.parse(await io.readFile(path.join(c.dir, 'shelves.json'), 'utf8')).list || []; } catch { }
  const old = new Set(shelves.list().map(s => s.id)), add = l.filter(s => !old.has(s.id)); n.kept += l.length - add.length; if (add.length) { shelves.change({ op: 'back', shelves: add }); n.shelves = add.length; }
  return { found: n };
}
