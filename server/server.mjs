// KG Reader v0 local server. Binds 127.0.0.1 only. Because it can start `claude`, every /api call must carry
// the token created at this start, and requests from other hosts or origins are refused.
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { config, ROOT } from './config.mjs';
import { settings, change, defaults, ANSWERS, PENS } from './settings.mjs';
import { relevel } from './agent/live.mjs';
import * as agent from './agent/index.mjs';
import * as store from './store.mjs';
import * as lessons from './lessons.mjs';
import * as shelves from './shelves.mjs';
import * as backup from './backup.mjs';
import { choose, inLanguage, language, say, LANGUAGES } from './locale.mjs';
import { tidy, way } from './mindmap.mjs';
import { simPage, SIM_CSP } from './simpage.mjs';
import * as notes from './notes.mjs';

const { InputError } = store;
const TOKEN = crypto.randomBytes(32).toString('base64url');
let port = config.port, active = 0;

/* ---------- static files: fixed roots, nothing else is served ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.pfb': 'application/octet-stream', '.bcmap': 'application/octet-stream', '.wasm': 'application/wasm', '.icc': 'application/octet-stream', '.png': 'image/png', '.svg': 'image/svg+xml' };
const NM = path.join(ROOT, 'node_modules');
const MOUNTS = [['/vendor/pdfjs/', path.join(NM, 'pdfjs-dist')], ['/vendor/katex/', path.join(NM, 'katex/dist')], ['/', path.join(ROOT, 'web')]];
function staticFile(urlPath) {
  let p; try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.includes('\0') || p.includes('\\')) return null;
  const [prefix, dir] = MOUNTS.find(([m]) => p.startsWith(m));
  const f = path.resolve(dir, './' + p.slice(prefix.length));
  if (!f.startsWith(dir + path.sep) || !TYPES[path.extname(f)]) return null;
  try { if (!fs.statSync(f).isFile()) return null; } catch { return null; }
  return f;
}

/* ---------- request checks ---------- */
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
function refuse(req, url) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(req.headers.host)) return 'host';
  const o = req.headers.origin;
  if (o !== undefined && !hosts.some(h => o === 'http://' + h)) return 'origin';
  const site = req.headers['sec-fetch-site'];
  const pageLoad = url.pathname === '/' && req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
  if (site && !['same-origin', 'none'].includes(site) && !pageLoad) return 'site';
  if (url.pathname.startsWith('/api/') && !same(req.headers['x-kgr-token'], TOKEN)) return 'token';
  return null;
}
const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin', ...extra });
  res.end(type.startsWith('application/json') && !Buffer.isBuffer(body) ? JSON.stringify(body) : body);
};
function readBody(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return reject(new InputError('格式不對。'));
    const big = () => reject(new InputError('送出的資料太大，請把框縮小。', 'too-big'));
    if (+req.headers['content-length'] > config.maxBodyBytes) { req.resume(); return big(); }
    const parts = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > config.maxBodyBytes) { req.removeAllListeners('data'); req.resume(); big(); } else parts.push(d); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch { reject(new InputError('格式不對。')); } });
    req.on('error', reject);
  });
}

