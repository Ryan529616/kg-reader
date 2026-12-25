// Local records under data/: one JSON per document (by SHA-256), and crop images.
// The PDF itself is never copied.
import fs from 'fs';
import path from 'path';
import { config } from './config.mjs';

export class InputError extends Error { constructor(m, code = 'input') { super(m); this.code = code; } }
const SHA = /^[a-f0-9]{64}$/, ID = /^[a-z0-9]{6,40}$/;
export const checkSha = s => { if (!SHA.test(s || '')) throw new InputError('檔案識別碼不對。'); return s; };
export const checkId = s => { if (!ID.test(s || '')) throw new InputError('識別碼不對。'); return s; };
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const at = (...p) => path.join(config.dataDir, ...p);
export function writeJson(file, v) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1));
  // Windows refuses for a moment while another program (a backup, a virus scanner) reads the old file
  for (let i = 0; ; i++) try { return fs.renameSync(tmp, file); } catch (e) { if (i >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); }
}
export const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new InputError(`紀錄檔壞了，沒有覆蓋它：${path.basename(f)}`, 'corrupt'); } };

const docFile = sha => at('docs', checkSha(sha) + '.json');
export const getDoc = sha => readJson(docFile(sha));
/** How much was done with a file, and the question asked last: {q, page, at}. A lesson has several records; its questions count for all of them. */
export const counts = (sha, more = []) => {
  const r = getDoc(sha), all = [...(r?.boxes || []), ...[r, ...more.filter(s => s !== sha).map(getDoc)].flatMap(x => x?.chats || [])], turns = all.flatMap(x => x.turns.map(t => ({ q: String(t.question || '').slice(0, 300), page: x.rect ? x.page : 0, at: t.at || '' })));
  return { marks: r?.marks?.length || 0, asks: turns.length, last: turns.reduce((a, t) => (!a || t.at > a.at ? t : a), null) };
};

const str = (v, n) => String(v ?? '').slice(0, n);
export function cleanRect(r) {
  if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite)) throw new InputError('框的座標不對。');
  return r.map(x => +x.toFixed(2));
}

const blank = doc => ({ v: 1, sha256: doc.sha256, name: str(doc.name, 260), size: +doc.size || 0, kind: ['image', 'lesson'].includes(doc.kind) ? doc.kind : 'pdf', pages: +doc.pages || 1, createdAt: new Date().toISOString(), boxes: [] });
const open = doc => getDoc(checkSha(doc.sha256)) || blank(doc);
function save(rec, doc) {
  if (rec.memory) return;
  rec.name = str(doc?.name, 260) || rec.name; rec.updatedAt = new Date().toISOString();
  writeJson(docFile(rec.sha256), rec);
}

/* Private questions that are not to be kept live only here: per page visit and document, never on disk. */
const memory = new Map();
function inMemory(visit, doc) {
  const k = `${visit}/${checkSha(doc.sha256)}`; if (!memory.has(k)) memory.set(k, { ...blank(doc), chats: [], memory: true });
  return memory.get(k);
}
export const remembered = (visit, sha) => memory.get(`${visit}/${sha}`) || null;
/** The page was closed or reloaded. */
export const forgetVisit = visit => { const ids = []; for (const [k, r] of memory) if (k.startsWith(visit + '/')) { ids.push(...r.chats.map(c => c.id)); for (const b of r.boxes) crops.delete(b.crop); memory.delete(k); } return ids; };

