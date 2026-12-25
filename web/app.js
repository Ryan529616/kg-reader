import { openFile, boxContext, relatedPages, choosePages, checkQuote, linesIn, strokeIn, lettersIn, tokens, DocError } from './doc.js';
import { api, stream, ApiError, cropImage, blobOf, toBase64, leaving } from './api.js';
import { host } from './host.js';
import { md, plain } from './md.js';
import { esc, icon, math, fitTex, turnHtml, boxText, stepsHtml, didHtml, askHtml, aboutHtml, quoteHtml, keptHtml, names, modelName, toolNow, KIND, MODE, DEST } from './render.js';
import { setupDialogs } from './dialogs.js';
import { dayOf, timeOf, amount, answers, listed } from './lang.js';
import { prefs, setPrefs, onPrefs, has } from './prefs.js';
import { setupSettings } from './settings.js';
import { VENDOR, card, nobody, press, underWay } from './ready.js';
import { pageView } from './view.js';
import { setupFind } from './find.js';
import { setupPeek } from './peek.js';
import { makeRefs } from './refs.js';
import { springKeys } from './tools.js';
import { PENS, dots, strips, pageSelection, fromSelection, covered, markHtml, listHtml, inOrder } from './marks.js';
import { setupSave } from './savedialog.js';
import { stamp } from './pdfsave.js';
import { openLesson, printLesson, setupLesson, first, QUOTED } from './lessonui.js';
import { NAMES } from './lesson.js';
import * as files from './recent.js';
import * as pics from './pics.js';
import { setupHome } from './home.js';
import { nest, letters, offset, places as wordsIn, holds, unfold } from './threads.js';
import { setupMap, MAPASK } from './mindmap.js';
import { setupAsks, placeOf, listHtml as questions } from './asks.js';
import { setupLayout, pageLook, WIDTHS } from './layoutmenu.js';
import { setupShelves, carry, putBtn, itemOf } from './shelves.js';

const $ = i => document.getElementById(i);
// What this browser remembers by itself: place in each file, unsent questions, zoom, panel width. Everything the user sets is in prefs.
const LS = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('kgr.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('kgr.' + k, JSON.stringify(v)); } catch { } },
  /** One entry per file in a common object; the oldest fall out. */
  put(k, sha, v, max = 200) { const all = LS.get(k, {}); delete all[sha]; if (v !== undefined) all[sha] = v; LS.set(k, Object.fromEntries(Object.entries(all).slice(-max))); },
};
const EXPLAIN = '解釋這段', TRANSLATE = () => `翻譯成${answers()}，術語保留英文`, MEANING = '這是什麼意思？'; // the buttons on selected text
const MAX_PICTURES = 20;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

let limits = { pdf: 200 * 1048576, image: 30 * 1048576 };
// the open file: its document, its saved record, the box and the conversation in the panel, the text a question is about, texts of all pages
let doc = null, rec = null, cur = null, chat = null, quote = null, texts = new Map(), keys = new Map(), textsReady = Promise.resolve();
let mark = null;              // the place in the source an answer pointed to: {page, rects}
let selMode = false, penMode = false, tab = 'paper', mode = prefs.mode; // mode: 'normal', or 'private' while 匿名 is on; always that of the conversation in the panel
let aside = null, asideBox = null; // the conversation and the box 匿名 was switched on over, to go back to
let unseen = false;           // the conversation in the panel has just been put there: start at its last question
let plans = { claude: {}, codex: {}, gemini: {}, models: [] }, model = prefs.defaultModel || prefs.model;
/** Questions being answered. A job hangs on its box or conversation (`target.job`), so several can run and the reader can go on meanwhile. */
const jobs = new Set(), held = new Map(); // held: files that were left while a question about them was running

let toastTimer;
function toast(m, action, fn) {
  $('toast').innerHTML = `<span>${esc(m)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`; $('toast').hidden = false;
  if (action) $('toast').querySelector('button').onclick = () => { $('toast').hidden = true; fn(); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, action ? 9000 : 5000);
}
/** The files of the reader are newer than the server that is still running: it drops what it does not know, and checks lessons the old way. */
const stale = prefs.claudeAsk === undefined, noNotes = prefs.peek === undefined; let outdated = stale, told = false;
function restart() {
  outdated = true; $('old').hidden = told;
  $('old').firstElementChild.textContent = `KG Reader 更新過了，重開才會生效。${host ? '在系統匣的 KG Reader 圖示上按右鍵選「結束」，再打開一次。' : '關掉正在跑的閱讀器（那個黑色視窗），再重新打開。'}`;
}
async function freshness() { if (outdated) return restart(); try { if ((await api('fresh')).outdated) { restart(); les.heads(); } } catch { /* asked again later */ } }
$('old').lastElementChild.onclick = () => { told = true; $('old').hidden = true; };
/** Shown in the browser tab, or the title bar and the blinking taskbar button, while the reader is somewhere else. */
function flag(m) { if (host ? !document.hasFocus() : document.hidden) { document.title = `● ${m}`; host?.tell({ do: 'flash' }); } }
const title = () => { document.title = doc ? doc.name + '，KG Reader' : 'KG Reader'; };
addEventListener('visibilitychange', () => { if (!document.hidden) title(); }); addEventListener('focus', title); addEventListener('focus', () => freshness());