/* ---------- helpers ---------- */
const attr = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clip = (s, n) => String(s ?? '').slice(0, n);
function decodeImage(b64) {
  if (typeof b64 !== 'string' || !b64 || !/^[A-Za-z0-9+/]+=*$/.test(b64)) throw new InputError('沒有收到框選的圖。');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > config.maxCropBytes) throw new InputError('框選的圖太大，請把框縮小。', 'too-big');
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))) return { buf, mime: 'image/png', ext: 'png' };
  if (buf[0] === 0xff && buf[1] === 0xd8) return { buf, mime: 'image/jpeg', ext: 'jpg' };
  throw new InputError('框選的圖不是 PNG 或 JPEG。');
}
const sourceLine = (rec, box) => `${rec.name}，第 ${box.page} 頁，框 [${box.rect.map(x => Math.round(x)).join(', ')}] ${rec.kind === 'pdf' ? 'pt（PDF 座標，原點在左下）' : 'px（圖片座標，原點在左上）'}`;
/** One model call at a time per slot; the call stops when the browser closes the request. */
async function withCall(res, fn) {
  if (active >= config.maxConcurrentCalls) throw new agent.AgentError('busy', `同時最多 ${config.maxConcurrentCalls} 個提問，請等前一個答完。`);
  active++;
  if (res.destroyed) { active--; throw new agent.AgentError('cancelled', '已停止。'); }
  const ctl = new AbortController(), onClose = () => { if (!res.writableEnded) ctl.abort(); };
  res.on('close', onClose);
  try { return await fn(ctl.signal); } finally { active--; res.off('close', onClose); }
}
/** An answer sent as JSON lines while it is made: whatever `tell` gets, then the result or {error}. Problems before the first line are normal error answers. */
function inLines(res, fn) {
  const tell = o => {
    if (res.writableEnded || res.destroyed) return;
    if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
    res.write(JSON.stringify(o) + '\n');
  };
  return withCall(res, async signal => {
    try { tell(await fn(tell, signal)); }
    catch (e) {
      if (!res.headersSent) throw e;
      const known = e instanceof InputError || e instanceof agent.AgentError; if (!known) console.error(new Date().toISOString(), 'answer', e);
      tell({ error: { code: known ? e.code : 'internal', message: say(known ? e.message : BROKEN) } });
    }
    res.end();
  });
}
const BROKEN = config.app ? '閱讀器出錯了，細節在紀錄資料夾的 app.log。' : '伺服器出錯了，細節在啟動它的視窗裡。';
const asking = new Map(); // questions of a running agent that wait for the user: id → answer function
/** What a 一般 call needs besides the question. Only POST /api/allow, which carries the page's token, can answer `onAsk`. */
const openWith = tell => ({
  onStep: step => tell({ step }),
  onAsk: (info, cancelled) => new Promise(ok => {
    const id = crypto.randomUUID(), done = a => { if (asking.delete(id)) { tell({ asked: id }); ok(a); } };
    asking.set(id, done); cancelled.addEventListener('abort', () => done('no')); tell({ ask: { id, ...info } });
  }),
});
const modeOf = b => (b.mode === 'private' ? 'private' : 'normal');
const publicChat = ({ session, ...c }) => c;
/** Has the code of the server been replaced since it started? Then the page is newer than what answers it. */
const CODE = () => [...fs.readdirSync(config.codeDir, { recursive: true }).filter(f => f.endsWith('.mjs')).map(f => path.join(config.codeDir, f)), path.join(ROOT, 'web/lesson-core.js'), path.join(ROOT, 'web/expr.js')];
const born = Date.now(), print = f => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex'), began = new Map(CODE().map(f => [f, print(f)]));
const outdated = () => { try { return CODE().some(f => fs.statSync(f).mtimeMs > born && began.get(f) !== print(f)); } catch { return false; } };

/** A lesson as it is now, and the version that says so. */
const lessonNow = async id => { const ver = lessons.version(id); return { ...await lessons.load(id), ver }; };

