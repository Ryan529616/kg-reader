// Workspaces: named groups of files, one inside another where that helps, like the collections of Zotero. Only names and places are kept
// here (data/shelves.json). The files stay where they are, and one file can be in several workspaces.
import fs from 'fs';
import path from 'path';
import { config } from './config.mjs';
import { InputError, checkId, counts, newId, readJson, writeJson } from './store.mjs';
import { records } from './lessons.mjs';

const FILE = () => path.join(config.dataDir, 'shelves.json'), DEEP = 4, MANY = 200, FULL = 1000;
const KEY = /^(?:[a-f0-9]{64}|lesson [a-z0-9-]{2,61})$/, str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const list = () => { const f = readJson(FILE()); return Array.isArray(f?.list) ? f.list : []; };

function item(x) {
  if (!KEY.test(x?.sha || '')) throw new InputError('檔案識別碼不對。');
  return { sha: x.sha, name: str(x.name, 260), ...(str(x.title, 300) && { title: str(x.title, 300) }), ...(x.path && { path: String(x.path).slice(0, 1000) }), pages: Math.max(0, Math.trunc(+x.pages) || 0), kind: x.sha.startsWith('lesson ') ? 'lesson' : x.kind === 'image' ? 'image' : 'pdf', at: new Date().toISOString() };
}
const depth = (l, id) => { let n = 0; for (let s = l.find(x => x.id === id); s && n <= DEEP; s = l.find(x => x.id === s.up)) n++; return n; };
/** One change; the list as it is afterwards comes back. */
export function change(b) {
  const old = list(), l = structuredClone(old), deepest = () => { if (l.some(s => depth(l, s.id) > DEEP)) throw new InputError(`最多分 ${DEEP} 層。`); }, find = id => l.find(s => s.id === id) || (() => { throw new InputError('找不到這個工作區，可能在別的視窗刪掉了。', 'gone'); })(), below = id => [id, ...l.filter(s => s.up === id).flatMap(s => below(s.id))];
  const name = () => str(b.name, 80) || (() => { throw new InputError('請寫名稱。'); })(); let id = b.id;
  if (b.op === 'new') {
    if (l.length >= MANY) throw new InputError(`工作區最多 ${MANY} 個。`); if (b.up) find(b.up);
    id = newId(); l.push({ id, name: name(), up: b.up || '', at: new Date().toISOString(), items: [] }); deepest();
  }
  if (b.op === 'name') find(id).name = name();
  if (b.op === 'move') { const s = find(id); if (b.up && below(id).includes(b.up)) throw new InputError('不能放進自己裡面。'); if (b.up) find(b.up); s.up = b.up || ''; deepest(); }
  if (b.op === 'drop') { find(id); for (const g of below(id)) l.splice(l.findIndex(s => s.id === g), 1); }
  if (b.op === 'back') { // a removed workspace, with those inside it, as the page still has them
    for (const s of (Array.isArray(b.shelves) ? b.shelves : []).slice(0, MANY)) if (!l.some(x => x.id === s.id)) l.push({ id: checkId(s.id), name: str(s.name, 80), up: s.up ? checkId(s.up) : '', at: str(s.at, 40), items: (s.items || []).slice(0, FULL).map(x => ({ ...item(x), at: str(x.at, 40) })) });
    for (const s of l) if (s.up && !l.some(x => x.id === s.up)) s.up = ''; deepest();
  }
  if (b.op === 'add') { const s = find(id); for (const x of (Array.isArray(b.items) ? b.items : []).map(item)) { const i = s.items.findIndex(y => y.sha === x.sha); if (i >= 0) s.items[i] = { ...s.items[i], ...x, at: s.items[i].at, title: s.items[i].title || x.title }; else s.items.push(x); } if (s.items.length > FULL) throw new InputError(`一個工作區最多放 ${FULL} 份。`); }
  if (b.op === 'take') { const s = find(id); const gone = [].concat(b.shas || []); s.items = s.items.filter(x => !gone.includes(x.sha)); }
  if (b.op === 'title') { const t = str(b.title, 300); for (const s of l) for (const x of s.items) if (x.sha === b.sha) { if (t) x.title = t; else delete x.title; } }
  // a file was opened: it may have been moved or renamed, or written anew since (`was`: how it was known until now)
  if (b.op === 'seen') for (const s of l) for (const x of s.items) if (x.sha === (b.was || b.sha)) { const { sha, name, path: p, pages } = item(b); if (sha !== x.sha && s.items.some(y => y.sha === sha)) continue; Object.assign(x, { sha, name, pages }, p && { path: p }); }
  if (JSON.stringify(l) !== JSON.stringify(old)) writeJson(FILE(), { v: 1, list: l });
  return { list: l, id };
}
/** How much was done with each file of a workspace and of those inside it. */
export function done(id) {
  const l = list(), all = id => [...(l.find(s => s.id === id)?.items || []), ...l.filter(s => s.up === id).flatMap(s => all(s.id))], of = x => { if (x.kind !== 'lesson') return counts(x.sha); const r = records(x.sha.slice(7)).map(y => y.sha), n = r.map(y => counts(y)); return { marks: n.reduce((a, y) => a + y.marks, 0), asks: n.reduce((a, y) => a + y.asks, 0), last: n.map(y => y.last).filter(Boolean).sort((a, b) => a.at.localeCompare(b.at)).at(-1) || null }; };
  return Object.fromEntries(all(id).map(x => { try { return [x.sha, of(x)]; } catch { return [x.sha, { marks: 0, asks: 0 }]; } }));
}