const WHO = { claude: 'Claude', codex: 'ChatGPT', gemini: 'Gemini' }, vendor = id => { const v = id.split(':')[0]; return WHO[v] ? v : 'claude'; }, who = (id = model) => WHO[vendor(id)];
const label = id => plans.models.find(m => m.id === id)?.label || who(id);
const inMenu = m => prefs.shown[m.id] ?? !m.older;
async function status() {
  try {
    const s = await api('status'); limits = { ...limits, ...s.limits }; plans = s;
    for (const m of s.models) if (m.full && !names.has(m.full)) names.set(m.full, m.label);
    if (!s.models.some(m => m.id === model) && !s[vendor(model)]?.busy) model = s.defaultModel;
    if (s.gemini?.busy) setTimeout(status, 4000); // the others need not wait for a slow one
    menu(); warn(); ready(); if (doc) keepScroll(panel); else composer();
    settings.refresh();
  } catch (e) { $('warn').hidden = false; $('warn').textContent = e.message; }
}
/** The menu under the question: the models ticked in the settings, and the one in use. */
function menu() {
  const known = plans.models.some(m => m.id === model), group = v => {
    const p = plans[v], all = plans.models.filter(m => m.vendor === v), list = all.filter(m => inMenu(m) || m.id === model); if (all.length ? !list.length : !p || p.code === 'missing') return '';
    if (p.busy && !known && vendor(model) === v) list.push({ id: model, label: who() }); // the one in use is still being asked for
    return `<optgroup label="${VENDOR[v]}">${list.map(m => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('') || `<option disabled>${p.busy ? '讀取中…' : p.ok === null ? '讀不到狀態' : '還沒登入'}</option>`}</optgroup>`;
  };
  $('mdl').innerHTML = plans.claude.ok === undefined ? '<option>讀取模型中…</option>' : (plans.models.length ? '' : '<option value="-" disabled>沒有能用的 AI</option>') + Object.keys(VENDOR).map(group).join('') + '<option value="" class="more">選擇要顯示的模型…</option>';
  if (plans.claude.ok !== undefined) $('mdl').value = plans.models.length ? model : '-';
}
const EFFORT = { low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高' }, LEVELS = { claude: [['ask', '先問我'], ['auto', '自動'], ['all', '全部允許']], codex: [['ask', '先問我'], ['same', '照 Codex 設定'], ['all', '全部允許']] };
LEVELS.gemini = LEVELS.claude;
const fill = (e, list, now) => { const h = list.map(([v, t]) => `<option value="${v}">${t}</option>`).join(''); if (e.dataset.of !== h) { e.innerHTML = h; e.dataset.of = h; } e.value = now; };
/** The switch for 匿名, and the two dials beside the model: how hard it thinks, and when it asks before doing something. Both are the settings of the chosen vendor. */
function dials() {
  const v = vendor(model), all = Object.keys(EFFORT), m = plans.models.find(x => x.id === model), has = m ? m.efforts ?? all : [], want = prefs.effort[v], off = mode === 'private';
  $('eff').parentElement.hidden = !has.length; fill($('eff'), [['', '預設'], ...all.filter(e => has.includes(e)).map(e => [e, EFFORT[e]])], all.slice(0, all.indexOf(want) + 1).reverse().find(e => has.includes(e)) || '');
  const p = $('perm').parentElement, at = prefs[v + 'Ask']; p.hidden = off || stale; fill($('perm'), LEVELS[v], at); p.classList.toggle('open', at === 'all');
  p.title = { ask: `${who()} 改檔案、跑指令前都先問你`, auto: `由 ${v === 'gemini' ? 'Antigravity' : 'Claude Code'} 判斷，有風險的才問你`, same: '要不要先問，照你的 Codex 設定', all: `${who()} 改檔案、跑指令前都不會先問你` }[at] || '';
  $('bMode').setAttribute('aria-pressed', off); $('bMode').setAttribute('aria-label', '匿名對話'); $('bMode').title = off ? '離開匿名，回到原本的對話' : `匿名對話：沒有工具，不讀電腦的記憶${prefs.keepPrivate ? '' : '，問答不留下來'}`;
  $('anon').hidden = !off || !doc; $('anon').children[1].textContent = stays(tab === 'log' ? null : target()) ? '匿名：沒有工具，不讀電腦的記憶' : '匿名：關掉分頁就清掉';
}
$('eff').onchange = e => remember({ effort: { ...prefs.effort, [vendor(model)]: e.target.value } });
$('perm').onchange = e => remember({ [vendor(model) + 'Ask']: e.target.value });
/** Without any of the three nothing can be asked: the start page says what to do, and the panel leads to the same in the settings. */
let none = false;
function ready() {
  const was = none; none = nobody(plans); $('ready').hidden = !none; if (none) $('ready').innerHTML = card(plans);
  if (was && !none) toast(`連上了，現在可以用 ${Object.keys(WHO).filter(v => plans[v]?.ok).map(v => WHO[v]).join('、')} 回答。`);
}
$('ready').onclick = async e => { const b = e.target.closest('[data-check]'); if (b) { b.disabled = true; b.textContent = '檢查中…'; return status(); } press(e, toast); };
let looked = 0; addEventListener('focus', () => { if (none && underWay() && Date.now() - looked > 3000) { looked = Date.now(); status(); } });
function warn() {
  const v = plans[vendor(model)], all = nobody(plans); $('warn').hidden = v?.ok !== false; if (v?.ok !== false) return;
  $('warn').textContent = all ? '還沒連上任何一個 AI。' : v.message; if (all) { const b = document.createElement('button'); b.type = 'button'; b.className = 'ln'; b.textContent = '看怎麼做'; b.onclick = () => settings.open('model'); $('warn').append(b); }
}
$('mdl').onchange = e => {
  if (!e.target.value) { e.target.value = model; return settings.open('model'); }
  model = e.target.value; remember({ model }); warn(); keepScroll(panel);
};
const remember = patch => setPrefs(patch).catch(e => toast('設定沒有存下來：' + e.message));

/* ---------- open a file ---------- */
const PICK = { types: [{ description: 'PDF 或圖片', accept: { 'application/pdf': ['.pdf'], 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/webp': ['.webp'] } }] };
/** The system's file dialog. With a handle the file can be opened again later from the list. */
async function pick() {
  $('openm').hidden = true;
  if (host) { const f = await host.pick(); return f.handle ? open(await f.handle.getFile(), f.handle, f.path) : f.missing ? toast('打不開這種檔案。請選 PDF，或 PNG、JPEG、WebP 圖片。') : undefined; }
  if (!window.showOpenFilePicker) return $('file').click();
  let h; try { [h] = await showOpenFilePicker(PICK); } catch (e) { if (e.name !== 'AbortError') $('file').click(); return; }
  open(await h.getFile(), h);
}
/** A file by its place, also when its drive has another letter by now. */
async function fileAt(path) {
  let f = await host.file(path); if (f.handle || f.elsewhere) return { ...f, path };
  const r = await api('place', { path }).catch(() => null); if (r?.path && r.path !== path) { path = r.path; f = await host.file(path); } return { ...f, path };
}
async function reopen(o, ask = true) {
  $('openm').hidden = true; if (doc?.sha256 === o.sha) return startPage(false); if (o.lesson) return openLes(o.lesson.id, o.lesson.kind);
  const fail = m => toast(m, o.gone ? '從工作區拿掉' : '從清單拿掉', o.gone || (async () => { await files.drop(o.sha); start(); }));
  if (host && o.path) {
    const f = await fileAt(o.path); if (f.elsewhere) return; if (!f.handle) return fail('找不到這個檔案，可能搬走或改名了。');
    return open(await f.handle.getFile(), f.handle, f.path);
  }
  if (await files.allowed(o, ask) !== 'granted') return ask ? toast('瀏覽器沒有允許讀這個檔案。') : undefined;
  let f; try { f = await o.handle.getFile(); } catch { return fail('找不到這個檔案，可能搬走或改名了。'); }
  return open(f, o.handle);
}
const shown = () => host?.tell({ do: 'now', path: doc?.path || null });
/** Something still needs this file: a question that is being answered, or one that waits behind it. */
const working = d => [...jobs].some(j => j.d === d || j.t.wait?.some(w => w.d === d));
/** Is this the open file, or another edition of the open lesson? A conversation belongs to the whole lesson. */
const mine = d => !!doc && (doc === d || (!stale && d.kind === 'lesson' && doc.kind === 'lesson' && doc.id === d.id));
let opening = 0;
async function open(file, handle, path = '') {
  if (!file) return;
  const my = ++opening, say = m => { $('emsg').textContent = m; $('emsg').hidden = !m; };
  const fail = m => { say(doc ? '' : m); if (doc) toast(m); shown(); };
  if (!doc) say('打開中…');
  let next;
  try { next = await openFile(file, limits); }
  catch (e) { console.warn(e); return fail(e instanceof DocError ? e.message : '這個檔案打不開。'); }
  if (my !== opening) return next.close();
  if (doc?.sha256 === next.sha256) { startPage(false); next.close(); doc.name = next.name; doc.handle = handle || doc.handle; doc.path = path || doc.path; $('where').textContent = doc.name; $('where').title = doc.path || doc.name; title(); shown(); files.keep(doc.sha256, doc.name, doc.pages, handle, doc.path, undefined, true, mode === 'private'); return toast('這個檔案已經開著。'); }
  return enter(next, my, fail, { handle, path });
}
/** Opens an edition of a lesson. `facts`: what was being read in another edition, to go on at the same subject. */
async function openLes(id, kind, { facts, at } = {}) {
  $('openm').hidden = true; const my = ++opening, fail = m => { if (doc) toast(m); else { $('emsg').textContent = m; $('emsg').hidden = false; } }; let next;
  try { next = await openLesson(id, { kind, lang: LS.get('lang', 'zh'), notes: LS.get('notes', true), off: prefs.lessonOff }); } catch (e) { console.warn(e); return fail(e instanceof ApiError ? e.message : '這份教材排不出來。'); }
  if (my !== opening) return next.close(); if (doc?.sha256 === next.sha256) { startPage(false); return next.close(); }
  const b = facts?.length && next.withFacts(facts), to = b && next.find(b); await enter(next, my, fail, { at: at || (facts && !to ? { n: 1 } : to && { n: to.n, y: next.set.kind === 'slides' ? 0 : to.y - 0.03 }) }); if (doc === next) LS.put('ed', id, next.set.kind);
}
const zoomKey = () => (doc.kind === 'lesson' ? 'zoom.' + doc.set.kind : 'zoom');
/** A document that has been read takes the place of the one that is open. */
async function enter(next, my, fail, { handle, path = '', at: goal } = {}) {
  let saved; const say = () => { $('emsg').hidden = true; }, was = held.get(next.sha256);
  if (!was) { try { saved = (await api('doc', { sha256: next.sha256, ...(next.kind === 'lesson' && { lesson: next.id }) })).doc; } catch (e) { next.close(); return fail(e.message); } }
  if (my !== opening) return next.close();
  peek.close(); closePop(); if (nag()) { if ($('dlg').open && !save.busy) { next.close(); return toast('先關掉目前的視窗，再開別的檔案。'); } if (await ask4pdf('switch') === 'cancel') return next.close(); }
  if (my !== opening) return next.close();
  const turned = mine(next), kin = turned ? { rec, chat } : !stale && next.kind === 'lesson' && [...held.values()].find(h => h.doc.kind === 'lesson' && h.doc.id === next.id); // another edition of the same lesson
  leave(); say(); named = home = null;
  if (was) { next.close(); held.delete(next.sha256); ({ doc, rec, cur, chat, quote, texts, keys, textsReady } = was); }
  else {
    doc = next; rec = saved || { sha256: doc.sha256, boxes: [] }; rec.chats ??= []; rec.marks ??= []; chat = cur = quote = null; texts = new Map(); keys = new Map();
    textsReady = collectTexts(doc, texts); rec.passed = stamp(rec.marks); if (doc.written && !rec.marks.length && !rec.saved) takeIn(doc, rec);
  }
  if (kin) { rec.chats = kin.rec.chats; chat = kin.chat; }
  if (!turned) { // 匿名 stays on until it is switched off; otherwise the conversation that was used last comes back
    const last = m => convs().find(c => modeOf(c) === m) || null; if (chat && modeOf(chat) !== mode) chat = null;
    chat ??= last(mode); aside = mode === 'private' ? last('normal') : null; unseen = true;
    if (boxMode(cur) && boxMode(cur) !== mode) cur = null; asideBox = null; if (was && was.mode !== mode && ofAnswer(quote)) quote = null;
  }
  if (doc.kind === 'lesson') for (const m of rec.marks) doc.spot(m);
  doc.texts = texts; doc.textsReady = textsReady; doc.handle = handle || doc.handle; doc.path = path || doc.path || ''; shown();
  mark = null; trail.length = 0; mapBack = false; ret(); find.close(); setMode(false); map.show(false); $('bMap').hidden = doc.kind === 'image'; busy(); files.keep(doc.sha256, doc.name, doc.pages, handle, doc.path, doc.kind === 'lesson' ? { id: doc.id, kind: doc.set.kind } : undefined, true, mode === 'private');
  try { sessionStorage.setItem('kgr.open', doc.sha256); } catch { } LS.set('last', doc.sha256);
  $('empty').hidden = true; $('nav').inert = $('vp').inert = $('side').inert = false; $('mark').toggleAttribute('hidden', true);
  for (const i of ['pages', 'bOpen', 'pager', 'zoom', 'bar', 'bSel', 'bPen', 'bPop', 'bFind', 'bToc', 'bAsk']) $(i).hidden = false; les.heads(); drawer(LS.get('drawer', false));
  $('pt').textContent = doc.pages; $('where').textContent = doc.name; $('where').title = doc.path || doc.name; title();
  const draft = LS.get('draft', {})[draftKey(doc)]; $('q').value = draft?.q || ''; if (!draft?.ed || draft.ed === doc.set?.kind) quote ??= draft?.quote || null;
  const at = x => x?.turns.at(-1)?.at || '', lastBox = rec.boxes.map(at).sort().at(-1) || '';
  const seen = quote || chat?.job || at(chat) > lastBox ? 'paper' : lastBox ? 'log' : doc.kind === 'image' ? 'ask' : 'paper';
  const tabTo = prefs.openTab === 'auto' ? seen : prefs.openTab; if (turned) keepScroll(() => side(!$('side').hidden)); else if (prefs.openTab === 'closed') side(false, seen); else side(true, doc.kind === 'lesson' && tabTo === 'ask' ? 'paper' : tabTo);
  grow();
  const last = goal || LS.get('pos', {})[doc.sha256] || rec.boxes.at(-1)?.page || 1;
  await view.load(doc, typeof last === 'number' ? { n: last } : last, LS.get(zoomKey(), doc.set?.kind === 'slides' ? 'page' : 'fit'));
  controls(); contents(); marksTab(); shelves.opened();
}
/** The start page over the file that is open, to pick another one; Esc or its first button goes back. */
function startPage(on, to) {
  $('openm').hidden = true; if (!doc) return; if (on) map.show(false); $('empty').hidden = !on; $('nav').inert = $('vp').inert = $('side').inert = on; if (!on) return $('vp').focus({ preventScroll: true });
  peek.close(); closePop(); setMode(false); setPen(false); $('bBack').hidden = false; $('bBack').lastElementChild.textContent = `回到 ${doc.name}`; hub.anew(); picture().finally(start); if (to) hub.to(to); $('bBack').focus();
}
/** A lesson has new content or is shown in another way: places, marks and texts are worked out again, and the reader stays at the same paragraph. */
async function relaid(patch, fresh, block) {
  const d = doc, w = view.where(), b = !(w.n === 1 && w.y < 0.01) && d.blockAt(w.n, Math.max(0, w.y)), was = b && d.find(b), size = async n => (await d.page(n)).h, off = was ? (w.y + w.n - was.y - was.n) * await size(was.n) : 0;
  closePop(); peek.close(); mark = null; if (patch.lang) LS.set('lang', patch.lang); if ('notes' in patch) LS.set('notes', patch.notes);
  await d.relay(patch, fresh); if (doc !== d) return; for (const m of rec.marks) d.spot(m);
  texts.clear(); keys.clear(); textsReady = d.textsReady = collectTexts(d, texts); find.forget(); asks.forget(); $('pt').textContent = d.pages; $('where').textContent = d.name; title(); les.heads();
  const to = block && d.find(block), same = !to && b && d.find(b), h = to || same ? await size((to || same).n) : 1;
  await view.load(d, to ? { n: to.n, y: to.y - 120 / h } : same ? { n: same.n, y: same.y + Math.max(-60, Math.min(400, off)) / h } : { n: Math.min(w.n, d.pages), y: w.y }, view.zoom);
  controls(); contents(); marksTab(); if (tab === 'paper') keepScroll(paper);
  if (to) setTimeout(() => { for (const e of $('pages').querySelectorAll(`[data-b="${CSS.escape(block)}"]`)) e.classList.add('fresh'); }, 60);
}
/** Before another file takes the place of this one. A running question goes on; its answer lands in the record of its own file. */
function leave() {
  if (!doc) return; savePlace(); picture(); saveDraft(); view.freeze(); spot = null; if (cur) cur.edit = false;
  if (working(doc)) held.set(doc.sha256, { doc, rec, cur, chat, quote, mode, texts, keys, textsReady }); else doc.close();
}
/** Page texts, read in the background: for whole-document questions, for checking citations, and for the "other pages" context of a box. */
async function collectTexts(d, into) {
  for (let n = 1; n <= Math.min(d.pages, 3000) && (doc === d || held.has(d.sha256) || !into.size); n++) {
    let s = '';
    try { const t = await (await d.page(n)).text(); s = t.has ? t.items.map(i => i.s + (i.eol ? '\n' : '')).join('') : ''; } catch { }
    into.set(n, s);
  }
  if (doc === d && tab === 'paper' && !chat?.job) keepScroll(paper);
}

/* ---------- pages ---------- */
const view = pageView($('vp'), $('pages'), {
  paint: overlay, links: drawLinks, failed: () => toast('這一頁畫不出來。'),
  moved(turned) { scrolled(); peek.close(); if (turned) controls(); clearTimeout(placeTimer); placeTimer = setTimeout(savePlace, 250); const t = trail.at(-1), w = view.where(); if (t && w.n === t.n && Math.abs(w.y - t.y) < 0.12) { trail.pop(); ret(); } },
}, pageLook());
let placeTimer = 0;
/** The page that is being read, for the start page. Nothing is kept of a file that cannot be opened from there, nor while 匿名 is on. */
let picTimer = 0, taken = ''; const picSoon = ms => { clearTimeout(picTimer); picTimer = setTimeout(picture, ms); };
async function picture() {
  clearTimeout(picTimer); const d = doc, n = view.page, p = view.live.get(n), r = rec; if (!d || view.doc !== d || !d.handle || d.kind === 'lesson' || mode === 'private') return;
  const kept = { boxes: r.boxes.filter(b => !b.unsaved && boxMode(b) === 'normal'), marks: r.marks }, key = [d.sha256, n, kept.boxes.length, kept.marks.length].join(); if (key === taken || !p) return; if (!p.el.dataset.ready) return picSoon(600);
  taken = key; await pics.take(d, n, kept, p.el.querySelector('canvas')).catch(e => { taken = ''; console.warn(e); });
}
const savePlace = () => { clearTimeout(placeTimer); const w = doc && view.doc === doc && view.where(); if (w) inToc(); if (w) { LS.put('pos', doc.sha256, { n: w.n, y: +w.y.toFixed(4) }); picSoon(1200); } };
const page = () => view.page;
/** Everything in the top bar that depends on the page and the zoom. */
function controls() {
  const n = page(), z = view.zoom; $('zVal').textContent = Math.round(view.scale * 100) + '%';
  const [i, t] = z === 'fit' ? ['whole', '看整頁'] : ['width', '符合頁寬（0）']; $('zFit').innerHTML = icon(i); $('zFit').title = t; $('zFit').setAttribute('aria-label', t);
  if (document.activeElement !== $('pn')) $('pn').value = n; $('bar').firstChild.style.width = view.last / doc.pages * 100 + '%'; $('pv').disabled = !view.more(-1); $('nx').disabled = !view.more(1);
  const d = doc; d.page(n).then(p => p.text()).then(x => { if (doc === d && page() === n) $('noText').hidden = x.has; }, () => { }); inToc();
}
const go = n => { view.back({ n: Math.max(1, Math.min(doc.pages, n)) }); controls(); }, turn = d => { view.turn(d); controls(); };

/* places to come back to */
const trail = []; let mapBack = false; // the reader came from the mind map
async function jump(fn) {
  map.show(false); const from = view.where(); await fn(); const to = view.where(); if (!from || !to) return;
  if (Math.abs(to.n + to.y - from.n - from.y) > 0.3) { if (!trail.length || Math.abs(trail.at(-1).n + trail.at(-1).y - from.n - from.y) > 0.05) trail.push(from); if (trail.length > 30) trail.shift(); ret(); }
}
let home = null; // the lesson a source was opened from
function ret() { const t = trail.at(-1); $('ret').hidden = !t && !home && !mapBack; if (mapBack) { $('ret').innerHTML = `${icon('back')}回到心智圖`; $('ret').title = '回到心智圖（Alt ←）'; return; } if (!t && home) { $('ret').innerHTML = `${icon('back')}回到${isLes() && doc.id === home.id ? NAMES[home.kind] : '教材'}`; $('ret').title = '回到剛才讀的地方（Alt ←）'; } if (t) { $('ret').innerHTML = `${icon('back')}回到第 ${t.n} 頁`; $('ret').title = '回到剛才的位置（Alt ←）'; } }
function goBack() { if (mapBack) return map.show(true); const t = trail.pop(); if (!t) return void (home && openLes(home.id, home.kind, { at: home.at })); view.back(t); controls(); ret(); }
$('ret').onclick = goBack;

const STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
function setZoom(z, x, y) { if (!doc) return; view.setZoom(z, x, y); LS.set(zoomKey(), z); controls(); }
const zoomBy = d => setZoom(d > 0 ? STEPS.find(s => s > view.scale + 0.01) || 4 : [...STEPS].reverse().find(s => s < view.scale - 0.01) || 0.5);

async function drawLinks(n, p) {
  const list = await p.pg.links(); if (!list.length || view.live.get(n) !== p) return;
  p.an.innerHTML = list.map((l, i) => { const v = p.pg.toView(l.rect, 1), at = `left:${v.x / p.pg.w * 100}%;top:${v.y / p.pg.h * 100}%;width:${v.w / p.pg.w * 100}%;height:${v.h / p.pg.h * 100}%`; return l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" draggable="false" title="${esc(l.url)}" style="${at}"></a>` : `<a href="#" draggable="false" data-l="${i}" aria-label="跳到文件裡的位置" style="${at}"></a>`; }).join('');
  p.an.onclick = async e => { const a = e.target.closest('[data-l]'); if (!a) return; e.preventDefault(); follow(await doc.place(list[+a.dataset.l].dest)); };
}
/** Go where a link or an outline entry leads. */
function follow(to) {
  peek.close();
  if (!to?.page) return toast('這個連結沒有寫要去哪裡。');
  return jump(async () => { if (to.y == null) return go(to.page); const p = await doc.page(to.page); await view.show(to.page, [0, to.y, 1, to.y + 1], 'top'); controls(); return p; });
}

/* a look at what is named, without going there */
const refsOf = d => (d.refs ??= makeRefs(d));
const peek = setupPeek($('peek'), { doc: () => doc, go: p => jump(() => view.show(p.page, p.rect)).then(controls) });
const quiet = () => !prefs.peek || drag || penMode || selMode || pop || !doc;
let named = null, lookAt = 0; // the [12] or Fig. 3 under the mouse: {p, m}
function overName(p, m) {
  if (named?.m === m) return; named?.p.an.querySelector('.rf')?.remove(); named = m && { p, m }; $('pages').classList.toggle('onref', !!m); if (!m) return;
  const v = p.pg.toView(m.rects[0], 1), i = document.createElement('i'); i.className = 'rf'; i.style.cssText = `left:${v.x / p.pg.w * 100}%;top:${v.y / p.pg.h * 100}%;width:${v.w / p.pg.w * 100}%;height:${v.h / p.pg.h * 100}%`; p.an.append(i);
}
$('pages').addEventListener('pointermove', async e => {
  if (e.buttons || Date.now() - lookAt < 50) return; lookAt = Date.now(); if (quiet()) { overName(); return peek.out(); }
  if (doc.kind === 'lesson') { if (les.over(e)) return; const k = markAt(e); return k?.note ? peek.over('n' + k.id + k.note, { left: e.clientX - 1, right: e.clientX + 1, top: e.clientY - 10, bottom: e.clientY + 10 }, async () => ({ text: k.note })) : peek.out(); }
  const d = doc, p = view.at(e.target), a = e.target.closest('.an a'); if (a?.dataset.l) { overName(); const l = (await p.pg.links())[+a.dataset.l]; return doc === d && a.matches(':hover') ? peek.over('l' + p.n + ' ' + a.dataset.l, a.getBoundingClientRect(), async () => refsOf(d).link(l.dest, lettersIn(await p.pg.exact(), [l.rect]))) : undefined; }
  if (a || !p?.pg || d.kind !== 'pdf') { overName(); return peek.out(); }
  const [x, y] = local(e, p), s = view.scaleOf(p.n), my = lookAt, list = p.names ??= await refsOf(d).mentions(p.n); if (doc !== d || my !== lookAt || !p.el.isConnected) return;
  const m = list.find(m => m.rects.some(r => { const v = p.pg.toView(r, s); return x >= v.x - 1 && x <= v.x + v.w + 1 && y >= v.y - 1 && y <= v.y + v.h + 1; })); overName(p, m); if (!m) { const k = markAt(e); return k?.note ? peek.over('n' + k.id + k.note, { left: e.clientX - 1, right: e.clientX + 1, top: e.clientY - 10, bottom: e.clientY + 10 }, async () => ({ text: k.note })) : peek.out(); }
  const v = p.pg.toView(m.rects[0], s), o = p.el.getBoundingClientRect(); peek.over('m' + m.key, { left: o.left + v.x, right: o.left + v.x + v.w, top: o.top + v.y, bottom: o.top + v.y + v.h }, () => refsOf(d).show(m));
});
$('pages').addEventListener('click', e => { if (getSelection().isCollapsed || e.target.closest('button')) les.click(e); });
$('pages').addEventListener('click', e => { // again and again: one after the other of those that were asked here
  const ids = e.target.closest('.qm')?.dataset.qs.split(' '); if (!ids) return; const id = ids[(ids.indexOf(e.target.closest('.qm').dataset.now) + 1) % ids.length], c = convs().find(x => x.turns.some(t => t.id === id)); if (!c) return;
  const t = c.turns.find(x => x.id === id), n = t.quote.page; openTurn(c, id); placeOf({ exact: async () => (await doc.page(n)).exact() }, t.quote.text).then(rects => { mark = { page: n, rects }; drawBoxes(n); $('pages').querySelector(`.qm[data-qs="${CSS.escape(ids.join(' '))}"]`)?.setAttribute('data-now', id); });
});
$('pages').addEventListener('pointerleave', () => { lookAt = 0; overName(); peek.out(); });
$('pages').addEventListener('click', async e => { // a plain click on the name goes there, like a link
  const m = named?.m, d = doc; if (!m || quiet() || !getSelection().isCollapsed || e.target.closest('.an a,.bx,.qm') || markAt(e)) return; const w = await refsOf(d).show(m); if (doc === d) { peek.close(); await jump(() => view.show(w.parts[0].page, w.parts[0].rect)); controls(); }
});
for (const k of ['plog', 'log', 'pLog', 'map']) { $(k).addEventListener('pointerover', e => { const c = e.target.closest('.ct[data-p]:not([data-ed])'), d = doc; if (c && prefs.peek && d) peek.over('c' + c.dataset.p + c.dataset.q, c.getBoundingClientRect(), async () => (d.kind === 'lesson' ? { text: d.said(+c.dataset.p, c.dataset.q) } : refsOf(d).quote(+c.dataset.p, c.dataset.q))); }); $(k).addEventListener('pointerout', e => { if (e.target.closest('.ct[data-p]')) peek.out(); }); }

/* ---------- on top of a page: coloured marks, the quoted place, search hits, frames ---------- */
const HANDLES = ['nw', 'ne', 'sw', 'se'].map(h => `<i class="${h}" data-h="${h}"></i>`).join('');
function overlay(n, p) {
  const s = view.scaleOf(n), u = (rects, cls) => rects.map(q => { const v = p.pg.toView(q, s); return `<u class="${cls}" style="left:${v.x - 1}px;top:${v.y - 1}px;width:${v.w + 2}px;height:${v.h + 2}px"></u>`; }).join('');
  p.hl.innerHTML = rec.marks.filter(m => m.page === n).map(m => markHtml(m, p.pg, s)).join('') + (find.on ? find.on_page(n).map(h => u(strips(h.rects), h.now ? 'fd now' : 'fd')).join('') : '') + (mark?.page === n ? u(strips(mark.rects), 'src') : '');
  const frame = (rect, cls, inner = '', more = '') => { const v = p.pg.toView(rect, s); return `<div class="bx ${cls}" style="left:${v.x}px;top:${v.y}px;width:${v.w}px;height:${v.h}px;${more}">${inner}</div>`; };
  p.ov.innerHTML = (cur?.edit && cur.page === n ? frame(cur.rect, 'draft', HANDLES) : '') + (spot?.page === n ? frame(spot.rect, 'spot', '', `animation-delay:${spot.t0 - Date.now()}ms`) : '') + (prefs.askMarks === false ? '' : asks.html(n, p.pg, s)) + (drag?.k === 'pen' && drag.on && drag.p.n === n ? `<div class="strip c-${prefs.pen}" style="left:${drag.v.x}px;top:${drag.v.y}px;width:${drag.v.w}px;height:${drag.v.h}px"></div>` : '');
}
const drawBoxes = n => view.repaint(n);
/** The questions about words of one page, in the edition that is open. */
const asks = setupAsks({ doc: () => doc, repaint: n => { if (doc) drawBoxes(n); }, list: n => convs().flatMap(c => c.turns.filter(t => t.quote?.page === n && (!isLes() || (t.ed || c.ed) === doc.set.kind)).map(t => ({ id: t.id, text: t.quote.text, question: t.question }))) });
/** A frame is on the page only while it is being drawn or adjusted. After that the crop in the conversation stands for it. */
function unframe(b = cur) { if (!b?.edit) return; b.edit = false; drawBoxes(b.page); if (b === cur && tab === 'ask') keepScroll(boxPanel); }
/** Shows for a moment where on the page a crop came from. */
let spot = null;
async function glimpse(b) {
  const d = doc; await jump(() => view.show(b.page, b.rect, 'nearest')); if (doc !== d) return; controls(); if (b.edit) return;
  const my = spot = { page: b.page, rect: b.rect, t0: Date.now() }; drawBoxes(b.page); setTimeout(() => { if (spot === my) { spot = null; if (doc === d) drawBoxes(b.page); } }, 1600);
}

/* tools */
function setMode(on) { if (on && doc?.kind === 'lesson') return toast('教材不用框。選字，或按圖右下角的按鈕就能問。'); if (on) setPen(false); selMode = on; $('bSel').setAttribute('aria-pressed', on); $('stage').classList.toggle('sel', on); }
function setPen(on) {
  if (on && selMode) setMode(false);
  penMode = on; $('pens').classList.remove('held'); $('bPen').setAttribute('aria-pressed', on); $('stage').classList.toggle('pen', on); $('pens').hidden = !on; if (on) { pens(); closePop(); }
}
function pens() {
  $('pens').innerHTML = `${dots(prefs.pen)}<button type="button" data-pen="">${icon('check')}完成</button>`; $('stage').dataset.pen = prefs.pen;
}
$('pens').onclick = e => { const b = e.target.closest('[data-pen]'); if (!b) return; if (!b.dataset.pen) return setPen(false); setColor(b.dataset.pen); };
function setColor(k) { remember({ pen: k }); $('stage').dataset.pen = k; if (penMode) pens(); }
let popHold = false; // S is down: the toolbar comes up for what is selected meanwhile
const looks = () => { $('bPop').setAttribute('aria-pressed', prefs.selTool || popHold); };
function setPop(on) { popHold = false; remember({ selTool: on }); toast(on ? '選字後會跳出工具列，再按一下 S 關掉。' : '選字不會再跳工具列，要用時按 S。'); }
const spring = springKeys({
  KeyB: { on: () => selMode, set: setMode, hold: setMode },
  KeyH: { on: () => penMode, set: setPen, hold: on => { setPen(on); $('pens').classList.toggle('held', on); }, tap: () => { const s = pageSelection(view, $('pages'), true); if (s && inSight(s)) { paintText(s); return true; } return false; } },
  KeyS: { on: () => prefs.selTool, set: setPop, hold: on => { popHold = on; looks(); }, down: () => showSelection() },
});

let drag = null;
const local = (e, p) => { const r = p.el.getBoundingClientRect(), c = (v, m) => Math.max(0, Math.min(m, v)); return [c(e.clientX - r.left, r.width), c(e.clientY - r.top, r.height)]; };
$('pages').addEventListener('mousedown', e => { if (drag) e.preventDefault(); }); // drawing must not select text
/** The letter next to a point that is not quite on one: just before a line, just after it, or between two words. */
function caretBy(e) {
  for (const d of [0, 3, -3, 6, -6, 9, -9]) {
    const span = document.elementFromPoint(e.clientX + d, e.clientY)?.closest('.textLayer span'), t = span && document.createTreeWalker(span, NodeFilter.SHOW_TEXT).nextNode(); if (!t) continue;
    const c = d ? null : document.caretPositionFromPoint(e.clientX, e.clientY); return c && span.contains(c.offsetNode) ? { node: c.offsetNode, at: c.offset } : { node: t, at: d < 0 ? t.length : 0 };
  } return null;
}
$('pages').addEventListener('pointerdown', e => {
  const p = view.at(e.target), text = doc?.kind === 'lesson'; if (p) view.touch(p.n); if (e.button || !p?.pg || e.target.closest('.qm') || (e.target.closest('.an a') && !selMode && !e.shiftKey) || (text && e.target.closest('.x,.plot,button,input,a,label'))) return;
  const [x, y] = local(e, p), s = view.scaleOf(p.n), h = e.target.dataset.h, onDraft = !!e.target.closest('.bx'); spring.begin(); if (!onDraft && !selMode && !e.shiftKey) unframe();
  if (h) { const v = p.pg.toView(cur.rect, s); drag = { k: 'size', ax: h.includes('w') ? v.x + v.w : v.x, ay: h.includes('n') ? v.y + v.h : v.y, old: cur.rect }; }
  else if (onDraft) { const v = p.pg.toView(cur.rect, s); drag = { k: 'move', dx: x - v.x, dy: y - v.y, v, old: cur.rect }; }
  else if ((selMode || e.shiftKey) && !text) drag = { k: 'new', ax: x, ay: y, old: cur };
  else if (penMode && !text && !e.target.closest('.textLayer span,a')) { const from = caretBy(e); drag = from ? { k: 'text', from } : { k: 'pen', ax: x, ay: y }; } // on text the browser's own selection draws the line
  else {
    getSelection().removeAllRanges(); // a press on selected text would drag that text instead of selecting anew
    for (const q of view.live.values()) q.tl.firstChild?.classList.add('selecting');
    return;
  }
  drag.p = p; drag.s = s; getSelection().removeAllRanges(); closePop(); e.preventDefault(); $('pages').setPointerCapture(e.pointerId); $('vp').focus({ preventScroll: true });
});
$('pages').addEventListener('pointermove', e => {
  if (!drag) return; if (drag.k === 'text') { const f = drag.from, c = caretBy(e); if (c && f.node.isConnected) getSelection().setBaseAndExtent(f.node, f.at, c.node, c.at); return; }
  const p = drag.p, [x, y] = local(e, p); let v;
  if (drag.k === 'move') {
    const { w, h } = drag.v, W = p.el.clientWidth, H = p.el.clientHeight;
    v = { x: Math.max(0, Math.min(W - w, x - drag.dx)), y: Math.max(0, Math.min(H - h, y - drag.dy)), w, h };
  } else {
    v = { x: Math.min(x, drag.ax), y: Math.min(y, drag.ay), w: Math.abs(x - drag.ax), h: Math.abs(y - drag.ay) };
    if ((drag.k === 'new' || drag.k === 'pen') && !drag.on) { if (v.w < 5 && v.h < 5) return; drag.on = true; if (drag.k === 'new') { const o = cur; cur = { id: uid(), page: p.n, draft: true, edit: true, turns: [] }; if (o?.edit && o.page !== p.n) drawBoxes(o.page); } }
  }
  if (drag.k === 'pen') drag.v = v; else cur.rect = p.pg.toDoc(v, drag.s);
  drawBoxes(p.n);
});
function endDrag(cancel) {
  const d = drag; drag = null; if (!d) return; if (d.k === 'text') return void (cancel && getSelection().removeAllRanges()); // the selection is painted like any other
  if (d.k === 'pen') { drawBoxes(d.p.n); if (d.on && !cancel) paintArea(d); return; }
  const undo = () => { if (d.k === 'new') cur = d.old; else cur.rect = d.old; drawBoxes(); };
  if (cancel) return undo();
  if (d.k === 'new' && !d.on) return;
  const v = d.p.pg.toView(cur.rect, d.s);
  if (v.w < 8 || v.h < 8) { undo(); return toast('框太小了，再拖大一點。'); }
  if (d.k === 'new') setMode(false);
  if (d.k === 'new' || cur.rect.some((x, i) => Math.abs(x - d.old[i]) > 0.01)) capture(cur);
}
$('pages').addEventListener('pointerup', () => { const did = drag?.k; if (did) { endDrag(false); spring.end(); } });
$('pages').addEventListener('pointercancel', () => { endDrag(true); spring.end(); });

/** Re-render the crop from the source file and show the box in the panel. */
async function capture(b) {
  if (b.cropUrl) URL.revokeObjectURL(b.cropUrl);
  b.cropUrl = b.crop = null; b.err = null;
  const mine = b.ready = (async () => {
    const p = await doc.page(b.page), [c, t] = await Promise.all([p.crop(b.rect), p.exact()]);
    return () => { b.crop = c; b.cropUrl = URL.createObjectURL(c.blob); b.noTextLayer = !t.has; b.ctx = boxContext(t, b.rect); };
  })();
  if (cur === b) { drawBoxes(b.page); side(true, 'ask'); }
  try { const apply = await mine; if (b.ready === mine) apply(); }
  catch (e) { console.warn(e); toast('裁切圖產生失敗，請重框一次。'); }
  if (cur === b) panel();
}
function setCur(b) { cur = b; if (doc) drawBoxes(); panel(); }
async function openBox(id) {
  const b = rec.boxes.find(x => x.id === id), d = doc; if (!b) return;
  unframe(); turnTo(boxMode(b) || mode); setCur(b); side(true, 'ask'); glimpse(b);
  if (!b.cropUrl) { b.cropUrl = await cropImage(d.sha256, b.id); if (cur === b) panel(); }
}

/* ---------- highlighter ---------- */
const undos = []; // what Ctrl+Z takes back, last one first
const did = (text, fn) => { undos.push(fn); if (undos.length > 50) undos.shift(); if (text) toast(text, '復原', () => { undos.splice(undos.indexOf(fn), 1); fn(); }); };
const docInfo = d => ({ sha256: d.sha256, name: d.name, size: d.size, kind: d.kind, pages: d.pages, ...(d.kind === 'lesson' && { lesson: d.id }) });
const saveMark = (d, m) => api('mark', { doc: docInfo(d), mark: m }).catch(e => toast('畫線沒有存下來：' + e.message));
const dropMark = (d, r, m) => { r.marks = r.marks.filter(x => x.id !== m.id); return api('delete', { kind: 'mark', sha: d.sha256, id: m.id }).catch(e => { if (e.code !== 'gone') toast(e.message); }); };
const marksChanged = n => { drawBoxes(n); marksTab(); };
/** New strips replace the ones they cover. */
function addMarks(list) {
  const d = doc, r = rec, gone = r.marks.filter(m => list.some(x => covered(m, x))); if (!list.length) return;
  for (const g of gone) if (g.note) { const x = list.find(x => covered(g, x)); x.note = [x.note, g.note].filter(Boolean).join('\n'); } // painting over a mark keeps what was written on it
  for (const m of gone) dropMark(d, r, m); for (const m of list) { r.marks.push(m); saveMark(d, m); } marksChanged();
  did('', () => { for (const m of list) dropMark(d, r, m); for (const m of gone) { r.marks.push(m); saveMark(d, m); } if (doc === d) marksChanged(); });
}
function paintText(sel) { addMarks(fromSelection(sel, prefs.pen, uid, n => view.scaleOf(n))); getSelection().removeAllRanges(); closePop(); }
/** A drawn rectangle colours the text lines in it; where there is no text (a figure, a scan) the rectangle itself. */
async function paintArea({ p, s, v }) {
  const rect = p.pg.toDoc(v, s), t = await p.pg.exact(), stroke = t.has && v.h < 14 && strokeIn(t, rect), l = stroke && stroke.rects.length ? stroke : t.has ? linesIn(t, rect) : { rects: [] };
  if (!l.rects.length && (v.w < 6 || v.h < 4)) return;
  addMarks([{ id: uid(), page: p.n, color: prefs.pen, text: l.rects.length ? l.text.replace(/\s+/g, ' ').slice(0, 6000) : '', rects: l.rects.length ? strips(l.rects).slice(0, 400) : [rect] }]);
}
/* the highlights in the PDF file itself */
const save = setupSave($('dlg'), { now: () => ({ doc, rec }), toast, done: (d, r, s) => { r.saved = s; api('saved', { doc: docInfo(d), saved: s }).catch(e => toast(e.message)); if (doc === d) marksTab(); } });
const unsaved = () => doc?.kind === 'pdf' && (rec.marks.length > 0 || !!rec.saved) && stamp(rec.marks) !== rec.saved?.sig;
/** Ask before the file is closed? Only when something changed since it was opened or since the last time the answer was "not now". */
const nag = () => prefs.askSave && unsaved() && stamp(rec.marks) !== rec.passed;
async function ask4pdf(why) { const r = rec, sig = stamp(r.marks), a = await save.ask(why); if (a === 'later') r.passed = sig; return a; }
function savePdf() {
  if (doc.kind !== 'pdf') return toast(doc.kind === 'lesson' ? '教材的畫線和註記會自動留著，不用存。' : '圖片檔不能存畫線，畫線會留在閱讀器裡。');
  if (!rec.marks.length && !rec.saved) return toast('還沒有畫線可以存。'); ask4pdf('key');
}
/** Highlights that are in the file but not in this computer's records: it was written on another one. */
async function takeIn(d, r) {
  try {
    const list = []; for (const m of await d.written()) { const t = await (await d.page(m.page)).exact(); list.push({ id: uid(), ...m, text: lettersIn(t, m.rects).slice(0, 6000) }); }
    if (!list.length || r.marks.length || r.saved) return; r.marks.push(...list); for (const m of list) saveMark(d, m);
    r.saved = { sig: stamp(r.marks), name: d.name }; api('saved', { doc: docInfo(d), saved: r.saved }).catch(() => { }); if (doc === d) marksChanged();
  } catch (e) { console.warn(e); }
}
/** The mark under the pointer. The text lies above the colours, so the place is compared, not the element. */
function markAt(e) {
  const p = view.at(e.target); if (!p?.pg || !rec) return null; const [x, y] = local(e, p), s = view.scaleOf(p.n);
  return [...rec.marks].reverse().find(m => m.page === p.n && m.rects.some(r => { const v = p.pg.toView(r, s); return x >= v.x - 1 && x <= v.x + v.w + 1 && y >= v.y - 1 && y <= v.y + v.h + 1; })) || null;
}
let hoverAt = 0;
$('pages').addEventListener('pointermove', e => { if (drag || e.buttons || !rec?.marks.length || Date.now() - hoverAt < 60) return; hoverAt = Date.now(); $('pages').classList.toggle('onmark', !!markAt(e)); });
function editMark(m, patch) {
  const d = doc, r = rec, old = { note: undefined, ...m };
  if (patch) { Object.assign(m, patch); saveMark(d, m); did('', () => { const x = r.marks.find(z => z.id === m.id); if (x) { Object.assign(x, old); saveMark(d, x); if (doc === d) marksChanged(); } }); }
  else { dropMark(d, r, m); did('已刪掉這條畫線。', () => { r.marks.push(old); saveMark(d, old); if (doc === d) marksChanged(); }); }
  marksChanged(m.page);
}

/* ---------- selected text and its little toolbar ---------- */
let pop = null; // {kind: page | answer | mark, …}
const closePop = () => { if (!pop) return; const p = pop, v = p.kind === 'note' && $('selpop').querySelector('textarea').value.trim(); pop = null; $('selpop').hidden = true; if (p.kind === 'note' && v !== (p.mark.note || '') && rec.marks.includes(p.mark)) editMark(p.mark, { note: v || undefined }); };
/** Writing a note on a mark. It is kept however the little window closes. */
function writeNote(m, r) {
  if (noNotes) { closePop(); told = false; return restart(); }
  showPop({ kind: 'note', mark: m }, r); const t = $('selpop').querySelector('textarea'), fit = () => { t.style.height = 'auto'; t.style.height = Math.min(220, t.scrollHeight + 2) + 'px'; }; fit(); t.oninput = fit; t.focus(); t.setSelectionRange(t.value.length, t.value.length);
  t.onkeydown = e => { if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); e.stopPropagation(); closePop(); } };
}
/** Closes the toolbar once its place has really moved. The event of an earlier scroll can arrive just after it opened. */
const places = () => [$('vp').scrollTop, $('vp').scrollLeft, $('vp').scrollHeight, $('pPaper').scrollTop, $('pAsk').scrollTop], scrolled = () => { if (pop && places().some((y, i) => Math.abs(y - pop.at[i]) > 3)) closePop(); };
const popBtn = (k, i, t) => `<button type="button" data-s="${k}">${icon(i)}${t}</button>`;
function showPop(p, r) {
  pop = { ...p, place: r, at: places() }; const e = $('selpop'); e.className = p.kind; peek.close();
  e.innerHTML = p.kind === 'note' ? `<textarea rows="2" maxlength="4000" aria-label="註記" placeholder="寫一句註記，之後在畫線清單裡看得到">${esc(p.mark.note || '')}</textarea><button type="button" class="ln" data-s="done">完成</button>`
    : p.kind === 'answer' ? popBtn('meaning', 'bulb', '這是什麼意思') + popBtn('ask', 'ask', '問這段') + popBtn('copy', 'copy', '複製')
    : p.kind === 'mark' ? `${p.mark.note ? `<p>${esc(p.mark.note)}</p>` : ''}<span class="dr">${dots(p.mark.color, 'data-c')}</span>${p.mark.text ? popBtn('ask', 'ask', '問這段') + popBtn('copy', 'copy', '複製') : ''}${popBtn('note', 'edit', p.mark.note ? '改註記' : '註記')}${popBtn('del', 'del', '刪除')}`
      : popBtn('ask', 'ask', '問這段') + popBtn('explain', 'bulb', '解釋') + (doc.kind === 'lesson' ? popBtn('rewrite', 'edit', '改寫') + popBtn('note', 'text', '註記') : popBtn('translate', 'lang', '翻譯') + popBtn('note', 'edit', '註記')) + `<span class="dr">${dots('', 'data-c')}</span>`;
  e.hidden = false; const w = e.offsetWidth, h = e.offsetHeight; let y = r.bottom + 8; if (y + h > innerHeight - 6) y = Math.max(6, r.top - h - 8);
  e.style.left = Math.max(6, Math.min(innerWidth - w - 6, (r.x ?? r.right) - w / 2)) + 'px'; e.style.top = Math.max(56, Math.min(innerHeight - h - 6, y)) + 'px';
}
/** The text of a selected part of an answer; formulas come back as LaTeX, page marks are left out. */
function answerSelection() {
  const s = getSelection(); if (!s.rangeCount || s.isCollapsed) return null; const r = s.getRangeAt(0).cloneRange(), up = n => (n.nodeType === 3 ? n.parentElement : n), a = up(r.startContainer)?.closest?.('.a'), z = up(r.endContainer)?.closest?.('.a');
  if (!a || !$('side').contains(a)) return null; if (z !== a) r.setEnd(a, a.childNodes.length);
  const k0 = up(r.startContainer).closest('.katex'), k1 = up(r.endContainer).closest('.katex'); if (k0) r.setStartBefore(k0); if (k1) r.setEndAfter(k1);
  const f = r.cloneContents(); for (const k of f.querySelectorAll('.katex')) k.replaceWith(`$${k.querySelector('annotation')?.textContent ?? k.textContent}$`); for (const x of f.querySelectorAll('.ct,button,summary')) x.remove(); for (const x of f.querySelectorAll('p,li,h4,h5,tr,div,br')) x.append('\n'); for (const x of f.querySelectorAll('td,th')) x.append(' ');
  const text = f.textContent.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 6000), v = a.closest('.pane').getBoundingClientRect(), b = [...s.getRangeAt(0).getClientRects()].filter(x => x.bottom > v.top + 4 && x.top < v.bottom - 4);
  const md = a.dataset.t && a.querySelector(':scope>.md'), own = md && md.contains(r.startContainer) && { in: a.dataset.t, at: offset(letters(md), r) };
  const last = r.endContainer.nodeType === 1 && r.endContainer.childNodes[r.endOffset - 1], eq = last?.matches?.('.katex') && [...last.querySelectorAll('.katex-html>.katex-base')].map(e => e.getBoundingClientRect()); // a formula has parts above and below each other
  return text && b.length ? { kind: 'answer', text, inBox: $('log').contains(a), r: eq?.length ? { right: eq.at(-1).right, top: Math.min(...eq.map(x => x.top)), bottom: Math.max(...eq.map(x => x.bottom)) } : b.at(-1), own } : null; // scrolled out of sight does not count
}
/** An old selection somewhere else in the file does not count. */
const inSight = s => { const v = $('vp').getBoundingClientRect(); return s.pages.some(p => p.rects.some(r => r[3] > v.top && r[1] < v.bottom)); };
const blocksOf = a => [...new Set((a || []).map(x => x.t.split('|')[0]))].slice(0, 5); // of a lesson
/** Opens the toolbar for what is selected now; false when nothing is. */
function showSelection() {
  const a = answerSelection(); if (a) { showPop(a, a.r); return true; }
  const s = doc && pageSelection(view, $('pages')); if (!s || !inSight(s)) return false;
  const v = $('vp').getBoundingClientRect(), r = s.pages.flatMap(p => p.rects).filter(x => x[3] > v.top && x[1] < v.bottom).at(-1); if (!r) return false;
  showPop({ kind: 'page', text: s.text, page: s.pages[0].n, look: blocksOf(s.pages.flatMap(p => p.a || [])) }, { right: r[2], top: r[1], bottom: r[3] }); return true;
}
/** A formula is one thing: dragging over a part of it selects all of it, even where the browser finds no letter under the mouse. */
function wholeFormulas(from, to) {
  const s = getSelection(), of = n => { const k = (n?.nodeType === 3 ? n.parentElement : n)?.closest?.('.katex'); return k?.closest('.a,.leaf') ? k : null; }, r = document.createRange();
  if (!s.rangeCount || s.isCollapsed) { const k = of(from) || (from?.closest?.('.a,.leaf') && !from.closest('input,button,select,textarea,a,summary,figure') && of(to)); if (!k) return; r.selectNode(k); }
  else { const o = s.getRangeAt(0), a = of(o.startContainer), b = of(o.endContainer); if (!a && !b) return; if (a) r.setStartBefore(a); else r.setStart(o.startContainer, o.startOffset); if (b) r.setEndAfter(b); else r.setEnd(o.endContainer, o.endOffset); }
  s.removeAllRanges(); s.addRange(r);
}
let downAt = [0, 0], downOn = null, clicks = 0;
addEventListener('mousedown', e => { clicks = e.detail; }, true);
addEventListener('pointerdown', e => { downAt = [e.clientX, e.clientY]; downOn = e.target; if (!e.target.closest?.('#selpop')) closePop(); if (!e.target.closest?.('#openm,#bOpen')) $('openm').hidden = true; if (!e.target.closest?.('#laym,#bLay')) lay.close(); if (!e.target.closest?.('#shelm,[data-more],[data-put]')) shelves.close(); if (listOn && !e.target.closest?.('#chead')) showList(false); if (!e.target.closest?.('#whym,#bWhy,#eds')) les.close(); if (e.target.closest?.('.pane')) spring.begin(); if (!e.button && !e.shiftKey && e.target.closest?.('.a') && !e.target.closest('button,a,summary,textarea')) getSelection().removeAllRanges(); });
addEventListener('pointercancel', () => { for (const p of view.live.values()) p.tl.firstChild?.classList.remove('selecting'); spring.end(); });
addEventListener('pointerup', e => {
  for (const p of view.live.values()) p.tl.firstChild?.classList.remove('selecting');
  if (e.target.closest?.('#selpop') || e.button) return;
  const onPage = !!e.target.closest?.('#pages'), still = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 4;
  setTimeout(() => { // the browser updates the selection after this event
    if (!still || clicks > 1) wholeFormulas(downOn, e.target); else if (!getSelection().isCollapsed) wholeFormulas();
    const s = doc && pageSelection(view, $('pages'), penMode), a = !s && answerSelection(), wants = prefs.selTool || popHold, pen = penMode; spring.end();
    if (s && pen) return paintText(s);
    if ((s || a) && wants) return showSelection();
    if (s && !still) { const n = LS.get('hint', 0); if (n < 3) { LS.set('hint', n + 1); toast('按 S 問這段，按 H 畫線。', '每次都跳出來', () => setPop(true)); } }
    if (onPage && still && !s && !selMode && !e.target.closest('a,.bx,.qm')) { const m = markAt(e); if (m) showPop({ kind: 'mark', mark: m, text: m.text, page: m.page, look: blocksOf(m.a) }, { x: e.clientX, top: e.clientY - 8, bottom: e.clientY + 8 }); }
  });
});
/** Copied formulas are LaTeX, not the letters and the hidden words the browser would take. */
addEventListener('copy', e => {
  const s = getSelection(); if (!s.rangeCount || s.isCollapsed || !s.getRangeAt(0).cloneContents().querySelector('.katex')) return;
  const text = answerSelection()?.text || (isLes() && pageSelection(view, $('pages'))?.text); if (text) { e.clipboardData.setData('text/plain', text); e.preventDefault(); }
});
addEventListener('blur', () => spring.lost());
for (const p of ['pPaper', 'pAsk']) $(p).addEventListener('scroll', scrolled, { passive: true });
$('selpop').onmousedown = e => { if (e.target.nodeName !== 'TEXTAREA') e.preventDefault(); }; // keep the selection
$('selpop').onclick = async e => {
  const b = e.target.closest('button'), p = pop; if (!b || !p) return; const k = b.dataset.s, c = b.dataset.c, about = p.kind === 'answer' ? { text: p.text, from: 'answer', ...(!p.inBox && p.own) } : { page: p.page, text: p.text, ...(p.look?.length && { look: p.look }) };
  if (c) { if (p.kind === 'mark') { editMark(p.mark, { color: c }); return closePop(); } setColor(c); const s = pageSelection(view, $('pages'), true); if (s) paintText(s); return closePop(); }
  if (k === 'note' && p.kind === 'mark') return writeNote(p.mark, p.place);
  if (k === 'note') { const s = pageSelection(view, $('pages'), true), l = s ? fromSelection(s, prefs.pen, uid, n => view.scaleOf(n)) : []; if (!l.length) return closePop(); addMarks(l); getSelection().removeAllRanges(); return writeNote(l.at(-1), p.place); }
  closePop(); if (k === 'done') return;
  if (k === 'del') return editMark(p.mark);
  if (k === 'copy') return copy(p.text, '已複製。');
  if (k === 'meaning') return p.inBox ? ask(cur, MEANING, '', about) : askPaper(MEANING, about);
  if (k === 'rewrite') { getSelection().removeAllRanges(); return les.rewrite(p.text, p.look || []); }
  if (k === 'explain') return askPaper(EXPLAIN, about);
  if (k === 'translate') return askPaper(TRANSLATE(), about, { use: plans.models.some(m => m.id === prefs.translateModel) ? prefs.translateModel : model, quick: true });
  if (p.inBox) { cur.quote = about; side(true, 'ask'); } else { quote = about; side(true, 'paper'); saveDraft(); }
  $('q').focus();
};
async function copy(text, ok) { try { await navigator.clipboard.writeText(text); toast(ok); } catch { toast('瀏覽器不讓網頁複製，請直接選取文字。'); } }

/* ---------- left side: outline and marks ---------- */
let toc = [], onlyColor = '', nav = LS.get('nav', 'toc');
async function contents() {
  const d = doc; toc = []; $('toc').innerHTML = '<p class="wait">讀取目錄…</p>'; const list = await d.outline(); if (doc !== d) return; toc = list;
  $('toc').innerHTML = toc.map((t, i) => `<button type="button" class="ti" data-i="${i}" style="--l:${Math.min(t.level, 5)}"${t.page || t.url ? '' : ' disabled'}><span>${esc(t.title)}</span>${t.page ? `<small>${t.page}</small>` : ''}</button>`).join('') || `<div class="nil">${icon('toc')}<h3>這份檔案沒有附目錄</h3><p>可以按 Ctrl F 在整份檔案裡找字。</p></div>`; inToc();
}
/** Marks the outline entry the reader is in: the last one that starts above the upper part of the window. */
async function inToc() {
  if ($('nav').hidden || !toc.length) return; const list = toc, n = page(), here = list.filter(t => t.page === n && t.y != null && t.at === undefined);
  if (here.length) { const p = await doc.page(n); for (const t of here) t.at = p.toView([0, t.y, 1, t.y + 1], 1).y / p.h; if (toc !== list || page() !== n) return; }
  const w = view.where(); if (!w) return; const low = w.y + Math.min($('vp').clientHeight / 3, 150) / (view.live.get(n)?.el.offsetHeight || 1e9); let on = -1; toc.forEach((t, i) => { if (t.page && (t.page < n || (t.page === n && (t.at ?? 0) <= low))) on = i; });
  for (const b of $('toc').querySelectorAll('[aria-current]')) b.removeAttribute('aria-current'); const b = $('toc').querySelector(`[data-i="${on}"]`); if (b) { b.setAttribute('aria-current', 'true'); b.scrollIntoView({ block: 'nearest' }); }
}
$('toc').onclick = e => { const t = toc[e.target.closest('[data-i]')?.dataset.i]; if (!t) return; if (t.page) follow(t); else if (t.url) window.open(t.url, '_blank', 'noopener,noreferrer'); };
function marksTab() {
  const n = rec?.marks.length || 0; $('mkn').hidden = !n; $('mkn').textContent = n; if (onlyColor && !rec.marks.some(m => m.color === onlyColor)) onlyColor = '';
  const s = rec?.saved, state = doc?.kind !== 'pdf' || (!n && !s) ? '' : `<div class="sv"><span>${unsaved() ? '還沒存進 PDF' : `已存進「${esc(s.name)}」`}</span><button type="button" class="ln" data-mk="save" title="Ctrl S">${unsaved() ? '存進 PDF' : '再存一份'}</button></div>`;
  $('mks').innerHTML = listHtml(rec?.marks || [], onlyColor, state, isLes());
}
const chosen = () => inOrder(rec.marks.filter(m => !onlyColor || m.color === onlyColor));
$('mks').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return; const { only, mk, go: id } = b.dataset;
  if (only) { onlyColor = onlyColor === only ? '' : only; return marksTab(); }
  if (mk === 'save') return savePdf();
  const list = chosen().filter(m => m.text || m.note), text = (list) => list.map(m => `- ${m.text || '圖上的一塊'}（第 ${m.page} 頁）${m.note ? `\n  我的註記：${m.note.replace(/\n/g, '\n  ')}` : ''}`).join('\n');
  if (mk && !list.length) return toast('這些畫線沒有文字。');
  if (mk === 'copy') return copy(`# ${doc.name}：畫線重點\n\n` + list.map(m => `- ${m.text || '圖上的一塊'}（p. ${m.page}，${PENS[m.color]}）${m.note ? `\n  - 註記：${m.note.replace(/\n/g, '\n    ')}` : ''}`).join('\n'), `已複製 ${list.length} 條重點。`);
  if (mk === 'ask') { quote = { from: 'marks', text: text(list).slice(0, 6000) }; side(true, 'paper'); saveDraft(); return $('q').focus(); }
  const m = rec.marks.find(x => x.id === id); if (m?.shut) return toast('這段在你收起來的內容裡。', '全部打開', () => setPrefs({ lessonOff: [] }).catch(e => toast(e.message))); if (m?.lost) return toast('教材改過，原來那段文字已經不在了。'); if (m?.away) await relaid({ lang: doc.set.lang === 'zh' ? 'en' : 'zh' });
  if (m) { await jump(() => view.show(m.page, m.rects[0])); controls(); for (const s of document.querySelectorAll(`.mk[data-m="${CSS.escape(id)}"]`)) s.classList.add('look'); }
};
function navTab(to) { nav = to; LS.set('nav', to); for (const [k, pane, btn] of [['toc', 'toc', 'nToc'], ['mk', 'mks', 'nMk'], ['ws', 'shp', 'nWs']]) { $(pane).hidden = k !== to; $(btn).setAttribute('aria-selected', k === to); } inToc(); if (to === 'ws') shelves.pane(); }
function drawer(show) { $('nav').hidden = !show; $('bToc').setAttribute('aria-expanded', show); LS.set('drawer', show); if (show) navTab(nav); }
$('bToc').onclick = () => drawer($('nav').hidden); $('nx2').onclick = () => drawer(false); $('nToc').onclick = () => navTab('toc'); $('nMk').onclick = () => navTab('mk'); $('nWs').onclick = () => navTab('ws');

/* ---------- side panel ---------- */
function side(show, to = tab) {
  if (!show || to !== 'ask') unframe(); tab = to; $('side').hidden = !show; $('bAsk').setAttribute('aria-expanded', show);
  for (const [t, pane, btn] of [['paper', 'pPaper', 'tPaper'], ['ask', 'pAsk', 'tAsk'], ['log', 'pLog', 'tLog']]) { $(pane).hidden = t !== tab; $(btn).setAttribute('aria-selected', t === tab); }
  $('ask').hidden = tab === 'log'; count(); if (show) grow();
  if (tab === 'log') { dials(); logTab(); } else panel();
  if (show && unseen && tab === 'paper') { unseen = false; follows = true; toQuestion(); }
}
const count = () => { const n = (rec?.boxes.length || 0) + convs().length; $('count').hidden = !n; $('count').textContent = n; };
const panel = () => { if (tab === 'paper') paper(); else if (tab === 'ask') boxPanel(); composer(); };
const target = () => (tab === 'paper' ? chat : cur);
/** A conversation stays in the way it was begun. Those from before there were two ways go on as 一般. */
const modeOf = c => (c.mode === 'private' ? 'private' : 'normal');
/** So does a box: its first question decides. '' while nothing was asked about it. */
const boxMode = b => { const first = b?.turns[0] || b?.job; return first ? modeOf(first) : ''; };
/** A passage picked in an answer or on the mind map: it may come from 匿名. */
const ofAnswer = q => ['answer', 'map'].includes(q?.from);
/** Whether what is asked here in 匿名 is written down all the same: by a setting, or because this one is on disk already. */
const stays = t => prefs.keepPrivate || !!(t?.turns.length && !t.unsaved);
/** The conversations about this file, the one used last first, also those whose first answer is still being written. */
const convs = () => {
  const l = [...rec?.chats || []], used = c => (c.job ? '~' : c.turns.at(-1)?.at || ''); for (const j of jobs) if (!j.t.rect && mine(j.d) && !l.includes(j.t)) l.push(j.t);
  return l.sort((a, b) => (used(a) < used(b) ? 1 : used(a) > used(b) ? -1 : 0));
};
/** 匿名 on: an empty private conversation, over the one that was open. Off: back to that one. The open box changes in the same way; one that nothing was asked about yet goes along. */
function turnTo(m) {
  if (m === mode) return; const b = cur, other = !!boxMode(b) && boxMode(b) !== m; mode = m;
  if (m === 'private') { aside = chat; chat = null; asideBox = other ? b : null; if (other) cur = null; }
  else { const same = asideBox && b?.page === asideBox.page && `${b.rect}` === `${asideBox.rect}`; chat = aside; aside = null; if (!b || other || same) cur = asideBox; asideBox = null; if (ofAnswer(quote)) quote = null; unseen = true; }
  if (cur !== b) drawBoxes(); map.draw(); if (doc) files.hush(doc.sha256, m === 'private');
}
/** Puts a conversation into the panel, at its last question. The switch for 匿名 follows it. */
function toChat(c) { turnTo(modeOf(c)); chat = c; unseen = true; side(true, 'paper'); }
const isLes = () => doc?.kind === 'lesson';
/** The input area belongs to the open tab. */
function composer() {
  const p = tab === 'paper', b = cur, t = target(), job = t?.job, can = p ? !!doc : !!b, about = p ? quote : b?.quote, m = mode, full = !!$('q').value.trim(), act = job && !full ? '停止' : job ? '排在後面' : '送出';
  $('go').innerHTML = icon(job && !full ? 'stop' : 'send') + `<span class="vh">${act}</span>`; $('go').title = act; $('go').disabled = !can; $('q').disabled = !can;
  $('q').placeholder = job ? '先寫下一題，會排在後面' : p ? (quote ? '針對這段提問' : chat?.turns.length ? (isLes() ? '繼續問' : '繼續問這篇') : isLes() ? '問這份教材' : '問這篇論文') : !b ? '先框選，再問' : b.turns.length ? '繼續追問這張圖' : '或自己輸入問題';
  const chips = !can || job ? [] : p ? (quote ? (quote.from === 'map' ? MAPASK.slice(quote.nodes.length > 1 ? 1 : 0, quote.nodes.length > 1 ? 3 : 1) : isLes() ? QUOTED : prefs.ask.quote) : chat?.turns.length ? [] : isLes() ? first(prefs.lessonOff) : prefs.ask.paper) : b.turns.length ? [] : prefs.ask.box;
  $('chips').innerHTML = chips.map(x => `<button type="button" data-p="${esc(x)}">${esc(x)}</button>`).join('');
  $('chips').classList.toggle('sep', !!(p && chat?.turns.length)); $('chips').classList.toggle('few', !!(p && !chat?.turns.length));
  $('att').hidden = !about; $('att').innerHTML = about ? `<span>${about.from === 'map' ? `心智圖：「${esc(about.names)}」` : about.page ? `第 ${about.page} 頁：` : about.from === 'marks' ? '螢光筆畫的重點：' : '回答裡的：'}${about.from === 'map' ? '' : `「${quoteHtml(about.text, isLes() || (!about.page && about.from !== 'marks'))}」`}</span><button type="button" class="sq" aria-label="不要引用這段" title="不要引用這段">${icon('close')}</button>` : '';
  $('ask').classList.toggle('priv', m === 'private');
  dials(); const level = prefs[vendor(model) + 'Ask'], free = level === 'same' && plans.codex.free;
  const sends = [...(p ? ['整份文字', prefs.pagePicture && !isLes() && '這頁的畫面'] : ['框選的圖', '相關文字']), m === 'normal' && plans.notes && prefs[p ? 'kgPaper' : 'kg'] && '找到的筆記'].filter(Boolean);
  $('nda').textContent = nobody(plans) ? '' : `${listed(sends)}會送給 ${who()}，有 NDA 的不要問。` + (m === 'private' ? (stays(t) ? '沒有工具，不讀電腦的記憶。' : '沒有工具，不讀電腦的記憶，關掉分頁就清掉。') : level === 'all' ? '它能用電腦的工具和記憶，改檔案、跑指令都不會先問你。' : free ? '你的 Codex 設定是完全存取，它動手前不會先問。' : level === 'auto' ? '它能用電腦的工具和記憶，有風險的動作才會問你。' : '它能用電腦的工具和記憶，要動手時會先問你。');
  $('nda').classList.toggle('fg', m === 'normal' && level === 'all');
}
/** With the answers about a box on screen and no other box to go back to, the same place on the page is asked about from the start. */
$('bMode').onclick = () => {
  const b = cur; if (chat?.job || boxMode(b) && b.job) toast('這段對話會繼續答完，在提問紀錄裡。');
  turnTo(mode === 'private' ? 'normal' : 'private'); if (tab === 'ask' && b && !cur) { cur = { id: uid(), page: b.page, rect: [...b.rect], draft: true, turns: [] }; capture(cur); }
  mark = null; drawBoxes(); side(true, tab === 'log' ? 'paper' : tab); $('q').focus();
};
$('anon').lastElementChild.onclick = () => $('bMode').click();
const nil = (i, title, text) => `<div class="nil">${icon(i)}<h3>${title}</h3><p>${text}</p></div>`;
const jobHtml = (t, doing) => {
  const my = t.job; if (!my) return '';
  return `<div class="u">${aboutHtml(my.about)}${esc(my.q)}</div><div class="a job"><ol class="steps"></ol><div class="md live"></div><div class="asks"></div><p class="wait"><span>${esc(label(my.model))} <span class="stage">${esc(my.stage || doing)}</span>… <span class="sec" data-t0="${my.t0}"></span></span></p></div>`;
};
const queueHtml = t => (t.wait || []).map((w, i) => `<div class="u q"><small>排隊中</small>${esc(w.q)}<button type="button" class="sq" data-w="${i}" aria-label="不要問這題了" title="不要問這題了">${icon('close')}</button></div>`).join('');
const errHtml = (t, k) => (t.err && !t.job ? `${k === 'k' ? `<div class="u">${aboutHtml(t.last?.about)}${esc(t.last?.q || '')}</div>` : ''}<div class="er" role="alert">${icon('warn')}<p>${esc(t.err)}</p><button class="ln" data-${k}="retry">重試</button></div>` : '');
function boxPanel() {
  const b = cur;
  if (!b) {
    $('cur').innerHTML = doc ? nil('frame', '框一個公式、圖或電路', '按住 B 或 Shift，在頁面上拖出一個框。送出後框會收起來，截圖留在對話裡。問過的在「提問紀錄」。') : '';
    $('log').innerHTML = '';
    return;
  }
  $('cur').innerHTML = `${b.cropUrl ? `<button type="button" class="cropf" data-c="where" title="看它在頁面的哪裡"><img class="crop" alt="框起來的圖" src="${b.cropUrl}"></button>` : `<p class="wait">${b.draft ? '裁切中…' : '載入圖…'}</p>`}
  <div class="cap"><span>第 ${b.page} 頁${b.noTextLayer ? '，此頁沒有文字層' : ''}${b.unsaved ? '，匿名、不留紀錄' : ''}</span>${b.edit || b.job ? '' : '<button data-c="again">重框</button>'}${b.draft && !b.job ? '<button data-c="drop">取消</button>' : ''}</div>`;
  $('log').innerHTML = b.turns.map(turnHtml).join('') + jobHtml(b, '正在看圖') + errHtml(b, 'c') + queueHtml(b);
  fitTex($('log')); fillJob(b);
}
const keepScroll = f => { const y = ['pAsk', 'pPaper'].map(p => $(p).scrollTop); f(); ['pAsk', 'pPaper'].forEach((p, i) => { $(p).scrollTop = y[i]; }); };
const day = at => {
  const d = new Date(at), midnight = new Date().setHours(0, 0, 0, 0), ago = Math.ceil((midnight - d) / 864e5), time = timeOf(d);
  return ago <= 0 ? `今天 ${time}` : ago === 1 ? `昨天 ${time}` : `${dayOf(d, d.getFullYear() !== new Date().getFullYear())} ${time}`;
};
const asked1 = c => c.turns[0]?.question || c.job?.q || c.last?.q || '', about1 = c => [c.turns.length && `${c.turns.length} 個問題`, c.job ? '還在回答' : c.turns.length && day(c.turns.at(-1).at)].filter(Boolean);
/** Which editions of the lesson a conversation is about. */
const editions = c => [...new Set([...c.turns.map(t => t.ed || c.ed), c.job?.d.set?.kind])].filter(Boolean).map(k => NAMES[k]).join('、');
const entry = (k, id, sign, title, facts) => `<div class="it" data-${k}="${esc(id)}"><button class="t">${sign}<span>${esc(title)}<small>${esc(facts.join('，'))}</small></span></button><button data-x class="sq" aria-label="刪除" title="刪除">${icon('del')}</button></div>`;
function logTab() {
  count();
  const list = [...rec?.boxes || []].sort((a, b) => a.page - b.page || a.createdAt.localeCompare(b.createdAt)), kept = x => (x.unsaved ? ['匿名，關掉分頁就清掉'] : []);
  const chats = convs().map(c => entry('chat', c.id, icon(modeOf(c) === 'normal' ? 'doc' : 'mask'), asked1(c), [isLes() ? editions(c) : '整篇', ...about1(c), ...kept(c)])).join('');
  $('pLog').innerHTML = chats + list.map(b => {
    const t = b.turns[0], ds = b.turns.map(x => x.dest || {});
    const facts = [`第 ${b.page} 頁`, KIND[t.answer.read.kind] || '其他', ...kept(b)];
    if (b.turns.length > 1) facts.push(`追問 ${b.turns.length - 1} 次`);
    if (ds.some(d => d.note)) facts.push('已存成筆記');
    return entry('id', b.id, `<span class="th" data-th="${esc(b.id)}">${b.cropUrl ? `<img alt="" src="${b.cropUrl}">` : ''}</span>`, t.question, facts);
  }).join('') || chats || nil('ask', '這份檔案還沒有提問紀錄', '問過的整篇問題和框選都會列在這裡，下次打開同一個檔案也還在。匿名的不會留。');
  thumbs();
}
/** The crops of the listed frames, one after the other, for as long as the list is on screen. */
async function thumbs() {
  const d = doc; for (const b of [...rec?.boxes || []]) {
    if (b.cropUrl) continue; if (doc !== d || tab !== 'log') return;
    b.cropUrl = await cropImage(d.sha256, b.id).catch(() => ''); const e = b.cropUrl && doc === d && $('pLog').querySelector(`[data-th="${CSS.escape(b.id)}"]`); if (e) e.innerHTML = `<img alt="" src="${b.cropUrl}">`;
  }
}
$('pLog').onclick = async e => {
  const it = e.target.closest('.it'); if (!it) return;
  const id = it.dataset.id, cid = it.dataset.chat, x = e.target.closest('[data-x]'), d = doc, r = rec;
  if (!x && cid) return toChat(convs().find(c => c.id === cid));
  if (!x) return openBox(id);
  const kind = cid ? 'chat' : 'box', list = cid ? 'chats' : 'boxes', key = cid || id, at = r[list].findIndex(v => v.id === key), item = r[list][at];
  if (!item || item.job) return toast('這一題還在回答，先停止再刪。'); const sha = item.sha || d.sha256;
  try { await api('delete', { kind, sha, id: key }); } catch (err) { return toast(err.message); }
  r[list].splice(at, 1); if (chat === item) chat = null; if (aside === item) aside = null; if (cur === item) cur = null; if (asideBox === item) asideBox = null; if (mine(d)) { drawBoxes(); logTab(); }
  did(cid ? '已刪除這段對話。' : '已刪除這張圖和它的問答。', async () => {
    try { await api('restore', { sha, id: key }); } catch (err) { return toast(err.message); }
    r[list].splice(at, 0, item); if (mine(d)) { drawBoxes(); if (tab === 'log') logTab(); else count(); }
  });
};

/* ---------- asking ---------- */
setInterval(() => { for (const e of document.querySelectorAll('.sec')) e.textContent = `${Math.round((Date.now() - e.dataset.t0) / 1000)} 秒`; }, 500);
const jobAt = t => (t === (tab === 'paper' ? chat : tab === 'ask' ? cur : null) ? $(tab === 'paper' ? 'plog' : 'log').querySelector('.job') : null);
/** Steps, permission questions and text so far of a running question, if it is on screen. */
function fillJob(t) {
  const my = t.job, e = my && jobAt(t); if (!e) return;
  e.querySelector('.steps').innerHTML = stepsHtml(my.steps); const asks = e.querySelector('.asks'), cards = my.asks.map(a => askHtml(a, who(my.model), vendor(my.model) !== 'codex' && prefs[vendor(my.model) + 'Ask'] === 'ask')).join(''); if (asks.kgrWas !== cards) { asks.innerHTML = cards; asks.kgrWas = cards; } // a new step must not take a button away under the mouse
  e.querySelector('.stage').textContent = my.asks.length ? '在等你允許' : my.stage; liveText(t);
}
let follows = true, liveAt = 0, liveTimer = 0;
$('pPaper').addEventListener('wheel', () => { follows = false; }, { passive: true });
/** Shows the text written so far, at most eight times a second, and keeps the question in view at the top. */
function liveText(t) {
  const my = t.job, e = my && jobAt(t), wait = 120 - (Date.now() - liveAt); if (!e) return;
  if (wait > 0) { clearTimeout(liveTimer); liveTimer = setTimeout(() => liveText(t), wait); return; }
  liveAt = Date.now(); const l = e.querySelector('.live'); l.innerHTML = t === chat ? md(my.text, citeIn(my.d.set?.kind), my.mode === 'normal') : ''; fitTex(l); toQuestion();
}
function toQuestion() {
  const job = $('plog').querySelector('.job'), id = chat?.turns.at(-1)?.id, u = job ? job.previousElementSibling : (id && $('plog').querySelector(`.u[data-u="${CSS.escape(id)}"]`)) || [...$('plog').querySelectorAll('.u:not(.q)')].at(-1), p = $('pPaper'); if (!u || !follows || tab !== 'paper') return;
  const f = u.closest('.fu'), v = p.getBoundingClientRect(), y = u.getBoundingClientRect().top - v.top;
  if (!f) p.scrollTop += y - 10 - $('chead').offsetHeight; else { if (y < 30 || y > v.height - 150) p.scrollTop += y - v.height * (job ? 0.5 : 0.25); follows = false; } // under the words it is about: what is being read stays in place
  const a = $('plog').querySelector('.job .perm:last-child'), over = a ? a.getBoundingClientRect().bottom + 8 - p.getBoundingClientRect().bottom : 0; if (over > 0) p.scrollTop += over; // its buttons must be in view
}
/** Takes one line of a running answer. */
const hear = (t, my, d) => j => {
  if (j.delta) { if (!my.text) { my.stage = '正在回答'; fillJob(t); } my.text += j.delta; liveText(t); }
  if (j.step) {
    if (j.step.said) { my.text = ''; my.steps.push(j.step); my.stage = '正在做'; }
    else { const i = my.steps.findIndex(s => s.id === j.step.id); if (i < 0) my.steps.push(j.step); else my.steps[i] = j.step; if (!j.step.ok && j.step.ok !== false) my.stage = toolNow(j.step.tool); }
    fillJob(t);
  }
  if (j.ask) {
    my.asks.push(j.ask); fillJob(t); flag('要你允許：' + d.name); const e = jobAt(t)?.querySelector('.perm');
    if (e) e.scrollIntoView({ block: 'nearest' }); else toast(`${who(my.model)} 要你允許才能繼續。`, '去看', () => goTo(d, t));
  }
  if (j.asked) { my.asks = my.asks.filter(a => a.id !== j.asked); fillJob(t); }
  if (j.chat || j.box) my.done = j;
};
$('side').addEventListener('click', async e => {
  const b = e.target.closest('[data-allow]'), w = e.target.closest('[data-w]'), l = e.target.closest('[data-level]')?.dataset.level;
  if (l) return remember({ [vendor(target()?.job?.model || model) + 'Ask']: l });
  if (w) { const t = target(); t.wait.splice(+w.dataset.w, 1); return keepScroll(panel); }
  if (!b) return; for (const x of b.parentElement.children) x.disabled = true;
  try { await api('allow', { id: b.dataset.id, answer: b.dataset.allow }); } catch (x) { toast(x.message); }
});
/** Back to a question that ran on while the reader was elsewhere. */
async function goTo(d, t) {
  if (!mine(d)) { const o = (await files.recent()).find(x => x.sha === d.sha256); if (!o) return toast(`請再打開「${d.name}」。`); await reopen(o); if (doc?.sha256 !== d.sha256) return; }
  if (!t.rect) return toChat(convs().find(x => x.id === t.id) || t);
  if (rec.boxes.some(x => x.id === t.id)) return openBox(t.id); turnTo(t.last.mode); setCur(t); side(true, 'ask');
}
/** Runs one question about a box or a conversation, then the next one in its queue. `fn(my)` does the call and returns what to do with the result.
 * A question keeps the file it was asked about (`item.d`, and its record `item.r`): another one may be open by the time it starts. */
async function run(t, item, extra, fn) {
  const { d, r } = item, my = t.job = { d, t, ctl: new AbortController(), model: item.use || model, q: item.q, about: item.about, mode: extra.mode, text: '', steps: [], asks: [], stage: extra.stage, t0: Date.now(), replace: item.replace };
  jobs.add(my); t.err = null; t.last = item; let ok = false;
  extra.shown?.();
  try { const put = await fn(my, d, r); if (!my.done) throw new ApiError('failed', '回答中斷了，沒有存下來，可以按重試。'); t.job = null; put(my.done); ok = true; }
  catch (e) {
    t.job = null; if (!(e instanceof ApiError)) console.warn(e);
    if (e.code === 'cancelled') { if (mine(d)) { toast('已停止，沒有存下這次提問。'); if (!item.replace && !$('q').value) { $('q').value = [item.q, ...(t.wait || []).map(w => w.q)].join('\n'); grow(); } } t.wait = []; extra.stopped?.(d); }
    else t.err = e instanceof ApiError ? e.message : '頁面畫面產生失敗，可以按重試。';
  }
  jobs.delete(my);
  const here = mine(d) && !$('side').hidden && t === target() && tab !== 'log', other = mine(d) ? '' : `「${d.name}」的問題`;
  if (mine(d)) extra.after(ok, my, here);
  if (ok && t.wait?.length) extra.again(t.wait.shift());
  if (doc !== d && !working(d)) { held.delete(d.sha256); d.close(); }
  if (closing) setTimeout(() => { if (closing && !jobs.size) bye(); }, 400); // the window was closed meanwhile; the next question in the queue may have started
  if (!ok && !t.err) return; // stopped by the reader
  flag((ok ? '答好了：' : '沒有答完：') + d.name);
  if (!here) toast(ok ? `${other}答好了。` : `${other}沒有答完：${t.err}`, '去看', () => goTo(d, t));
}
/** Take over the server's copy of a box after it was saved there. */
function put(b, saved, r = rec) { if (!saved.unsaved) delete b.unsaved; Object.assign(b, saved, { draft: false }); if (!r.boxes.includes(b)) r.boxes.push(b); }
function ask(b, question, correction = '', about = b?.quote) {
  question = question.trim(); correction = correction.trim(); if (!b || !(question || correction)) return;
  const item = { q: question || '讀錯了，重新解釋', question, correction, about, mode, d: doc, r: rec }; b.quote = null;
  if (b.job) { (b.wait ??= []).push(item); keepScroll(panel); $('pAsk').scrollTop = 1e6; return; }
  return askBox(b, item);
}
function askBox(b, item) {
  const { question, correction, about } = item, T = item.d.texts;
  return run(b, item, {
    mode: item.mode, stage: '正在看圖', shown: () => { unframe(b); if (cur === b) { panel(); $('pAsk').scrollTop = 1e6; } }, again: next => askBox(b, next),
    after(ok, my, here) { drawBoxes(b.page); if (!here) { count(); if (tab === 'log') logTab(); return; } const y = $('pAsk').scrollTop; panel(); if (ok) showTurn(my.done.turnId); else $('pAsk').scrollTop = my.ctl.signal.aborted ? y : 1e6; },
  }, async (my, d, r) => {
    const live = () => { if (my.ctl.signal.aborted) throw new ApiError('cancelled', '已停止。'); };
    if (b.draft) { await b.ready; await 0; if (!b.crop) throw new ApiError('crop', '裁切圖還沒好，請重框一次。'); }
    b.ctx ??= boxContext(await (await d.page(b.page)).text(), b.rect); live();
    const read = b.turns.at(-1)?.answer.read, rel = relatedPages(T, b.page, [question, about?.text, b.ctx.caption, b.ctx.boxText, read ? read.labels.join(' ') : ''].join(' '));
    await stream('ask', {
      doc: docInfo(d), box: { id: b.id, page: b.page, rect: b.rect, noTextLayer: b.noTextLayer }, mode: item.mode,
      image: b.draft ? await toBase64(b.crop.blob) : undefined, question, correction, quote: about, model: my.model,
      ctx: { ...b.ctx, otherText: rel.map(p => `（第 ${p.page} 頁）${p.text}`).join('\n\n'), otherPages: rel.map(p => p.page) },
    }, my.ctl.signal, hear(b, my, d));
    return done => put(b, done.box, r);
  });
}
function showTurn(id) {
  const e = $('log').querySelector(`[data-t="${id}"]`)?.previousElementSibling;
  if (e) $('pAsk').scrollTop += e.getBoundingClientRect().top - $('pAsk').getBoundingClientRect().top - 10;
}

/* ---------- asking about the whole document ---------- */
let ready1 = false, shaky = 0, askedAt = []; // askedAt: the words of answers that have a question under them
const folds = new Map(); // follow-ups that were opened or closed by hand
const inline = about => about?.from === 'answer' && !!about.in;
function fold(id, open) { folds.set(id, open); keepScroll(paper); }
function cite(n, q) {
  const c = checkQuote(texts, keys, n, q, doc.pages);
  if (!c.page) { shaky++; return `<span class="ct w" title="這份文件沒有第 ${n} 頁">第 ${n} 頁？</span>`; }
  if (c.state === 'missing') shaky++;
  const why = { ok: `原文：${q}`, page: `跳到第 ${c.page} 頁`, moved: `原文在第 ${c.page} 頁（模型寫成第 ${n} 頁）：${q}`, missing: `第 ${n} 頁找不到這句原文，請自己核對：${q}` }[c.state];
  return `<button class="ct${c.state === 'missing' ? ' w' : ''}" data-p="${c.page}" data-q="${esc(q)}" ${prefs.peek && c.state !== 'missing' && c.state !== 'moved' ? 'aria-label' : 'title'}="${esc(why)}">第 ${c.page} 頁${c.state === 'missing' ? '？' : ''}</button>`;
}
/** Pages belong to an edition. Those of another one are not checked here; a click opens it at the place. */
const citeIn = ed => (!isLes() || !ed || ed === doc.set.kind ? cite : (n, q) => `<button class="ct" data-p="${+n}" data-q="${esc(q)}" data-ed="${esc(ed)}" title="換到${NAMES[ed]}版的第 ${+n} 頁${q ? `：${esc(q)}` : ''}">${NAMES[ed]}第 ${+n} 頁</button>`);
async function inEdition(ed, n, q) {
  const back = { id: doc.id, kind: doc.set.kind, at: view.where() }; await openLes(doc.id, ed, { at: { n } }); if (!isLes() || doc.set.kind !== ed) return;
  await showSource(Math.min(n, doc.pages), q); trail.length = 0; home = back; ret();
}
const span = a => { const o = []; for (const n of [...a].sort((x, y) => x - y)) { const l = o.at(-1); if (l && n === l[1] + 1) l[1] = n; else o.push([n, n]); } return o.map(([x, y]) => (x === y ? x : `${x}–${y}`)).join('、'); };
let NOTED = '筆記';
/** One question and its answer. Earlier versions of the last question stay reachable with ‹ 1/2 ›. */
function chatHtml(t, last) {
  const all = [...(t.alts || []), t], i = Math.min(t.show ?? all.length - 1, all.length - 1), v = all[i], idle = last && !chat.job;
  shaky = 0; const body = md(v.answer, citeIn(v.ed || chat.ed), v.mode === 'normal' && !v.quick), s = v.sent, bad = shaky, kg = s.kg?.length;
  const sent = [s.text.length && `第 ${span(s.text)} 頁的文字`, s.images.length && `第 ${span(s.images)} 頁的畫面`, kg && `${NOTED}：${s.kg.map(k => k.title).join('、')}`].filter(Boolean).join('，');
  const flip = all.length > 1 ? `<span class="vs"><button data-k="older" class="sq" aria-label="上一個版本"${i ? '' : ' disabled'}>${icon('prev')}</button>${i + 1}/${all.length}<button data-k="newer" class="sq" aria-label="下一個版本"${i < all.length - 1 ? '' : ' disabled'}>${icon('next')}</button></span>` : '';
  return `<div class="u" data-u="${esc(t.id)}">${aboutHtml(v.quote, v.ed || chat.ed)}${esc(v.question)}${idle ? `<button data-k="edit" class="sq" aria-label="修改這個問題" title="修改這個問題再問">${icon('edit')}</button>` : ''}</div><div class="a" data-t="${esc(t.id)}">${didHtml(v)}<div class="md">${body}</div>${bad ? `<p class="fg">有 ${bad} 個出處在原文裡對不上，已標「？」，請自己核對。</p>` : ''}
  ${isLes() ? upHtml(v) : ''}<div class="meta">${flip}<button data-k="copy" class="sq" aria-label="複製" title="複製這個回答">${icon('copy')}</button>${DEST.note ? `<button data-k="note" class="sq" aria-label="存成筆記" title="存成筆記" aria-pressed="${!!v.dest?.note}">${icon('note')}</button>` : ''}${idle ? `<button data-k="redo" class="sq" aria-label="重答" title="用 ${esc(label(model))} 重答一次">${icon('again')}</button>` : ''}<p class="stl">${esc(modelName(v.model))}，${v.mode && !v.quick ? MODE[v.mode] + '，' : ''}${Math.round(v.ms / 1000)} 秒。送出：${esc(sent)}${s.omitted ? `，另外 ${s.omitted} 頁沒送` : ''}。</p></div>${v.dest?.note ? `<p class="stl">${keptHtml(v.dest.note)}</p>` : ''}</div>`;
}
/** Where an answer about a lesson can go, and where it went. */
const upHtml = v => {
  const l = v.dest?.lesson; let more = '', state = l ? `<span class="stl">已寫進教材，${day(l.at)}</span>` : '';
  return `<div class="up"><button type="button" class="ln" data-k="les">${icon('book')}${l ? '再更新教材' : '更新教材'}</button>${more}${state}</div>`;
};
const PAST = 5; // earlier conversations listed on the empty page
function paper() {
  const n = chat?.turns.length, job = chat?.job, all = [...texts.values()], ready = doc && texts.size >= Math.min(doc.pages, 3000), chars = all.reduce((a, s) => a + s.length, 0), blank = all.filter(s => !s.trim()).length;
  const size = !doc ? '' : !ready ? '正在讀取文字…' : !chars ? `這份檔案沒有文字層，會改送頁面圖片${doc.pages > MAX_PICTURES ? `，每次最多 ${MAX_PICTURES} 頁，以目前這一頁附近為主` : ''}。`
    : `${doc.pages} 頁，約 ${amount(chars)}字。${all.reduce((a, s) => a + tokens(s), 0) > 110000 ? '太長，每次只送和問題較相關的頁。' : '提問時整份送出。'}${blank ? `其中 ${blank} 頁沒有文字，會送畫面。` : ''}`;
  $('chead').hidden = !n; if (n) $('chead').innerHTML = `<span class="sp">${n > 1 ? `<button type="button" data-h="list" aria-expanded="${listOn}" title="這段對話的問題，點了就到那一題">${n} 個問題${icon('down')}</button>` : `${n} 個問題`}</span><button type="button" class="sq" data-h="copy" aria-label="複製整段對話" title="複製整段對話，可以貼到別的地方接著聊">${icon('copy')}</button><button type="button" id="newc" title="開始新的對話">${icon('new')}新對話</button><div id="cq" hidden></div>`;
  const past = !doc || n || job || chat?.err || mode === 'private' ? [] : convs().filter(c => c !== chat);
  $('pinfo').innerHTML = !doc || n || job || chat?.err ? '' : mode === 'private' ? nil('mask', '匿名對話', `沒有工具，也不讀電腦的記憶，只讀你寫在閱讀器設定裡的。${prefs.keepPrivate ? '你設定了要留紀錄。' : '問答在關掉分頁時清掉。檔名和讀到哪一頁還是會記，方便下次接著讀。'}</p><p class="size">${size}`) : nil(isLes() ? 'book' : 'doc', isLes() ? '問這份教材' : '問這份文件', `${isLes() ? '問整份，或按住 S 選一段再問，圖也可以問。回答能寫回教材。' : '問整份，或按住 S 在頁面上選一段文字再問。回答裡的頁碼可以點，會跳到原文並標出來。'}</p><p class="size">${size}`)
    + (past.length ? `<div class="past"><h4>先前的對話</h4>${past.slice(0, PAST).map(c => `<button type="button" data-chat="${esc(c.id)}">${icon(modeOf(c) === 'private' ? 'mask' : 'ask')}<span>${esc(asked1(c))}<small>${esc([isLes() && editions(c), ...about1(c)].filter(Boolean).join('，'))}</small></span></button>`).join('')}${past.length > PAST ? `<button type="button" class="all" data-all>全部 ${past.length} 段</button>` : ''}</div>` : '');
  const turns = chat?.turns || [], shown = job?.replace ? turns.slice(0, -1) : turns;
  const log = $('plog'); log.innerHTML = shown.map((t, i) => chatHtml(t, i === turns.length - 1)).join('') + (chat ? jobHtml(chat, '讀取文件中') + errHtml(chat, 'k') + queueHtml(chat) : '');
  const pair = e => (e ? [e.previousElementSibling, e] : []), rows = shown.map((t, i) => ({ id: t.id, about: ((t.alts || [])[t.show] || t).quote, open: folds.get(t.id) ?? i === turns.length - 1, els: pair(log.querySelector(`.a[data-t="${CSS.escape(t.id)}"]`)) }));
  const now = pair(log.querySelector('.job') || log.querySelector('.er')), late = [...log.querySelectorAll('.u.q')].map((e, i) => ({ id: 'q' + i, about: chat.wait[i].about, open: true, els: [e] }));
  askedAt = nest(log, [...rows, ...(now.length ? [{ id: 'now', about: job ? job.about : chat.last?.about, open: true, els: now }] : []), ...late]); CSS.highlights?.set('kgr-asked', new Highlight(...askedAt));
  for (let f = (now[0] || rows.at(-1)?.els[0])?.closest('.fu'); f; f = f.parentElement.closest('.fu')) if (folds.get(f.dataset.f) !== false) unfold(f, true); // the last question is never hidden in a closed one
  fitTex(log); if (job) fillJob(chat); if (n && listOn) showList(); if (ready1) find.again();
}
$('pinfo').onclick = e => { const id = e.target.closest('[data-chat]')?.dataset.chat, c = id && convs().find(x => x.id === id); if (c) toChat(c); if (e.target.closest('[data-all]')) side(true, 'log'); };
/** @param {{use?:string, quick?:boolean, replace?:string}} [o] quick: translation, which gains nothing from tools or long thinking; replace: the turn this question takes the place of */
function askPaper(question, about = quote, o = {}) {
  question = question.trim(); if (!doc || !question) return;
  const here = isLes() && les.top(), item = { q: question, about, at: page(), d: doc, r: rec, ...(here && { look: about?.look || [here] }), ...o }; if (!o.replace) quote = null;
  const c = chat ??= { id: uid(), mode, turns: [], sha: doc.sha256, ...(isLes() && { ed: doc.set.kind }) };
  if (c.job) { (c.wait ??= []).push(item); if (inline(about)) keepScroll(() => side(true, 'paper')); else { side(true, 'paper'); $('pPaper').scrollTop = 1e6; } return; }
  return askChat(c, item);
}
/** `next` is a question that waited in the queue: it starts by itself, so whatever the reader is looking at stays where it is. */
function askChat(c, item, next = false) {
  if (item.d !== doc && held.get(item.d.sha256)?.doc !== item.d && mine(item.d)) Object.assign(item, { d: doc, r: rec, at: page() }); // the edition it was asked in has been closed since
  const about = item.about, at = item.at, T = item.d.texts, ready = item.d.textsReady, mode = modeOf(c);
  return run(c, item, {
    mode: item.quick ? 'private' : mode, stage: '讀取文件中', shown: () => { if (chat !== c) return; if (next) { if (tab === 'paper') { keepScroll(panel); if (!inline(about)) toQuestion(); } return; } follows = true; side(true, 'paper'); toQuestion(); }, again: item => askChat(c, item, true),
    stopped: d => { if (mine(d) && !item.replace) quote ??= about; if (!c.turns.length && chat === c) c.err = null; },
    after(ok, my, here) { if (ok && about?.page) drawBoxes(about.page); if (ok && about?.from === 'map') map.draw(); if (!here) { count(); if (tab === 'log') logTab(); return; } const p = $('pPaper'), y = p.scrollTop; if (ok && inline(about)) folds.set(my.done.turnId, true); panel(); p.scrollTop = ok || inline(about) ? y : 1e6; },
  }, async (my, d, r) => {
    const on = () => { if (my.ctl.signal.aborted) throw new ApiError('cancelled', '已停止。'); }, stage = s => { my.stage = s; fillJob(c); };
    await ready; on();
    const old = item.replace ? c.turns.slice(0, -1) : c.turns, { pages, omitted } = choosePages(T, at, [item.q, about?.text, ...old.slice(-2).map(t => t.question)].join(' '));
    const near = [...T].filter(([, s]) => !s.trim()).map(([n]) => n).sort((x, y) => Math.abs(x - at) - Math.abs(y - at)).slice(0, MAX_PICTURES), images = [];
    if (d.kind !== 'lesson') for (const n of [...new Set(prefs.pagePicture ? [...near, at] : near)].sort((x, y) => x - y)) { const p = await (await d.page(n)).picture(); on(); images.push({ page: n, data: await toBase64(p.blob) }); }
    stage('正在讀這份文件');
    await stream('chat', { doc: docInfo(d), home: c.sha, chatId: c.id, mode, question: item.q, quote: about, look: item.look, page: at, pages, omitted, images, model: my.model, quick: item.quick, replace: item.replace }, my.ctl.signal, hear(c, my, d));
    return done => { Object.assign(c, done.chat); if (!r.chats.includes(c)) r.chats.push(c); };
  });
}
const retry = t => { const last = { ...t.last, d: doc, r: rec, at: t.last.d === doc ? t.last.at : page() }; t.err = null; return t === cur ? askBox(t, { ...last, mode, use: undefined }) : askChat(t, { ...last, use: last.quick ? last.use : undefined }); };
$('plog').addEventListener('click', async e => {
  const f = e.target.closest('.fu'); if (f && f.dataset.f !== 'now' && (e.target.closest('[data-fold]') || (e.target.closest('.u:not(.ed,.q)') && !e.target.closest('button') && getSelection().isCollapsed))) return fold(f.dataset.f, !f.classList.contains('open'));
  const ct = e.target.closest('.ct[data-p]'), k = e.target.closest('[data-k]')?.dataset.k, t = chat?.turns.find(x => x.id === (e.target.closest('.a[data-t]')?.dataset.t || e.target.closest('[data-u]')?.dataset.u));
  const qp = e.target.closest('.qp'), of = qp && (t?.quote || (chat.job || chat.last)?.about); if (of) { if (of.from === 'map') return map.point(of.nodes || []); const ed = qp.dataset.ed; return isLes() && ed && ed !== doc.set.kind ? inEdition(ed, of.page, of.text) : showSource(of.page, of.text); }
  if (ct) return ct.dataset.ed ? inEdition(ct.dataset.ed, +ct.dataset.p, ct.dataset.q) : showSource(+ct.dataset.p, ct.dataset.q);
  if (!k) return; if (k === 'retry') return retry(chat);
  const all = [...(t.alts || []), t], i = t.show ?? all.length - 1;
  if (k === 'copy') return copy(plain(all[i].answer), '已複製，頁碼寫成 (p. 3) 的樣子。');
  if (k === 'note') { const c = chat, v = all[i], q = v.quote?.text; return keepNote({ sha: c.sha || doc.sha256, chatId: c.id, turnId: v.id }, v, (q ? `> ${q.replace(/\n/g, '\n> ')}\n\n` : '') + plain(v.answer), r => answered(r.chat, c)); }
  if (k === 'older' || k === 'newer') { t.show = i + (k === 'older' ? -1 : 1); return keepScroll(paper); }
  if (k === 'les') return les.update(chat, all[i]);
  if (k === 'redo') return askPaper(all[i].question, all[i].quote, { replace: t.id });
  if (k === 'edit') editForm(e.target.closest('.u'), all[i], t.id);
});
function editForm(u, v, id) {
  u.classList.add('ed'); u.innerHTML = `${aboutHtml(v.quote, v.ed || chat.ed)}<textarea rows="2" maxlength="2000" aria-label="修改問題"></textarea><div class="acts"><button type="button" class="ln">取消</button><button type="button" class="pri">送出</button></div>`;
  const x = u.querySelector('textarea'), [no, yes] = u.querySelectorAll('button'), send = () => { if (x.value.trim()) askPaper(x.value, v.quote, { replace: id }); }; x.value = v.question; x.focus();
  no.onclick = () => keepScroll(paper); yes.onclick = send; x.onkeydown = e => { if (enters(e)) { e.preventDefault(); send(); } if (e.key === 'Escape') { e.stopPropagation(); keepScroll(paper); } };
}
/** The conversation as Markdown, for going on somewhere else. */
const chatText = () => `# 關於「${doc.name}」的對話\n\n` + chat.turns.map(t => `## 問：${t.question}\n\n${t.quote ? `> ${t.quote.page ? `（p. ${t.quote.page}）` : ''}${t.quote.text.replace(/\n/g, '\n> ')}\n\n` : ''}${plain(t.answer)}\n\n（${modelName(t.model)}）`).join('\n\n');
const newChat = () => { if (chat?.job) toast('這段對話會繼續答完，在提問紀錄裡。'); chat = quote = mark = null; drawBoxes(); saveDraft(); };
/* ---------- mind map ---------- */
/** Maps being drawn, by file. Each goes on when another file is opened; its result is kept by the server. */
const drawing = new Map(), busy = () => { $('bMap').classList.toggle('on', !!doc && drawing.has(doc.sha256)); };
/** The one drawn in 匿名 is seen only there. */
const mapOf = r => (mode === 'private' && r?.pmap) || r?.map || null;
function keepMap(r, out, m) { if (!out.kept) r.pmap = out.map; else { r.map = out.map; if (m === 'private') delete r.pmap; } }
async function drawMap(under = '') {
  const d = doc, r = rec, k = d.sha256, T = d.texts, m = mode, now = mapOf(r); if (drawing.has(k)) return; const job = { under, t0: Date.now(), ctl: new AbortController() }; drawing.set(k, job); busy(); map.draw();
  try {
    await d.textsReady; if (job.ctl.signal.aborted) return; if (doc !== d) throw new ApiError('gone', '檔案還沒讀完就關掉了，心智圖沒有畫。');
    const n = under && now.nodes.find(x => x.id === under), { pages, omitted } = choosePages(T, page(), n ? [n.title, n.note, n.quote].join(' ') : ''), out = await api('map', { doc: docInfo(d), pages, omitted, model, under, mode: m }, job.ctl.signal);
    keepMap(r, out, m); drawing.delete(k); if (doc !== d) return toast(`「${d.name}」的心智圖畫好了。`); if (!map.on || mapOf(r) !== out.map) toast(under ? '展開好了。' : '心智圖畫好了。', '打開', () => { if (mapOf(r) !== out.map) { turnTo(m); side(!$('side').hidden); } map.show(true); }); else if (under) map.grown(under); else map.draw();
  } catch (e) { if (e.code !== 'cancelled') toast((under ? '沒有展開：' : '心智圖沒有畫出來：') + e.message); } finally { drawing.delete(k); busy(); if (doc === d) map.draw(); }
}
const map = setupMap($('map'), {
  map: () => mapOf(rec), job: () => (doc && drawing.get(doc.sha256)) || null, draw: drawMap, stop: () => drawing.get(doc.sha256)?.ctl.abort(), cite,
  swap: async () => { const d = doc, r = rec, m = mode; try { keepMap(r, await api('map/swap', { doc: docInfo(d), mode: m }), m); } catch (e) { toast(e.message); } if (doc === d) map.draw(); },
  sends: () => `整份文字會送給 ${who()}，有 NDA 的不要用。用的是問答欄選的模型：${label(model)}。`,
  ask: (q, about) => askPaper(q, about), quote: about => { quote = about; side(true, 'paper'); saveDraft(); $('q').focus(); },
  source: (n, q) => { showSource(n, q).then(() => { mapBack = true; ret(); }); },
  asked: () => { const got = new Map(); for (const c of convs()) for (const t of c.turns) for (const id of t.quote?.from === 'map' ? t.quote.nodes || [] : []) got.set(id, [...got.get(id) || [], t.id]); return got; },
  open: (ids, was) => { const id = ids[(ids.indexOf(was) + 1) % ids.length], c = convs().find(x => x.turns.some(t => t.id === id)); if (c) openTurn(c, id); return id; },
  shown: on => { document.body.classList.toggle('mapping', on); $('bMap').setAttribute('aria-pressed', on); if (on) { mapBack = false; ret(); find.close(); closePop(); setMode(false); setPen(false); } else $('vp').focus({ preventScroll: true }); },
});
$('bMap').onclick = () => map.show(!map.on);

let listOn = false;
/** The question the reader is at: the last one that starts in the upper third of the panel. That line moves down with the last screenful, where the last questions cannot come up to it. */
function atTurn() { const e = $('pPaper'), p = e.getBoundingClientRect(), left = Math.min(1, (e.scrollHeight - e.scrollTop - e.clientHeight) / p.height), low = 1 - left * 2 / 3; let id = ''; for (const u of $('plog').querySelectorAll('.u[data-u]')) if (u.offsetParent && u.getBoundingClientRect().top < p.top + p.height * low) id = u.dataset.u; return id; }
function showList(on = true) {
  listOn = on; const b = $('chead').querySelector('[data-h=list]'), l = $('cq'); if (!l) return; b?.setAttribute('aria-expanded', on); l.hidden = !on || !b; if (l.hidden) return;
  l.innerHTML = questions($('plog'), chat.turns, atTurn(), chat.ed); const c = l.querySelector('[aria-current]'); if (c) l.scrollTop = c.offsetTop - l.clientHeight / 2;
}
/** Brings one question of the conversation to the top of the panel, opening the follow-ups it is in. */
function reveal(id) {
  const at = () => $('plog').querySelector(`.u[data-u="${CSS.escape(id)}"]`), e = at(); if (!e) return null; follows = false; let shut = false;
  for (let f = e.closest('.fu'); f; f = f.parentElement.closest('.fu')) if (!f.classList.contains('open')) { folds.set(f.dataset.f, true); shut = true; } if (shut) keepScroll(paper);
  const u = at(), p = $('pPaper'); p.scrollTop += u.getBoundingClientRect().top - p.getBoundingClientRect().top - $('chead').offsetHeight - 10; return u;
}
function openTurn(c, id) { if (chat !== c) toChat(c); else if (tab !== 'paper' || $('side').hidden) side(true, 'paper'); const u = reveal(id); if (u) u.animate([{ boxShadow: '0 0 0 3px var(--acc)' }, { boxShadow: '0 0 0 3px transparent' }], 900); }
/** The questions and answers that hold some words: this conversation first, then the others about the file. */
const holding = words => [chat, ...convs().filter(c => c !== chat)].filter(Boolean).flatMap(c => c.turns.filter(t => holds([t.question, t.quote?.text, String(t.answer).replace(/\[\[[^\]]*\]\]/g, ' ')].join(' '), words)).map(t => ({ c, id: t.id })));
/** Colours the words in the conversation on screen, those of the question that is meant more strongly. */
function paintWords(words, hit) {
  if (!CSS.highlights) return; const all = [], now = [], log = $('plog');
  if (words.trim()) for (const e of log.querySelectorAll('.u[data-u],.a[data-t]>.md')) { const id = e.dataset.u || e.parentElement.dataset.t; (hit && hit.id === id && hit.c === chat ? now : all).push(...wordsIn(letters(e), words)); }
  CSS.highlights.set('kgr-find', new Highlight(...all)); CSS.highlights.set('kgr-find-now', new Highlight(...now)); return now[0];
}
function openWords({ c, id }, words) {
  openTurn(c, id); const r = paintWords(words, { c, id }), p = $('pPaper').getBoundingClientRect(), b = r?.getBoundingClientRect(); if (b && (b.bottom > p.bottom - 40 || b.top < p.top + 40)) $('pPaper').scrollTop += b.top - p.top - p.height / 3;
}
$('chead').onclick = e => { const to = e.target.closest('[data-to]')?.dataset.to; if (to) { showList(false); return openTurn(chat, to); } if (e.target.closest('[data-h=list]')) return showList(!listOn); if (e.target.closest('[data-h=copy]')) copy(chatText(), `已複製 ${chat.turns.length} 個問答。`); if (e.target.closest('#newc')) { newChat(); panel(); $('q').focus(); } };
/** Go to a cited page and mark the quoted words. */
async function showSource(n, q) {
  const rects = q ? await placeOf(await doc.page(n), q) : [];
  mark = { page: n, rects }; await jump(() => (rects.length ? view.show(n, rects[0]) : go(n))); controls(); drawBoxes();
}
$('att').onclick = e => { if (e.target.closest('button')) { if (tab === 'paper') quote = null; else cur.quote = null; composer(); saveDraft(); } };

/* ---------- where an answer goes ---------- */
/** The server's copy of a conversation after something was done with one of its answers. */
function answered(saved, c = chat) { const x = rec.chats.find(v => v.id === saved.id) || c; if (x) { Object.assign(x, saved); if (!saved.unsaved) delete x.unsaved; } if (tab === 'paper') keepScroll(paper); }
const dialogs = setupDialogs($('dlg'), { toast, saved: (b, box, turnId) => { if (!box.rect) return answered(box, b); put(b, box); if (cur === b) { keepScroll(panel); $('log').querySelector(`[data-t="${turnId}"] .sug`)?.scrollIntoView({ block: 'nearest' }); } } });
// the start page: its lists, and what each of them shows on the right
const LISTS = [['recent', '最近'], ['wsp', '工作區']];
LISTS.push(['lessons', '教材']);
const hub = setupHome(LISTS); hub.look('wsp', r => shelves.look(r)); hub.look('lessons', r => les.look(r)); hub.turned = id => { if (id === 'wsp') shelves.enter(); };
const shelves = setupShelves({
  doc: () => doc, host, choose: (x, e) => choose(x, e), last: id => LS.get('ed', {})[id] || 'textbook', limits: () => limits, kinds: PICK, pick, row: fileRow, look: fileLook, at: placed, toast, did, get: LS.get, set: LS.set, home: () => { startPage(true); hub.to('wsp'); }, tab: () => hub.to('wsp'), painted: n => hub.has({ wsp: n }),
});
const les = setupLesson({
  doc: () => doc, where: () => view.where(), open: openLes, relaid, show: (n, y) => jump(() => view.back({ n, y: y - 0.02 })).then(controls), last: id => LS.get('ed', {})[id] || 'textbook', outdated: () => outdated,
  /** An answer inside the page was opened or closed. */
  async toggled(n) { const d = doc; await view.regrow(n); if (doc !== d) return; for (const m of rec.marks) if (m.page === n) d.spot(m); find.forget(); asks.forget(); drawBoxes(n); contents(); },
  ask(about) { quote = about; side(true, 'paper'); saveDraft(); $('q').focus(); },
  /** Opens a PDF a lesson names, at the quoted words, with a way back. */
  async pdf(s, p, q) {
    const back = { id: doc.id, kind: doc.set.kind, at: view.where() }, was = doc;
    if (host && s.path) { const f = await fileAt(s.path); if (f.elsewhere) return; if (!f.handle) return toast('找不到這個檔案，可能搬走或改名了。'); await open(await f.handle.getFile(), f.handle, f.path); }
    else { const known = s.sha256 && (await files.recent()).find(o => o.sha === s.sha256 && o.handle); if (known) await reopen(known); else if (s.path) await open(new File([await blobOf(`lesson/${s.id}/source/${s.key}`)], s.path.split(/[\\/]/).pop(), { type: 'application/pdf' })); else return toast('這份教材沒有記下檔案在哪裡。請自己打開它。'); }
    if (!doc || doc === was || doc.kind !== 'pdf') return; if (p) await showSource(+p, q || ''); trail.length = 0; home = back; ret();
  },
  answered, dialogs, toast, did, copy, model: () => model, who: () => who(), peek: () => peek, busy: () => !!($('dlg').open || $('prefs').open || pop || drag || !getSelection().isCollapsed),
});
/** Keeps an answer as a note. The first time it asks where notes go. */
async function keepNote(key, t, text, put) {
  if (t.dest?.note) return toast(`這個回答已經存成筆記了：${t.dest.note.file}`);
  const go = () => keepNote(key, t, text, put), took = n => { plans.notes = n; composer(); }; if (!plans.notes) return dialogs.notes(go, took);
  try { const r = await api('note', { ...key, text }); put(r); toast(`已存成筆記：${r.file}`); } catch (e) { if (e.code === 'notes') dialogs.notes(go, took, e.message); else toast(e.message); }
}
$('log').addEventListener('click', async e => {
  if (e.target.closest('[data-c=retry]')) return retry(cur);
  const btn = e.target.closest('[data-d]'), el = e.target.closest('.a[data-t]'); if (!btn || !el || !cur) return;
  const k = btn.dataset.d, b = cur, t = b.turns.find(x => x.id === el.dataset.t), key = { sha: doc.sha256, boxId: b.id, turnId: t.id, model };
  if (k === 'copy') return copy(boxText(t), '已複製這個回答。');
  if (k === 'wrong') return correctionForm(el, t);
  if (k === 'note') return keepNote(key, t, boxText(t), r => { put(b, r.box); if (cur === b) keepScroll(panel); });
  try {
    if (k === 'understood') put(b, (await api('dest', { ...key, understood: !t.dest?.understood })).box);
  } catch (x) { toast(x.message); }
  if (cur === b) keepScroll(panel);
});
function correctionForm(el, t) {
  const old = el.querySelector('.fix textarea'), b = cur; if (old) return old.focus();
  const d = document.createElement('div'); d.className = 'fix';
  d.innerHTML = '<h4>哪裡讀錯了？寫下正確的內容</h4><textarea rows="3" maxlength="2000" aria-label="正確的內容" placeholder="例如：分母的極點是 ωp1，不是 ωz"></textarea><div class="acts"><button class="pri">用更正重答</button><button class="ln">取消</button></div>';
  el.append(d); d.scrollIntoView({ block: 'nearest' });
  const x = d.querySelector('textarea'), [yes, no] = d.querySelectorAll('button'); x.focus();
  yes.onclick = () => (!x.value.trim() ? x.focus() : ask(b, t.question, x.value));
  no.onclick = () => d.remove();
}

/* ---------- controls ---------- */
$('bOpen2').onclick = pick; $('bBack').onclick = () => startPage(false);
$('bOpen').onclick = async () => {
  const m = $('openm'); if (!m.hidden) { m.hidden = true; return; } const all = once(await files.recent()).filter(o => o.sha !== doc.sha256 && (!isLes() || o.lesson?.id !== doc.id)).slice(0, 8), news = (await les.list()).filter(l => !l.broken && l.id !== doc.id && !all.some(o => o.lesson?.id === l.id)).slice(0, 3).map(l => ({ sha: 'lesson ' + l.id, name: l.title.zh, pages: 1, at: l.at, lesson: { id: l.id, kind: LS.get('ed', {})[l.id] } })), list = [...news, ...all]; let more = shelves.on ? `<button type="button" role="menuitem" data-start>${icon('home')}<span>首頁和工作區</span></button>` : '';
  if (!list.length && !more) return pick(); m.innerHTML = `<button type="button" role="menuitem" data-pick>${icon('open')}<span>選檔…</span></button>${more}${list.map(rowHtml).join('')}`;
  const r = $('bOpen').getBoundingClientRect(); m.hidden = false; m.style.left = Math.max(6, Math.min(r.left, innerWidth - m.offsetWidth - 6)) + 'px'; m.style.top = r.bottom + 4 + 'px'; m.recent = list; m.querySelector('button').focus();
};
const rowHtml = o => { const p = LS.get('pos', {})[o.sha], n = p?.n || p || 1; return `<button type="button" role="menuitem" data-sha="${esc(o.sha)}">${icon(o.lesson ? 'book' : 'doc')}<span>${esc(o.name)}<small>${o.lesson ? '教材，' : ''}${o.pages > 1 ? `第 ${esc(n)} 頁，共 ${esc(o.pages)} 頁，` : ''}${day(o.at)}</small></span></button>`; };
$('openm').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; if ('pick' in b.dataset) return pick(); if ('start' in b.dataset) return startPage(true);
  const o = $('openm').recent.find(x => x.sha === b.dataset.sha); if (o) choose(o, e);
};
/** Ctrl and a click opens it in another window, where there can be one. */
const choose = (o, e) => { if (host && o.path && (e.ctrlKey || e.metaKey)) { $('openm').hidden = true; host.tell({ do: 'elsewhere', path: o.path }); } else reopen(o); };
$('openm').onkeydown = e => { const l = [...$('openm').querySelectorAll('button')], i = l.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); l[(i + d + l.length) % l.length].focus(); } if (e.key === 'Escape') { e.stopPropagation(); $('openm').hidden = true; $('bOpen').focus(); } };
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; open(f); };
let depth = 0; const hasFile = e => [...e.dataTransfer?.types || []].includes('Files');
const over = on => { $('drop').hidden = !on || !$('empty').hidden; $('empty').classList.toggle('over', on); }; // on the start page its frame is the target, or the side with the picture
addEventListener('dragenter', e => { if (hasFile(e)) { depth++; over(true); } });
addEventListener('dragleave', e => { if (hasFile(e) && --depth <= 0) { depth = 0; over(false); } });
addEventListener('dragover', e => { if (hasFile(e)) { e.preventDefault(); $('empty').classList.toggle('over', !shelves.over(e)); } });
addEventListener('drop', async e => {
  if (!hasFile(e)) return; e.preventDefault(); depth = 0; over(false); if (shelves.dropped(e)) return;
  const f = e.dataTransfer.files[0], h = e.dataTransfer.items[0]?.getAsFileSystemHandle?.(); let handle; try { handle = await h; } catch { }
  if (host) { const path = f && await host.pathOf(f), g = path && await host.file(path); if (g?.elsewhere) return; if (g?.handle) return open(await g.handle.getFile(), g.handle, path); }
  open(f, handle?.kind === 'file' ? handle : undefined);
});
/** A picture on the clipboard opens like a file. */
addEventListener('paste', e => {
  const f = [...e.clipboardData?.files || []].find(x => /^image\/(png|jpeg|webp)$|pdf$/.test(x.type)); if (!f || $('dlg').open || $('prefs').open) return; e.preventDefault();
  const t = new Date(), two = n => String(n).padStart(2, '0'); open(f.type.startsWith('image/') ? new File([f], `截圖 ${t.getMonth() + 1}-${two(t.getDate())} ${two(t.getHours())}${two(t.getMinutes())}.${f.type.slice(6)}`, { type: f.type }) : f);
});