/** Append a turn to a box, creating the document record and the box on first use. All synchronous, so calls cannot interleave. */
export function addTurn({ doc, box, image, ext, turn, visit, keep = true }) {
  const mem = remembered(visit, doc.sha256), rec = mem?.boxes.some(x => x.id === box.id) || (!keep && !getDoc(doc.sha256)?.boxes.some(x => x.id === box.id)) ? inMemory(visit, doc) : open(doc);
  let b = rec.boxes.find(x => x.id === box.id);
  if (!b) {
    b = { id: checkId(box.id), page: +box.page || 1, rect: cleanRect(box.rect), crop: `crops/${rec.sha256}/${box.id}.${ext}`, noTextLayer: !!box.noTextLayer, createdAt: new Date().toISOString(), turns: [] };
    if (rec.memory) { b.unsaved = true; crops.set(b.crop, image); } else writeCrop(b.crop, image);
    rec.boxes.push(b);
  }
  if (turn.correction && b.turns.length) b.turns.at(-1).misread = true;
  b.turns.push(turn);
  save(rec, doc);
  return b;
}
const crops = new Map(); // pictures of boxes that are not on disk
function writeCrop(crop, image) { fs.mkdirSync(path.dirname(at(crop)), { recursive: true }); fs.writeFileSync(at(crop), image); }
export function cropData(sha, boxId, visit) { const { box } = find(sha, boxId, null, visit); return { name: box.crop, buf: crops.get(box.crop) || fs.readFileSync(at(box.crop)) }; }

/* whole-document conversations */
const chatIn = (sha, id, visit) => [remembered(visit, sha), getDoc(sha)].map(rec => ({ rec, chat: rec?.chats?.find(c => c.id === id) })).find(x => x.chat);
export const getChat = (sha, id, visit) => chatIn(sha, id, visit)?.chat || null;
/** `replace` puts the turn in the place of the last one, which stays reachable as an earlier version. */
export function addChatTurn({ doc, chatId, turn, mode, session, replace, visit, keep = true }) {
  const old = chatIn(doc.sha256, chatId, visit), rec = old?.rec || (keep ? open(doc) : inMemory(visit, doc)); rec.chats ??= [];
  let c = old?.chat;
  if (!c) { c = { id: checkId(chatId), mode, createdAt: new Date().toISOString(), turns: [], ...(rec.memory ? { unsaved: true } : {}) }; rec.chats.push(c); }
  if (replace && c.turns.at(-1)?.id === replace) { const { alts = [], ...last } = c.turns.pop(); turn.alts = [...alts, last].slice(-9); }
  c.turns.push(turn); if (session) c.session = session;
  save(rec, doc);
  return c;
}

/* the mind map of a file; the one before it is kept, to go back to. One drawn in 匿名 (`own`) is shown only there, and stays in memory next to the one on disk. */
export const getMap = (sha, visit, own) => (own && remembered(visit, sha)?.map) || getDoc(sha)?.map || null;
export function putMap({ doc, map, visit, own, keep }) {
  const mem = own && remembered(visit, checkSha(doc.sha256)), rec = keep ? open(doc) : inMemory(visit, doc); if (mem && rec !== mem) delete mem.map; rec.map = map; save(rec, doc); return map;
}

export function find(sha, boxId, turnId, visit) {
  const rec = [getDoc(sha), remembered(visit, sha)].find(r => r?.boxes.some(b => b.id === boxId)), box = rec?.boxes.find(b => b.id === boxId), turn = turnId ? box?.turns.find(t => t.id === turnId) : null;
  if (!box || (turnId && !turn)) throw new InputError('找不到這筆問答，請重新整理頁面。', 'gone');
  return { rec, box, turn };
}
/** Where an answer goes. `keep`: what it went to points back at the box, so a private one is saved from then on. */
export function setDest(sha, boxId, turnId, patch, visit, keep = true) {
  let { rec, turn, box } = find(sha, boxId, turnId, visit);
  turn.dest = { ...(turn.dest || {}), ...patch };
  if (rec.memory && !keep) return box;
  if (rec.memory) {
    const kept = open(rec); rec.boxes = rec.boxes.filter(b => b !== box); delete box.unsaved;
    writeCrop(box.crop, crops.get(box.crop)); crops.delete(box.crop); kept.boxes.push(box); rec = kept;
  }
  writeJson(docFile(sha), rec);
  return box;
}