/* ---------- api ---------- */
const api = {
  'GET /api/status': async () => ({ ...await agent.status(), notes: notes.notesNow(), folders: { data: config.dataDir }, limits: { pdf: config.maxPdfBytes, image: config.maxImageBytes, question: config.maxQuestionChars } }),

  /* lessons: written by the user's own agent, shown and changed here */
  'GET /api/lessons': async () => ({ list: lessons.list() }),
  'POST /api/lesson': async b => lessonNow(b.id),
  'POST /api/lesson/ver': async b => ({ ver: lessons.version(b.id) }),
  'POST /api/lesson/fix': async b => { lessons.fix(b.id); return lessonNow(b.id); },
  'POST /api/lesson/seen': async b => { lessons.seen(b.id, b.kind); return lessonNow(b.id); },
  'POST /api/lesson/revert': async b => { lessons.revert(b.id); return lessonNow(b.id); },
  'POST /api/lesson/undo': async b => { lessons.undo(b.id); return lessonNow(b.id); },
  /** A note that the lesson names as a source, to read. */
  'POST /api/lesson/kg': async b => { const s = lessons.raw(b.id).base.sources?.[b.key], p = s?.kind === 'kg' && lessons.kgPage(s.path); if (!p) throw new InputError('找不到這一頁。', 'gone'); return { page: p }; },
  /** What an answer, or a wish, would change. Nothing is written. */
  'POST /api/lesson/draft': async (b, res) => {
    const question = clip(b.question, config.maxQuestionChars).trim(), ask = lessons.forDraft(b.id, b.kind, b.look); if (!question) throw new InputError('請寫下要怎麼改。');
    return withCall(res, async signal => {
      const { note, ...change } = await agent.draftLesson({ ...ask, question, answer: clip(b.answer, 20000), quote: clip(b.quote, 6000), retryNote: clip(b.retryNote, 6000), model: b.model, signal });
      return { change, note: clip(note, 600), ...lessons.preview(b.id, b.kind, change) };
    });
  },
  'POST /api/lesson/apply': async (b, res, visit) => {
    const at = lessons.apply(b.id, b.kind, b.change, { question: clip(b.question, 500), from: b.from }).at;
    const marked = b.key?.chatId ? store.setTurn({ sha: b.key.sha, chatId: b.key.chatId, turnId: b.key.turnId }, { lesson: { at: new Date().toISOString() } }, visit) : {};
    return { ...await lessonNow(b.id), at, ...(marked.chat && { chat: publicChat(marked.chat) }) };
  },

  /* workspaces */
  'POST /api/shelves': async b => ({ list: shelves.list(), ...(b.id && { done: shelves.done(b.id) }) }),
  'POST /api/shelves/change': async b => shelves.change(b),

  'POST /api/settings': async b => { const s = change(b); relevel(); return { settings: s }; },
  /* the copy in another folder, and files whose drive has another letter by now */
  'GET /api/backup': async () => backup.info(),
  'GET /api/backup/late': async () => ({ days: await backup.overdue() }),
  'POST /api/backup': async b => backup.choose(b),
  'POST /api/backup/now': async () => { await backup.run(); return backup.info(); },
  'POST /api/backup/restore': async b => { const r = await backup.restore(b); await backup.run(); return { ...r, ...await backup.info() }; },
  'POST /api/place': async b => ({ path: await backup.place(b.path) }),

  /* the folder of the user's own notes: found, looked at, chosen; and an answer kept there as a new note */
  'GET /api/notes': async () => { await notes.refresh(true); return { notes: notes.notesNow(), usual: notes.usual() }; },
  'POST /api/notes': async b => { const s = change({ notes: notes.usable(b.folder) }); await notes.refresh(true); return { settings: s, notes: notes.notesNow() }; },
  'POST /api/note': async (b, res, visit) => {
    const { rec, box, turn } = store.findTurn(b, visit), text = clip(b.text, 100000).trim(), page = box?.page || turn.page || 1, pic = box && store.cropData(b.sha, box.id, visit); if (!text) throw new InputError('格式不對。');
    const file = notes.keep({ title: `${clip(turn.question, 48)} (${clip(rec.name.replace(/\.(pdf|png|jpe?g|webp)$/i, ''), 60)}, p. ${page})`, text, image: pic?.buf, ext: pic && path.extname(pic.name).slice(1), head: { source: rec.name, page, created: new Date().toISOString().slice(0, 10), model: turn.model, status: 'draft' } });
    const now = store.setTurn(b, { note: { file, at: new Date().toISOString() } }, visit, false); return { file, ...(now.chat ? { chat: publicChat(now.chat) } : now) };
  },

  'POST /api/window': async b => { agent.openFor(b.what); return { ok: true }; },
  'GET /api/fresh': async () => ({ outdated: outdated() }),

  'POST /api/doc': async (b, res, visit) => {
    const rec = store.getDoc(b.sha256), mem = store.remembered(visit, b.sha256), all = b.lesson ? lessons.records(b.lesson) : [{ sha: b.sha256 }];
    const chats = all.flatMap(({ kind, sha }) => [store.getDoc(sha), store.remembered(visit, sha)].flatMap(r => r?.chats || []).map(c => ({ ...publicChat(c), sha, ...(kind && { ed: kind }) })));
    if (!rec && !mem && !chats.length) return { doc: null };
    return { doc: { sha256: b.sha256, ...(rec || mem), boxes: [...rec?.boxes || [], ...mem?.boxes || []], chats, map: rec?.map, pmap: mem?.map } };
  },
  /** How much was done with files opened before, for the start page: {sha256: {marks, asks}}. */
  'POST /api/counts': async b => ({ counts: Object.fromEntries((Array.isArray(b.list) ? b.list : []).slice(0, 30).map(o => (o?.lesson ? [String(o.sha), store.counts(o.sha, lessons.records(o.lesson).map(r => r.sha))] : [String(o), store.counts(o)]))) }),
  /** Yes, no or always (for this conversation) to something the user's own agent wants to do. */
  'POST /api/allow': async b => {
    const done = asking.get(b.id); if (!done) throw new InputError('這個詢問已經結束了。', 'gone');
    if (!['yes', 'no', 'always'].includes(b.answer)) throw new InputError('格式不對。');
    done(b.answer); return { ok: true };
  },
  'POST /api/leave': async (b, res, visit) => { for (const id of store.forgetVisit(visit)) agent.forget(id); return { ok: true }; },
  'POST /api/mark': async b => ({ mark: store.putMark(b.doc, b.mark, Object.keys(PENS)) }),
  'POST /api/saved': async b => ({ saved: store.putSaved(b.doc, b.saved) }),
  'POST /api/delete': async (b, res, visit) => { if (!['chat', 'box', 'mark'].includes(b.kind)) throw new InputError('格式不對。'); store.remove(b.kind, b.sha, b.id, visit); if (b.kind === 'chat') agent.forget(b.id); return { ok: true }; },
  'POST /api/restore': async b => ({ item: publicChat(store.restore(b.sha, b.id)) }),

  // A question about a box. JSON lines: {step}, {ask}, {asked} while 一般 works, then {box, turnId} or {error}.
  'POST /api/ask': async (b, res, visit) => {
    const question = clip(b.question, config.maxQuestionChars).trim(), correction = clip(b.correction, config.maxQuestionChars).trim(), quote = clip(b.quote?.text, 6000);
    if (!question && !correction) throw new InputError('請先輸入問題。');
    store.checkSha(b.doc?.sha256); store.checkId(b.box?.id); store.cleanRect(b.box?.rect);
    let old; try { old = store.find(b.doc.sha256, b.box.id, null, visit).box; } catch (e) { if (e.code !== 'gone') throw e; }
    const mode = modeOf(old?.turns[0] || b); if (mode === 'normal' && b.mode === 'private') throw new InputError('這張圖先前是用一般模式問的，匿名要重新框一次。'); // a box stays in the way it was begun, like a conversation
    const img = decodeImage(old ? store.cropData(b.doc.sha256, old.id, visit).buf.toString('base64') : b.image);
    const c = b.ctx || {}, history = old?.turns || [], last = history.at(-1)?.answer;
    const ctx = {
      page: +b.box.page || 1, noTextLayer: !!b.box.noTextLayer,
      boxText: clip(c.boxText, 2000), nearText: clip(c.nearText, 2000), caption: clip(c.caption, 800),
      pageText: clip(c.pageText, config.maxPageTextChars), otherText: clip(c.otherText, config.maxOtherTextChars),
    };
    // what to look up in the notes: the question, what the box says, and what was read there before
    const kgQuery = [question, quote, correction, ctx.caption, ctx.boxText, last ? last.read.labels.join(' ') : ctx.nearText].join(' ');
    ctx.kg = settings().kg && mode === 'normal' ? await notes.searchNotes(kgQuery, 3) : [];
    return inLines(res, async (tell, signal) => {
      const r = await agent.explain({ image: img.buf.toString('base64'), mime: img.mime, question, quote, correction, ctx, history, model: b.model, signal, open: mode === 'normal' ? openWith(tell) : null });
      const turn = {
        id: store.newId(), at: new Date().toISOString(), question: question || say('讀錯了，重新解釋'), ...(correction ? { correction } : {}), ...(quote ? { quote: { text: quote, from: 'answer' } } : {}), mode,
        answer: r.answer, layerWarning: r.layerWarning, ms: r.ms, model: r.model, ...(r.steps?.length ? { steps: r.steps } : {}),
        sent: { textLayer: !ctx.noTextLayer, caption: ctx.caption, otherPages: Array.isArray(c.otherPages) ? c.otherPages.map(Number).filter(Number.isFinite).slice(0, 5) : [], kg: ctx.kg.map(({ title, path: p, status, rid }) => ({ title, path: p, status, rid })) },
      };
      return { box: store.addTurn({ doc: b.doc, box: b.box, image: img.buf, ext: img.ext, turn, visit, keep: mode === 'normal' || settings().keepPrivate }), turnId: turn.id };
    });
  },

  // Whole-document question. JSON lines: {delta} while the model writes, {step}, {ask}, {asked} while 一般 works, then {chat, turnId} or {error}.
  'POST /api/chat': async (b, res, visit) => {
    const question = clip(b.question, config.maxQuestionChars).trim(); if (!question) throw new InputError('請先輸入問題。');
    store.checkSha(b.doc?.sha256); store.checkId(b.chatId);
    let left = config.maxPaperChars;
    const pages = (Array.isArray(b.pages) ? b.pages : []).map(p => { const text = clip(p.text, left); left -= text.length; return { n: +p.n || 0, text }; }).filter(p => p.n && p.text);
    const images = (Array.isArray(b.images) ? b.images : []).slice(0, config.maxPaperImages).map(i => { const d = decodeImage(i.data); return { page: +i.page || 1, mime: d.mime, data: i.data }; });
    if (!pages.length && !images.length) throw new InputError('沒有收到文件內容，請重新開檔。');
    const page = +b.page || 1, omitted = Math.max(0, +b.omitted || 0);
    const quote = b.quote?.text ? { ...(+b.quote.page ? { page: +b.quote.page } : { from: ['marks', 'map'].includes(b.quote.from) ? b.quote.from : 'answer' }), text: clip(b.quote.text, 6000), ...(/^[\w-]{1,60}$/.test(b.quote.in || '') && !+b.quote.page ? { in: b.quote.in, at: Math.max(0, Math.trunc(+b.quote.at) || 0) } : {}), ...(b.quote.from === 'map' && !+b.quote.page && { names: clip(b.quote.names, 300), nodes: (Array.isArray(b.quote.nodes) ? b.quote.nodes : []).filter(x => /^n\d{1,6}$/.test(x)).slice(0, 60) }) } : null, look = b.doc.kind === 'lesson' && Array.isArray(b.look) ? b.look.filter(x => /^[\w-]{1,60}$/.test(x)).slice(0, 5) : [];
    // a conversation about a lesson goes on in the record it was begun in, also when another edition is open by now
    const eds = b.doc.kind === 'lesson' ? lessons.records(b.doc.lesson) : [], ed = eds.find(r => r.sha === b.doc.sha256)?.kind, home = eds.some(r => r.sha === b.home) ? b.home : b.doc.sha256, homeEd = eds.find(r => r.sha === home)?.kind;
    const chat = store.getChat(home, b.chatId, visit), all = chat?.turns || [], replace = b.replace && all.at(-1)?.id === b.replace ? b.replace : '';
    if (quote?.in && !all.some(t => t.id === quote.in)) { delete quote.in; delete quote.at; } // the words of an answer that is still there
    if (b.replace && !replace) throw new InputError('只能改最後一題，請重新整理頁面。', 'gone');
    const mode = modeOf(chat || b), history = replace ? all.slice(0, -1) : all, vendor = String(b.model || '').split(':')[0];
    // a changed last question starts a new session of the agent, which must not know the old answer
    const session = !replace && chat?.session?.vendor === vendor ? { ed: homeEd, ...chat.session } : null;
    const kg = settings().kgPaper && mode === 'normal' ? await notes.searchNotes([question, question, quote?.text].join(' '), 3) : [];
    return inLines(res, async (tell, signal) => {
      const useOpen = mode === 'normal' && b.quick !== true; if (replace) agent.restart(b.chatId);
      const r = await agent.chat({ edition: ed && { now: ed, first: homeEd, names: lessons.EDITIONS }, name: clip(b.doc.name, 260), total: +b.doc.pages || 1, about: b.doc.kind === 'lesson' ? lessons.about(b.doc.lesson, useOpen) : '', pages, omitted, images, page, quote, question, history, kg, model: b.model, quick: b.quick === true, hush: mode === 'private', signal, onDelta: s => tell({ delta: s }),
        open: useOpen ? { ...openWith(tell), key: b.chatId, resume: session?.id, seen: session || { pages: [], images: [], turns: 0 }, name: say(`KG Reader：${clip(b.doc.name, 80)}`) } : null });
      const turn = { id: store.newId(), at: new Date().toISOString(), question, ...(quote ? { quote } : {}), ...(look.length ? { look } : {}), page, ...(ed && { ed }), mode, ...(b.quick === true && { quick: true }), answer: r.answer, ms: r.ms, model: r.model, ...(r.steps?.length ? { steps: r.steps } : {}),
        sent: { text: pages.map(p => p.n), images: images.map(i => i.page), omitted, ...(kg.length ? { kg: kg.map(({ title, status }) => ({ title, status })) } : {}) } };
      const saved = store.addChatTurn({ doc: home === b.doc.sha256 ? b.doc : { sha256: home, kind: 'lesson' }, chatId: b.chatId, turn, mode, session: r.session && { vendor, ...r.session }, replace, visit, keep: mode === 'normal' || settings().keepPrivate });
      return { chat: publicChat(saved), turnId: turn.id };
    });
  },

  /** Draws the mind map of a file, or, with `under`, adds more points below one that is there. */
  'POST /api/map': async (b, res, visit) => {
    store.checkSha(b.doc?.sha256); let left = config.maxPaperChars; const pages = (Array.isArray(b.pages) ? b.pages : []).map(p => { const text = clip(p.text, left); left -= text.length; return { n: +p.n || 0, text }; }).filter(p => p.n && p.text.trim());
    if (!pages.length) throw new InputError('這份檔案沒有文字層，畫不出心智圖。'); const total = +b.doc.pages || 1, omitted = Math.max(0, +b.omitted || 0), own = b.mode === 'private', old = store.getMap(b.doc.sha256, visit, own), at = b.under && old?.nodes.find(n => n.id === b.under); if (b.under && !at) throw new InputError('這個節點已經不在了，請重新整理頁面。', 'gone');
    const keep = !own || settings().keepPrivate;
    return withCall(res, async signal => {
      const r = await agent.mindMap({ name: clip(b.doc.name, 260), total, pages, omitted, model: b.model, hush: own, signal, ...(at && { under: { way: way(old.nodes, at.id), note: at.note, kids: old.nodes.filter(n => n.up === at.id).map(n => n.title) } }) });
      const now = store.getMap(b.doc.sha256, visit, own), base = at ? now?.nodes || [] : []; if (at && !base.some(n => n.id === at.id)) throw new InputError('心智圖在這段時間換過了，請再選一次。', 'gone');
      const nodes = tidy(r.nodes, { base, under: at ? at.id : '', pages: total }); if (nodes.length < base.length + (at ? 1 : 3)) throw new agent.AgentError('format', at ? '這一點在文件裡沒有更多內容了。' : '這次沒有畫出來，可以再試一次。');
      const { old: before, ...last } = now || {};
      return { kept: keep, map: store.putMap({ doc: b.doc, visit, own, keep, map: { ...(at ? { ...now, nodes } : { at: new Date().toISOString(), model: r.model, omitted, nodes, ...(now && { old: last }) }), ...(own && { private: true }) } }), added: nodes.length - base.length };
    });
  },
  /** Back to the map before this one; again brings this one back. */
  'POST /api/map/swap': async (b, res, visit) => {
    const own = b.mode === 'private', now = store.getMap(b.doc?.sha256, visit, own), keep = !(own && store.remembered(visit, b.doc?.sha256)?.map); if (!now?.old) throw new InputError('沒有上一張心智圖。', 'gone'); const { old, ...last } = now; return { kept: keep, map: store.putMap({ doc: b.doc, visit, own, keep, map: { ...old, old: last } }) };
  },

  'POST /api/dest': async (b, res, visit) => ({ box: store.setDest(b.sha, b.boxId, b.turnId, { understood: !!b.understood }, visit, false) }),

};
const HTTP = { input: 400, notes: 400, corrupt: 500, gone: 404, 'too-big': 413, busy: 429, auth: 503, missing: 503, limit: 429, timeout: 504, cancelled: 499, format: 502, failed: 502, unsafe: 500 };