$('bSel').onclick = () => setMode(!selMode); $('bPen').onclick = () => setPen(!penMode); $('bFind').onclick = () => find.open();
$('bPop').onclick = () => setPop(!prefs.selTool);
$('zIn').onclick = () => zoomBy(1); $('zOut').onclick = () => zoomBy(-1); $('zVal').onclick = () => setZoom(1); $('zFit').onclick = () => setZoom(view.zoom === 'fit' ? 'page' : 'fit');
$('pv').onclick = () => turn(-1); $('nx').onclick = () => turn(1);
$('pn').onchange = e => { const n = parseInt(e.target.value, 10); e.target.blur(); if (n) jump(() => go(n)); controls(); };
$('bAsk').onclick = () => side($('side').hidden); $('sx').onclick = () => side(false);
$('tPaper').onclick = () => side(true, 'paper'); $('tAsk').onclick = () => side(true, 'ask'); $('tLog').onclick = () => side(true, 'log');
$('cur').onclick = async e => {
  const c = e.target.closest('[data-c]')?.dataset.c; if (!c) return; if (c === 'where') return glimpse(cur);
  if (c === 'drop') { if (cur.job) return toast('這一題還在回答，先停止。'); return setCur(null); }
  const o = cur; await view.show(o.page, o.rect, 'nearest'); controls(); if (cur !== o) return; // 重框: a new box that starts from the old frame; the old answers stay
  if (o.draft) { o.edit = true; drawBoxes(o.page); return keepScroll(boxPanel); }
  cur = { id: uid(), page: o.page, rect: [...o.rect], draft: true, edit: true, turns: [] }; capture(cur);
};
const send = q => (tab === 'paper' ? askPaper(q) : ask(cur, q));
$('chips').onclick = e => { const p = e.target.dataset.p; if (p) send(p); };
function grow() { const q = $('q'); if (!q.offsetParent) return; q.style.height = 'auto'; q.style.height = q.scrollHeight + 2 + 'px'; }
let draftTimer = 0;
/** What is typed goes along to the other editions of a lesson; the passage it is about stays in the edition it was selected in. */
const draftKey = d => (d.kind === 'lesson' ? 'lesson ' + d.id : d.sha256);
function saveDraft() { clearTimeout(draftTimer); if (doc) { const q = $('q').value, keep = mode === 'normal' || prefs.keepPrivate; LS.put('draft', draftKey(doc), keep && (q.trim() || quote) ? { q, quote, ...(quote && isLes() && { ed: doc.set.kind }) } : undefined, 40); } }
$('q').oninput = () => { grow(); if (target()?.job) composer(); clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 300); };
const enters = e => e.key === 'Enter' && (e.ctrlKey || (prefs.enter === 'send' && !e.shiftKey)) && !e.isComposing && e.keyCode !== 229;
$('q').onkeydown = e => { if (enters(e)) { e.preventDefault(); if ($('q').value.trim()) $('ask').requestSubmit(); } };
$('ask').onsubmit = e => {
  e.preventDefault(); const q = $('q').value, t = target();
  if (!q.trim()) { t?.job?.ctl.abort(); return; }
  $('q').value = ''; grow(); send(q); saveDraft();
};