/** The same for an answer about a whole document. A key is {sha, chatId, turnId}, or {sha, boxId, turnId} for a box. */
export function findTurn({ sha, boxId, chatId, turnId }, visit) {
  if (!chatId) return find(sha, boxId, turnId, visit);
  const x = chatIn(checkSha(sha), chatId, visit), turn = x?.chat.turns.flatMap(t => [t, ...(t.alts || [])]).find(t => t.id === turnId);
  if (!turn) throw new InputError('找不到這筆問答，請重新整理頁面。', 'gone'); return { rec: x.rec, chat: x.chat, turn };
}
export function setTurn(key, patch, visit, keep = true) {
  if (!key.chatId) return { box: setDest(key.sha, key.boxId, key.turnId, patch, visit, keep) };
  let { rec, chat, turn } = findTurn(key, visit); turn.dest = { ...(turn.dest || {}), ...patch }; if (rec.memory && !keep) return { chat };
  if (rec.memory) { const kept = open(rec); rec.chats = rec.chats.filter(c => c !== chat); delete chat.unsaved; (kept.chats ??= []).push(chat); rec = kept; }
  writeJson(docFile(key.sha), rec); return { chat };
}

/* highlighter */
const count = (v, n) => { if (!Array.isArray(v) || !v.length || v.length > n) throw new InputError('標記的位置不對。'); return v; };
export function putMark(doc, m, pens) {
  const rec = open(doc), old = (rec.marks ??= []).findIndex(x => x.id === m?.id); checkId(m?.id);
  if (!pens.includes(m.color)) throw new InputError('沒有這個顏色。');
  if (old < 0 && rec.marks.length >= 5000) throw new InputError('這份檔案的標記太多了。');
  // in a lesson a mark hangs on words, because its pages are laid out anew; the rectangles are only where they stood last
  const words = Array.isArray(m.a) && m.a.length ? count(m.a, 60).map(x => ({ t: str(x.t, 160), s: Math.max(0, +x.s || 0), e: Math.max(0, +x.e || 0), q: str(x.q, 6000) })) : null;
  const mark = { id: m.id, page: Math.max(1, +m.page || 1), color: m.color, ...(words && { a: words }), rects: (words ? (m.rects || []).slice(0, 400) : count(m.rects, 400)).map(cleanRect), text: str(m.text, 6000), ...(str(m.note, 4000).trim() && { note: str(m.note, 4000).trim() }), at: rec.marks[old]?.at || new Date().toISOString() };
  if (old < 0) rec.marks.push(mark); else rec.marks[old] = mark;
  save(rec, doc); return mark;
}

/** Which state of the marks was last written into a PDF file, and its name. The file itself is written by the page. */
export function putSaved(doc, s) {
  if (!/^[a-z0-9]{1,40}$/.test(s?.sig || '')) throw new InputError('格式不對。');
  const rec = open(doc); rec.saved = { sig: s.sig, name: str(s.name, 260), at: new Date().toISOString() }; save(rec, doc); return rec.saved;
}

/* Deleting, and taking it back for as long as the server runs. */
const LISTS = { chat: 'chats', box: 'boxes', mark: 'marks' }, bin = new Map();
export function remove(kind, sha, id, visit) {
  const list = LISTS[kind], rec = [getDoc(sha), remembered(visit, sha)].find(r => r?.[list]?.some(x => x.id === checkId(id)));
  if (!rec) throw new InputError('已經不在了，請重新整理頁面。', 'gone');
  const i = rec[list].findIndex(x => x.id === id), [item] = rec[list].splice(i, 1); let image;
  if (kind === 'box' && !rec.memory) { try { image = fs.readFileSync(at(item.crop)); } catch { } }
  save(rec);
  if (image) fs.rmSync(at(item.crop), { force: true });
  bin.set(id, { list, i, item, image, rec }); if (bin.size > 100) bin.delete(bin.keys().next().value);
  return item;
}
export function restore(sha, id) {
  const b = bin.get(id); if (!b || b.rec.sha256 !== sha) throw new InputError('已經沒辦法復原。', 'gone');
  const rec = b.rec.memory ? b.rec : getDoc(sha) || { ...b.rec, boxes: [], chats: [], marks: [] };
  if (b.image) writeCrop(b.item.crop, b.image);
  (rec[b.list] ??= []).splice(b.i, 0, b.item); save(rec); bin.delete(id);
  return b.item;
}