const DENY = {
  token: '伺服器重新啟動過，請重新整理這一頁再試。', host: '不接受這個網址。', origin: '不接受其他網頁的要求。', site: '不接受其他網頁的要求。',
};
const server = http.createServer(async (req, res) => {
  let url; try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { error: { code: 'input', message: say('網址不對。') } }); }
  const no = refuse(req, url);
  if (no) return send(res, 403, { error: { code: 'denied-' + no, message: say(DENY[no]) } });
  try {
    if (url.pathname.startsWith('/api/')) {
      const crop = req.method === 'GET' && url.pathname.match(/^\/api\/crop\/([a-f0-9]{64})\/([a-z0-9]{6,40})$/);
      if (crop) { const c = store.cropData(crop[1], crop[2], req.headers['x-kgr-visit']); return send(res, 200, c.buf, c.name.endsWith('.png') ? 'image/png' : 'image/jpeg'); }
      const pic = req.method === 'GET' && url.pathname.match(/^\/api\/lesson\/([a-z0-9-]{2,61})\/([\w-]+\.(svg|png|jpg|webp))$/i);
      if (pic) return send(res, 200, lessons.file(pic[1], 'image', pic[2]), { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[pic[3].toLowerCase()]);
      const pdf = req.method === 'GET' && url.pathname.match(/^\/api\/lesson\/([a-z0-9-]{2,61})\/source\/([\w-]{1,41})$/);
      if (pdf) return send(res, 200, lessons.sourceFile(pdf[1], pdf[2]), 'application/pdf');
      const fn = api[`${req.method} ${url.pathname}`];
      if (!fn) return send(res, 404, { error: { code: 'none', message: say('沒有這個功能。') } });
      const visit = /^[a-z0-9]{6,40}$/.exec(req.headers['x-kgr-visit'] || '')?.[0] || 'none';
      const out = await fn(req.method === 'POST' ? await readBody(req) : {}, res, visit); if (req.method === 'POST' && !/backup|place|shelves$|counts$|notes$/.test(url.pathname)) backup.touch();
      return res.headersSent ? undefined : send(res, 200, out);
    }
    if (req.method !== 'GET') return send(res, 405, { error: { code: 'none', message: say('不支援。') } });
    if (url.pathname === '/health') return send(res, 200, { app: 'kg-reader' });
    if (url.pathname === '/') {
      choose(config.language || settings().ui, req.headers['accept-language']);
      return send(res, 200, inLanguage('web/index.html', fs.readFileSync(path.join(ROOT, 'web/index.html'), 'utf8')).replace('%LANG%', language() === 'zh' ? 'zh-Hant' : language()).replace('%TOKEN%', TOKEN).replace('%SETTINGS%', () => attr(JSON.stringify({ settings: settings(), defaults: defaults(), has: { own: !!config.own, notes: config.notes.name, lessons: !!config.own || lessons.list().length > 0, answers: ANSWERS, languages: LANGUAGES, version: config.version } }))), TYPES['.html'], { 'Content-Security-Policy': CSP });
    }
    const sim = url.pathname.match(/^\/sim\/([a-z0-9-]{2,61})\/([\w-]+\.html)$/);
    if (sim) return send(res, 200, simPage(lessons.file(sim[1], 'sim', sim[2]).toString('utf8'), url.searchParams.get('lang')), TYPES['.html'], { 'Content-Security-Policy': SIM_CSP, 'X-Frame-Options': 'SAMEORIGIN' });
    const f = staticFile(url.pathname);
    if (!f) return send(res, 404, 'not found', 'text/plain');
    if (url.pathname.startsWith('/vendor/')) return send(res, 200, fs.readFileSync(f), TYPES[path.extname(f)], { 'Cache-Control': 'private, max-age=86400' });
    send(res, 200, path.extname(f) === '.js' ? inLanguage('web' + url.pathname, fs.readFileSync(f, 'utf8')) : fs.readFileSync(f), TYPES[path.extname(f)]);
  } catch (e) {
    const known = e instanceof InputError || e instanceof agent.AgentError;
    if (!known) console.error(new Date().toISOString(), url.pathname, e);
    send(res, HTTP[e.code] && known ? HTTP[e.code] : 500, { error: { code: known ? e.code : 'internal', message: say(known ? e.message : BROKEN), detail: known && e.code === 'limit' ? clip(e.detail, 200) : undefined } });
  }
});
server.requestTimeout = 60000; server.headersTimeout = 15000;