let wheelZoom = 0, wheelTo = 0;
$('vp').addEventListener('wheel', e => { // Ctrl+wheel zooms at the pointer
  if (!doc || !e.ctrlKey) return; e.preventDefault();
  wheelTo = Math.max(0.25, Math.min(5, (wheelTo || view.scale) * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.0025))); const { clientX: x, clientY: y } = e;
  wheelZoom ||= requestAnimationFrame(() => { wheelZoom = 0; const z = wheelTo; wheelTo = 0; setZoom(z, x, y); });
}, { passive: false });

const find = setupFind($('find'), { doc: () => doc, page, repaint: () => { if (doc) drawBoxes(); }, chats: holding, open: openWords, paint: paintWords, show: (n, rects) => jump(() => view.show(n, rects[0], 'nearest')).then(controls) }); ready1 = true;
/** After a question the text box still has the keyboard, so holding B, H or S types. Once the mouse then presses on the page or an answer, it was meant as the tool: take the letters back. */
let typed = null;
addEventListener('pointerdown', e => {
  if (!typed || e.button || !e.target.closest?.('#pages,.a')) return; const { code, was } = typed, q = $('q'), put = () => { q.value = was; grow(); saveDraft(); };
  typed = null; q.blur(); put(); setTimeout(put); spring.down({ code });
}, true);
let reloading = 0; // F5 closes nothing: the same file comes back
addEventListener('keydown', e => {
  if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.code === 'KeyR')) reloading = Date.now();
  const keep = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyS'; if (keep) e.preventDefault();
  const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !e.repeat;
  if (host && (e.key === 'F11' || (ctrl && /^Key[WN]$/.test(e.code)))) { e.preventDefault(); return host.tell({ do: e.key === 'F11' ? 'full' : e.code === 'KeyW' ? 'close' : 'new' }); }
  if ($('dlg').open || $('prefs').open) return;
  if (ctrl && e.code === 'KeyO') { e.preventDefault(); return pick(); }
  if (keep) { if (doc && !e.repeat) savePdf(); return; }
  if (!e.repeat) typed = e.target === $('q') && /^Key[BHS]$/.test(e.code) && !(e.ctrlKey || e.metaKey || e.altKey) && !e.target.readOnly ? { code: e.code, was: e.target.value } : null;
  if (doc && (e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyF') { e.preventDefault(); map.show(false); const s = pageSelection(view, $('pages'))?.text || answerSelection()?.text; return find.open(s?.length < 80 ? s : ''); }
  if (doc && find.on && e.key === 'F3') { e.preventDefault(); return find.next(e.shiftKey ? -1 : 1); }
  if (doc && e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); return goBack(); }
  const typing = e.target.closest?.('textarea,input,select');
  if (map.on && !typing && !listOn && !peek.on && map.key(e)) return e.preventDefault();
  if (e.key === 'Escape') {
    if (peek.on) peek.close(); else if (listOn && doc && !$('chead').hidden) showList(false); else if (doc && !$('empty').hidden) startPage(false); else if (drag) endDrag(true); else if (typing) e.target.blur();
    else if (pop) closePop(); else if (selMode) setMode(false); else if (penMode) setPen(false); else if (find.on) find.close(); else if (mark) { mark = null; drawBoxes(); } else if (cur?.edit) setCur(null); else if (full) host.tell({ do: 'full' });
    return;
  }
  if (!typing && (e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey && undos.length) { e.preventDefault(); return undos.pop()(); }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ',') { e.preventDefault(); return settings.open(); }
  if (!doc) return;
  if (penMode && /^Digit[1-6]$/.test(e.code)) { e.preventDefault(); return setColor(Object.keys(PENS)[e.code.at(-1) - 1]); }
  if (spring.down(e)) return e.preventDefault();
  const v = $('vp'), by = k => view.by(k * (v.clientHeight - 60)), act = { t: () => drawer($('nav').hidden), T: () => drawer($('nav').hidden), ArrowRight: () => turn(1), ArrowLeft: () => turn(-1), ArrowDown: () => view.by(60), ArrowUp: () => view.by(-60), PageDown: () => by(1), PageUp: () => by(-1), Home: () => jump(() => go(1)), End: () => jump(() => go(doc.pages)), '+': () => zoomBy(1), '=': () => zoomBy(1), '-': () => zoomBy(-1), 0: () => setZoom('fit') }[e.key];
  if (e.key === ' ' && !e.target.closest?.('button,a,summary')) { e.preventDefault(); return by(e.shiftKey ? -1 : 1); }
  if (act) { e.preventDefault(); act(); }
});
addEventListener('keyup', e => { if (typed?.code === e.code) typed = null; spring.up(e); });

/* panel width */
/** `w`: pixels drawn by hand, or the name of a width that follows the window. */
const sideWidth = w => { if (WIDTHS[w]) $('side').style.setProperty('--side', WIDTHS[w]); else if (+w) $('side').style.setProperty('--side', Math.round(Math.max(320, Math.min(innerWidth * 0.7, w))) + 'px'); else $('side').style.removeProperty('--side'); };
$('grip').onpointerdown = e => { $('grip').setPointerCapture(e.pointerId); $('grip').classList.add('on'); e.preventDefault(); };
$('grip').onpointermove = e => { if ($('grip').classList.contains('on')) sideWidth(prefs.panel === 'left' ? e.clientX : innerWidth - e.clientX); };
$('grip').onpointerup = $('grip').onpointercancel = () => { $('grip').classList.remove('on'); LS.set('side', $('side').offsetWidth); };
$('grip').ondblclick = () => { sideWidth(0); LS.set('side', 0); };
sideWidth(LS.get('side', 0));
const lay = setupLayout($('bLay'), $('laym'), { parts: () => (isLes() && doc.set.kind !== 'base' && 'lessonOff' in prefs ? doc.parts() : []), width: () => LS.get('side', 0), setWidth: w => { sideWidth(w); LS.set('side', w === 'slim' ? 0 : w); if ($('side').hidden && doc) side(true); }, failed: e => toast('設定沒有存下來：' + e.message) });