/* ---------- start ---------- */
function openBrowser(u) {
  if (!config.openBrowser) return;
  if (process.platform === 'win32') spawn('rundll32', ['url.dll,FileProtocolHandler', u], { detached: true, stdio: 'ignore' }).unref();
}
const isOurs = p => new Promise(ok => {
  const r = http.get({ host: config.host, port: p, path: '/health', timeout: 1500 }, s => { let t = ''; s.on('data', d => { t += d; }); s.on('end', () => ok(t.includes('"kg-reader"'))); });
  r.on('error', () => ok(false)); r.on('timeout', () => { r.destroy(); ok(false); });
});
async function listen() {
  for (let i = 0; i < config.portTries; i++) {
    port = config.port + i;
    const err = await new Promise(ok => { const f = e => ok(e); server.once('error', f); server.listen(port, config.host, () => { server.off('error', f); ok(null); }); });
    if (!err) return true;
    if (err.code !== 'EADDRINUSE' && err.code !== 'EACCES') throw err;
    if (await isOurs(port)) { const u = `http://127.0.0.1:${port}/`; console.log(config.app ? 'KGR_BUSY ' + u : say(`KG Reader 已經在執行：${u}`)); openBrowser(u); return false; }
  }
  throw new Error(`${config.port} 到 ${config.port + config.portTries - 1} 的埠都被占用。`);
}
choose(config.language || settings().ui, Intl.DateTimeFormat().resolvedOptions().locale); // until a page says what it wants
listen().then(ok => {
  if (!ok) return;
  const u = `http://127.0.0.1:${port}/`;
  console.log(config.app ? 'KGR_READY ' + u : say(`KG Reader 已啟動：${u}\n關掉這個視窗就會停止。`));
  notes.refresh(); backup.begin(); openBrowser(u);
  if (config.app) { // the program's end closes this input; running questions are stopped first
    const end = () => { server.close(); server.closeAllConnections(); setTimeout(() => process.exit(0), 300); };
    process.stdin.on('end', end).on('error', end).resume();
  }
}).catch(e => { console.error(say(`啟動失敗：${say(e.message)}`)); process.exitCode = 1; });