/* settings */
const settings = setupSettings($('prefs'), {
  plans: () => plans, inMenu, reload: status, day, restored: () => start(), noted: () => composer(),
  /** The page comes again in another language, unless something is still being answered. */
  async language(ui) { if (jobs.size) { toast('還有題目在回答，答完再換語言。'); return false; } await setPrefs({ ui }); reloading = Date.now(); location.reload(); return true; },
});
$('bSet').onclick = () => settings.open();
onPrefs(keys => {
  if (keys.includes('defaultModel') && prefs.defaultModel) { model = prefs.defaultModel; warn(); }
  if (keys.includes('mode') && !chat && !boxMode(cur)) { aside = null; turnTo(prefs.mode); }
  if (keys.includes('askMarks') && doc) drawBoxes();
  if (keys.includes('lessonOff') && isLes()) relaid({ off: prefs.lessonOff });
  if (keys.some(k => ['spread', 'cover', 'flow'].includes(k))) { // a whole page at a time is what turning sideways is for
    const to = pageLook(), z = view.zoom, turned = keys.includes('flow') && typeof z !== 'number' && doc; view.arrange(to, turned ? (to.across ? 'page' : 'fit') : z); if (doc) { if (turned) LS.set(zoomKey(), view.zoom); closePop(); peek.close(); controls(); }
  }
  looks(); if (keys.every(k => ['selTool', 'pen'].includes(k))) return;
  menu(); composer(); fitTex($('log')); fitTex($('plog')); if (keys.includes('mode') || keys.includes('keepPrivate')) keepScroll(panel); if (keys.some(k => k.endsWith('Ask')) && target()?.job) fillJob(target());
});
{ // theme and model used to be kept in the browser
  const old = Object.fromEntries(['theme', 'model'].map(k => [k, LS.get(k)]).filter(([, v]) => v)), forget = () => { for (const k of Object.keys(old)) localStorage.removeItem('kgr.' + k); };
  if (Object.keys(old).length) { model = old.model || model; setPrefs(old).then(forget, () => { }); }
}
new ResizeObserver(() => { if (doc) controls(); fitTex($('log')); fitTex($('plog')); }).observe($('stage'));
document.fonts.addEventListener('loadingdone', () => { fitTex($('log')); fitTex($('plog')); }); // the first formulas are measured before their letters have arrived
addEventListener('beforeunload', e => {
  closePop(); savePlace(); saveDraft(); if (host) return; // the program asks before it closes a window
  const ask = nag() && Date.now() - reloading > 1500; if (jobs.size || ask) e.preventDefault();
  if (ask) setTimeout(() => { if (nag() && !$('dlg').open) ask4pdf('close'); }, 300); // reached only when the reader chose to stay
});

/* ---------- inside the Windows program ---------- */
let full = false, closing = false;
/** Private questions are dropped here, because the program may be gone before the page is told to leave. */
/** `idle`: a window that was only waiting for an answer. The program closes it then, unless it has been opened again meanwhile. */
async function bye() { const how = closing ? 'idle' : 'bye'; await Promise.race([leaving(), new Promise(ok => setTimeout(ok, 1000))]); host.tell({ do: how, busy: false }); }
async function mayClose() {
  host.tell({ do: 'heard' }); closing = false; closePop(); $('prefs').close(); savePlace(); saveDraft(); if (doc) LS.set('last', doc.sha256); // the window closed last is the one that comes back
  if ($('dlg').open && !save.busy) { host.tell({ do: 'stay' }); return toast('先處理完這個視窗，再關閉閱讀器。'); }
  if (nag() && await ask4pdf('close') === 'cancel') return host.tell({ do: 'stay' });
  if (!jobs.size) return bye(); closing = true; host.tell({ do: 'bye', busy: true });
}
const bar = () => { const s = getComputedStyle(document.documentElement), v = k => s.getPropertyValue(k).trim(); host.tell({ do: 'look', bar: v('--panel'), desk: v('--desk'), ink: v('--ink'), dark: document.documentElement.dataset.t === 'night' }); };
if (host) {
  document.documentElement.dataset.app = ''; new MutationObserver(bar).observe(document.documentElement, { attributeFilter: ['data-t'] }); bar();
  host.ready({
    open: async (m, handle) => { if (doc?.path === m.path) return; open(await handle.getFile(), handle, m.path); },
    say: m => (doc ? toast(m.text) : ($('emsg').textContent = m.text, $('emsg').hidden = false)),
    resume: async () => { const o = prefs.resume && !doc && (await files.recent()).find(x => x.sha === LS.get('last')); if (o) reopen(o); },
    closing: mayClose, back: () => { closing = false; }, full: m => { full = m.on; },
  });
}

/* ---------- start page ---------- */
// It shows what the reader does: a formula in a frame on a page, and an answer that points back to a line.
$('spec').innerHTML = `<div class="sheet"><s></s><s></s><s class="hl"></s><s class="w6"></s><div class="fr"><i class="nw"></i><i class="ne"></i><i class="sw"></i><i class="se"></i>${math('H(s)=\\frac{g_mR_D\\,(1+s/\\omega_z)}{(1+s/\\omega_{p1})(1+s/\\omega_{p2})}', true)}</div><s></s><s></s><s class="w8"></s><s></s><s></s><s></s><s class="w6"></s></div>
 <div class="say"><p>零點在 ${math('\\omega_z')}，高頻增益從這裡開始往上，到 ${math('\\omega_{p1}')} 才平下來。<span class="ct">第 3 頁</span></p></div>`;
/** Of the editions of a lesson only the one that was read last. */
const once = list => list.filter((o, i) => !o.lesson || list.findIndex(x => x.lesson?.id === o.lesson.id) === i);
function placed(sha) { const p = LS.get('pos', {})[sha]; return p?.n || p || 1; }
/** How far a file was read, in words. */
const farOf = (o, n) => (o.pages > 1 ? `第 ${n} 頁，共 ${o.pages} 頁` : o.kind === 'image' || /\.(png|jpe?g|webp)$/i.test(o.name) ? '圖片' : '共 1 頁');
const isBook = o => !!o.lesson || o.kind === 'lesson';
/** The first page of a file, small; lines on white until there is a picture. */
const coverHtml = o => `<span class="hcov${isBook(o) ? ' bk0' : ''}">${pics.cover(o.sha) ? `<img src="${pics.cover(o.sha)}" alt="">` : ''}</span>`;
/** One file in a list: how far it was read, and what was done with it. */
function fileRow(o, c = {}) {
  const n = Math.min(placed(o.sha), o.pages), done = [c.marks && `${c.marks} 條畫線`, c.asks && `${c.asks} 題`].filter(Boolean).join('，');
  return `<button type="button" data-sha="${esc(o.sha)}" title="${esc(o.path || o.name)}">${coverHtml(o)}<span><b>${esc(o.name)}</b><small>${o.kind === 'lesson' ? '教材' : farOf(o, n)}${done ? '，' + done : ''}</small>${o.pages > 1 ? `<i class="pr"><i style="width:${n / o.pages * 100}%"></i></i>` : ''}</span><time>${day(o.at)}</time></button>`;
}
/** The file on the right of the start page: the page it was left at, with what was drawn on it, how far that is, and the last question. */
async function fileLook(o, c = {}, go = e => choose(o, e)) {
  const p = isBook(o) ? null : await pics.page(o.sha), many = o.pages > 1, n = many ? Math.min(placed(o.sha), o.pages) : 1, q = c.last?.q, done = [c.marks && `${c.marks} 條畫線`, c.asks && `${c.asks} 題`].filter(Boolean).join('，'); if (!p) drawLater(o);
  const at = ([x, y, w, h]) => `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%`, name = o.title || p?.title || pics.heading('', o.name), open = many && n > 1 ? `從第 ${n} 頁接著讀` : '打開';
  return {
    open, press: e => { if (e.target.closest('[data-open]')) go(e); },
    leaf: isBook(o) ? `<span class="hbk"><b>${esc(name)}</b></span>` : p ? `<span class="pgi" style="aspect-ratio:${p.w}/${p.h};--r:${p.w / p.h}"><img src="${p.src}" alt="">${p.marks.map(([k, ...r]) => `<s class="mk c-${esc(k)}" style="${at(r)}"></s>`).join('')}${p.boxes.map(r => `<i class="hbx" style="${at(r)}"></i>`).join('')}</span>` : '<span class="pgi none" style="aspect-ratio:210/297;--r:.707"></span>',
    tell: `<h2>${esc(name)}</h2>${name === pics.heading('', o.name) ? '' : `<p class="fn">${esc(o.name)}</p>`}<p>${isBook(o) ? '教材' : farOf(o, n)}${done ? '，' + done : ''}</p>${many ? `<i class="pr"><i style="width:${n / o.pages * 100}%"></i></i>` : ''}${q ? `<div class="hq"><span>${c.last.page ? `上次框第 ${c.last.page} 頁問` : '上次問'}</span><p>${esc(q)}</p></div>` : ''}<div class="ws" data-it="${esc(JSON.stringify(itemOf(o)))}"><button type="button" class="pri" data-open>${open}</button>${shelves.on ? `<button type="button" class="ln" data-put>${icon('shelf')}放進工作區</button>` : ''}</div>`,
  };
}
/**
 * Files from before there were pictures get theirs while nobody waits for anything: one at a time, and only when they can be read without asking.
 * Never while 匿名 is on, nor for a file that was only read in it. An older version did not write that down: there, something kept from a normal conversation has to show it.
 */
const openly = r => !!(r?.chats?.some(c => c.turns.length && modeOf(c) === 'normal') || r?.boxes?.some(b => boxMode(b) === 'normal'));
const waiting = [], tried = new Set(); let filling = false;
function drawLater(o) { if (isBook(o) || tried.has(o.sha)) return; tried.add(o.sha); waiting.push(o); if (!filling) drawAll(); }
async function drawAll() {
  filling = true; await pics.ready();
  while (waiting.length && !$('empty').hidden) {
    const o = waiting.shift(), was = await files.find(o.sha); if (mode === 'private' || was?.quiet) { tried.delete(o.sha); continue; } await new Promise(ok => (window.requestIdleCallback || setTimeout)(ok, { timeout: 1000 }));
    try {
      const { doc: r } = await api('doc', { sha256: o.sha }); if (was?.quiet === undefined && (was?.at || LS.get('pos', {})[o.sha]) && !openly(r)) { tried.delete(o.sha); continue; }
      const known = o.handle ? o : was, h = host && o.path ? (await host.peek(o.path)).handle : known?.handle && await files.allowed(known) === 'granted' ? known.handle : null, f = await h?.getFile(); if (!f || f.size > 8e7 || $('empty').hidden) continue;
      const d = await openFile(f, limits); try { if (d.sha256 !== o.sha || mode === 'private') continue; await pics.take(d, Math.min(placed(o.sha), d.pages), { boxes: (r?.boxes || []).filter(b => boxMode(b) === 'normal'), marks: r?.marks || [] }); } finally { d.close(); }
      for (const e of document.querySelectorAll(`#home [data-sha="${CSS.escape(o.sha)}"] .hcov`)) e.outerHTML = coverHtml(o); hub.fresh();
    } catch (e) { console.warn(e); }
  }
  filling = false;
}
async function start() {
  const [all] = await Promise.all([files.recent(), shelves.load(), pics.ready()]), list = once(all).slice(0, 12), e = $('recent'); shelves.paint();
  const { counts } = list.length ? await api('counts', { list: list.map(o => (o.lesson && !stale ? { sha: o.sha, lesson: o.lesson.id } : o.sha)) }).catch(() => ({ counts: {} })) : { counts: {} };
  les.start(day, shelves.on).then(n => hub.has({ lessons: n || (has.lessons ? 0 : false) }));
  e.innerHTML = `<div class="rl">${list.map(o => `<div class="ri" data-v="${esc(o.sha)}" ${carry(o)}>${fileRow(o, counts[o.sha])}${shelves.on ? putBtn.replace('sq put', 'sq b2') : ''}<button type="button" class="sq" data-rm="${esc(o.sha)}" aria-label="從清單拿掉" title="從清單拿掉，不會刪檔案">${icon('close')}</button></div>`).join('')}</div>`;
  e.onclick = async x => { const b = x.target.closest('button'); if (!b) return; if (b.dataset.rm) { await files.drop(b.dataset.rm); return start(); } const o = list.find(v => v.sha === b.dataset.sha); if (o) choose(o, x); };
  hub.look('recent', r => { const o = list.find(v => v.sha === r.dataset.v); return o && fileLook(o, counts[o.sha]); }); hub.has({ recent: list.length || false }); for (const o of list) if (!pics.cover(o.sha)) drawLater(o);
  let was; try { was = sessionStorage.getItem('kgr.open'); } catch { } const o = list.find(x => x.sha === was);
  if (o && !doc && !opening && !host) reopen(o, false); // the page was only reloaded
}
looks(); $('stage').dataset.pen = prefs.pen;
const asked = new URLSearchParams(location.search);
if (asked.get('print')) printLesson(asked); else {
  menu(); panel(); status(); freshness();
  api('backup/late').then(({ days }) => { const today = new Date().toDateString(); if (days < 3 || LS.get('bkTold', '') === today) return; LS.set('bkTold', today); toast(`備份已經 ${days} 天沒有更新。`, '看原因', () => settings.open('backup')); }, () => { }); // an older server has none
  if (asked.get('lesson')) { history.replaceState(null, '', '/'); openLes(asked.get('lesson'), asked.get('kind') || 'textbook').then(() => { if (!doc) start(); }); } else start();
}
