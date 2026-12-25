// What the reader does with a lesson besides reading it: which edition and language, where a statement comes from,
// and carrying an answer or a wish back into the lesson.
import { carry, putBtn } from './shelves.js';
import { api, blobOf } from './api.js';
import { lessonDoc, NAMES } from './lesson.js';
import { KINDS, SOURCES, context, fill } from './lesson-core.js';
import { esc, icon, math, STATUS, statusTag } from './render.js';
import { has } from './prefs.js';

const EDS = Object.keys(KINDS), LANG = { zh: ['中文', '中英對照'], both: ['中英', '英文'], en: ['EN', '中文'] }, NEXT = { zh: 'both', both: 'en', en: 'zh' };
/** Questions offered about a selected passage, and while nothing has been asked yet. */
export const QUOTED = ['用白話解釋', '為什麼會這樣？', '舉一個有數字的例子'];
export const first = off => ['用更白話的方式講一次', '舉一個有數字的例子', ...(off?.includes('q') ? [] : ['出一題考我']), '哪些說法沒有出處？'];

/** @param {{kind:string, lang:string, notes:boolean}} set  the edition that is wanted; the first there is, when it does not exist */
export async function openLesson(id, set) {
  const data = await api('lesson', { id }), kind = set.kind === 'base' || data.eds[set.kind] ? set.kind : EDS.find(k => data.eds[k]) || 'base';
  return lessonDoc(data, { ...set, kind }, { file: name => blobOf(`lesson/${id}/${name}`) });
}

/** ?lesson=…&print=1: only the pages, for pictures of them. */
export async function printLesson(q) {
  document.body.classList.add('print'); if (q.get('dark')) document.documentElement.dataset.t = 'night';
  try { const d = await openLesson(q.get('lesson'), { kind: q.get('kind') || 'textbook', lang: q.get('lang') || 'zh', notes: true }), h = document.getElementById('pages'); h.hidden = false; h.dataset.doc = 'lesson'; h.dataset.ed = d.set.kind; await d.print(h); await new Promise(r => setTimeout(r, 300)); document.body.dataset.lesson = 'ready'; }
  catch (e) { document.body.dataset.lesson = 'failed'; throw e; }
}

const $ = i => document.getElementById(i), on = d => d?.kind === 'lesson';
const order = (id, title, kind) => `用「做教材」幫「${title}」（${id}）寫${NAMES[kind]}版。底稿不變，寫完跑檢查。`;

/**
 * @param {object} o  from app.js: doc(), where(), open(id, kind, {facts}), relaid(patch, fresh, block), show(n, y), ask(about), peek, dialogs,
 *                    toast, did, copy, answered(chat), model(), who(), busy(), pdf(source, page, quote)
 */
export function setupLesson(o) {
  const doc = o.doc;
  /** The block at the top of the window, a little below the edge. */
  const top = () => { const d = doc(), w = o.where(); return on(d) && w ? d.meant(d.blockAt(w.n, w.y + 0.02)) : null; };

  /* ---------- top bar ---------- */
  const faults = (d, k = d.set.kind) => d.data.errors.filter(e => e.file === k + '.json'), missed = (d, k = d.set.kind) => { const b = d.data.behind[k]; return b && !b.never ? [...b.changed, ...b.added] : []; };
  /** Does the open edition have a dot that needs explaining? What waits in the sheet is listed on its own pages. */
  const matters = d => faults(d).length + missed(d).length > 0;
  const close = () => { $('whym').hidden = true; $('bWhy').setAttribute('aria-expanded', 'false'); };
  /** Behind the dot: what is wrong, and the ways to get rid of it. */
  function reasons() {
    const m = $('whym'), d = doc(); if (!m.hidden) return close(); const { id, data, set } = d, name = NAMES[set.kind], bad = faults(d), late = missed(d), cx = context(data.base, data.eds[set.kind]), about = k => { const n = k.slice(2), x = d.fact(n), t = x?.zh || x?.tex ? fill(x.zh || x.tex, 'zh', cx) : `${{ v: '數值', g: '圖', f: '內容' }[k[0]]} ${n}`; return t.length > 80 ? t.slice(0, 80) + '…' : t; };
    const some = (l, f) => `<ul>${l.slice(0, 5).map(x => `<li>${esc(f(x))}</li>`).join('')}${l.length > 5 ? `<li>還有 ${l.length - 5} 個</li>` : ''}</ul>`;
    m.innerHTML = (o.outdated() ? '<p class="fg">KG Reader 更新過了但還沒重開，這裡的檢查可能是舊的。先重開，橘點可能就會消失。</p>' : '')
      + (bad.length ? `<h4>檢查找到 ${bad.length} 個地方要改</h4>${some(bad, e => (e.at ? `${e.at}：` : '') + e.text)}<button type="button" class="ln" data-w="fix">${icon('copy')}複製，貼給 agent 修</button>` : '')
      + (late.length ? `<h4>底稿有 ${late.length} 處改動，${name}版還沒跟上</h4>${some(late, about)}<div class="acts"><button type="button" class="ln" data-w="catch">${icon('copy')}複製，請 agent 更新</button><button type="button" class="ln" data-w="seen">這一版不用改</button></div>` : '');
    m.onclick = async e => {
      const w = e.target.closest('[data-w]')?.dataset.w; if (!w) return; close(); const head = `「${data.base.title.zh}」（${id}）的${set.kind === 'base' ? name : `${name}版`}`;
      if (w === 'fix') return o.copy(`用「做教材」修${head}，再跑檢查。要改的地方：\n${bad.map(x => `- ${x.at ? x.at + '：' : ''}${x.text}`).join('\n')}`, '已複製，貼給 Claude Code 或 Codex。');
      if (w === 'catch') return o.copy(`用「做教材」讓${head}跟上底稿，寫完跑檢查並標成寫好。底稿改過的是：${late.map(x => x.slice(2)).join('、')}`, '已複製，貼給 Claude Code 或 Codex。');
      try { await o.relaid({}, await api('lesson/seen', { id, kind: set.kind })); undoable(id, `${name}版已標成跟上底稿。`); } catch (x) { o.toast(x.message); }
    };
    m.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); $('bWhy').focus(); } };
    m.hidden = false; $('bWhy').setAttribute('aria-expanded', 'true'); const r = $('bWhy').getBoundingClientRect(); m.style.left = Math.max(6, Math.min(r.left - 40, innerWidth - m.offsetWidth - 6)) + 'px'; m.style.top = r.bottom + 6 + 'px'; m.querySelector('button')?.focus();
  }
  $('bWhy').onclick = reasons;
  function heads() {
    const d = doc(), is = on(d); for (const i of ['eds', 'bLang']) $(i).hidden = !is; $('bNote').hidden = !is || d.set.kind !== 'slides'; for (const i of ['tAsk', 'bSel']) $(i).hidden = is; close(); $('bWhy').hidden = !is || !matters(d); if (!is) return;
    if (matters(d)) { $('bWhy').title = '這一版有地方要處理'; $('bWhy').setAttribute('aria-label', '這一版有地方要處理'); }
    const { data, set } = d, why = k => { const bad = data.errors.filter(e => e.file === k + '.json'); if (bad.length) return bad.length === 1 ? `要改一個地方：${bad[0].text}` : `有 ${bad.length} 個地方要改`; if (k === 'base') return data.pending.length ? `有 ${data.pending.length} 處改動等你看` : ''; const b = data.behind[k], n = b && !b.never ? b.changed.length + b.added.length : 0; return n ? `底稿有 ${n} 處改動，這一版還沒跟上` : ''; };
    $('eds').innerHTML = [...EDS.filter(k => data.eds[k]), 'base'].map(k => { const w = why(k); return `<button type="button" role="tab" data-ed="${k}" aria-selected="${k === set.kind}"${w ? ` title="${esc(w)}"` : ''}>${NAMES[k]}${w ? '<i></i>' : ''}</button>`; }).join('');
    const [now, next] = LANG[set.lang]; $('bLang').innerHTML = `${icon('lang')}<b>${now}</b>`; $('bLang').title = `換成${next}`; $('bNote').setAttribute('aria-pressed', set.notes);
  }
  $('eds').onclick = e => { const k = e.target.closest('[data-ed]')?.dataset.ed, d = doc(); if (!k) return; if (k === d.set.kind) return matters(d) ? reasons() : undefined; const w = o.where(); o.open(d.id, k, { facts: (w.n === 1 && w.y < 0.05) || (k === 'base' && d.data.pending.length) ? [] : d.around(top()) }); };
  $('bLang').onclick = () => o.relaid({ lang: NEXT[doc().set.lang] }); $('bNote').onclick = () => o.relaid({ notes: !doc().set.notes });

  /* ---------- a look at a source, a figure, a formula ---------- */
  function sourceHtml(d, key, of) {
    const s = d.data.base.sources[key] || {}, kg = d.data.kg[key], from = of ? d.sources(of).filter(x => x.key === key) : [], lost = new Set(kg?.lost || []);
    const tag = s.kind === 'kg' ? (kg?.missing ? `<span class="tg w">${SOURCES.kg} 已經沒有這一頁</span>` : statusTag(kg?.status)) : s.kind === 'qa' ? '<span class="tg w">未查證</span>' : '';
    const said = s.kind === 'qa' ? [...new Set((of ? d.facts(of) : []).flatMap(f => d.fact(f)?.src || []).filter(x => x.s === key && x.q).map(x => x.q))].map(q => `<p class="lk">你問的：${esc(q)}</p>`)
      : from.filter(x => x.q).map(x => `<blockquote>${esc(x.q)}${x.p ? `<small>PDF 第 ${esc(x.p)} 頁</small>` : ''}${lost.has(x.q) ? `<small class="fg">${SOURCES.kg} 改過，已經找不到這句</small>` : ''}</blockquote>`);
    const note = s.kind === 'syn' ? '寫教材的人自己的說明，沒有出處。' : s.note || '';
    return `<div class="tx sr"><p class="hd">${esc(s.kind === 'kg' ? kg?.title || s.title : s.kind === 'syn' ? '解說' : s.title || '')} ${tag}</p>${said.join('')}${note ? `<p>${esc(note)}</p>` : ''}</div>`;
  }
  function refLook(d, k) {
    const [kind, key] = k.split(':'), head = `<p>${esc(d.label(k))}</p>`;
    if (kind === 'fig') { const n = document.createElement('div'); n.className = 'leaf lkf'; n.append(d.drawing(key, 400, 170)); const c = d.caption(key); if (c) n.insertAdjacentHTML('beforeend', `<p class="lk">${c}</p>`); return { html: head, node: n }; }
    if (kind === 'eq') return { html: `${head}<div class="tex lkf">${math(d.eq(key), true)}</div>` };
    const b = d.block(d.goal(k)), l = d.set.lang === 'en' ? 'en' : 'zh'; return b?.[l] ? { html: `${head}<div class="tx">${d.html(b[l], l)}</div>` } : null;
  }
  /** What the mouse is on, if a lesson has something to show about it. */
  function over(e) {
    const d = doc(), t = on(d) && e.target.closest?.('.rf1,[data-src]'); if (!t) return false;
    const { ref, src, of } = t.dataset; o.peek().over(`${ref || src} ${of || ''} ${d.data.ver}`, t.getBoundingClientRect(), async () => (ref ? refLook(d, ref) : { html: sourceHtml(d, src, of) })); return true;
  }

  /* ---------- clicks inside the pages ---------- */
  async function click(e) {
    const d = doc(); if (!on(d)) return; const hit = e.target.closest('[data-ans],.rf1,[data-src],[data-askfig],[data-les]'); if (!hit) return; const { ans, ref, src, of, askfig, les } = hit.dataset;
    if (ans) return o.toggled(d.toggle(ans));
    if (ref) { const at = d.find(d.goal(ref)); o.peek().close(); if (at) o.show(at.n, at.y); return; }
    if (askfig) { const b = d.blockOf(askfig) || 'fig-' + askfig; return o.ask({ page: d.find(b)?.n || o.where().n, text: d.figure(askfig), look: [b] }); }
    if (src) return source(d, src, of);
    if (les) { hit.disabled = true; try { await o.relaid({}, await api('lesson/' + les, { id: d.id })); undoable(d.id, les === 'fix' ? '底稿已固定。' : '已退回固定的內容。'); } catch (x) { hit.disabled = false; o.toast(x.message); } }
  }
  async function source(d, key, of) {
    const s = d.data.base.sources[key] || {}, from = of ? d.sources(of).filter(x => x.key === key) : []; o.peek().close();
    if (s.kind === 'ext' && /^https?:\/\//.test(s.url || '')) return window.open(s.url, '_blank', 'noopener,noreferrer');
    try {
      if (s.kind === 'kg') { const { page } = await api('lesson/kg', { id: d.id, key }); if (doc() === d) o.dialogs.page(page, from.map(x => x.q).filter(Boolean), STATUS[page.status] || page.status); }
      if (s.kind === 'doc') await o.pdf({ id: d.id, key, ...s }, from[0]?.p, from[0]?.q);
    } catch (x) { o.toast(x.message); }
  }

  /* ---------- taking something in ---------- */
  const undoable = (id, text) => o.did(text, async () => { try { const r = await api('lesson/undo', { id }); if (on(doc()) && doc().id === id) await o.relaid({}, r); o.toast('已復原。'); } catch (x) { o.toast(x.message); } });
  const asked = (d, look) => { const l = [...new Set(look)].filter(b => d.block(b) || d.fact(b)).slice(0, 5); return { id: d.id, kind: d.set.kind, look: l, from: [...new Set(l.flatMap(d.facts))], model: o.model() }; };
  const change = (d, ask, more) => ({ ask, html: d.html, eq: d.eq, who: o.who(), ...more, done: async r => { const { chat, ...fresh } = r; if (chat) o.answered(chat); if (doc() === d) await o.relaid({}, fresh, r.at); undoable(d.id, '教材改好了。'); } });
  /** From an answer about this lesson. */
  function update(chat, t) { const d = doc(); o.dialogs.lesson(change(d, { ...asked(d, t.look || []), question: t.question, answer: t.answer, quote: t.quote?.text, key: { sha: chat.sha || d.sha256, chatId: chat.id, turnId: t.id } })); }
  /** From selected words: say what should be different, or write it. */
  function rewrite(text, look) {
    const d = doc(), a = asked(d, look), one = a.look.length === 1 && a.look[0], b = one && d.block(one), f = one && !b && d.fact(one), pick = x => ({ t: x.t === 'eq' ? 'eq' : 'p', zh: x.zh || '', en: x.en || '' });
    if (!a.look.length) return o.toast('這裡不是內文，請交給 agent 改。');
    const own = f ? { change: { facts: [{ op: 'change', id: one, ...pick(f), t: f.t === 'eq' ? 'eq' : 'claim', tex: f.tex || '' }], blocks: [] }, was: { facts: [f], blocks: [] } } : b && b.zh && !['fig', 'eq', 'list', 'table'].includes(b.t) ? { change: { facts: [], blocks: [{ op: 'replace', at: one, ...pick(b), use: d.facts(one) }] }, was: { facts: [], blocks: [b] } } : null;
    o.dialogs.wish(change(d, { ...a, question: '', quote: text }, { own }));
  }

  /* ---------- the agent writes while the lesson is open ---------- */
  let looking = false, rest = 0;
  async function look() {
    const d = doc(); if (!on(d) || looking || document.hidden || o.busy() || rest-- > 0) return; looking = true; rest = 0;
    try {
      if ((await api('lesson/ver', { id: d.id })).ver === d.data.ver) return; const f = await api('lesson', { id: d.id }); if (doc() !== d || o.busy() || (d.set.kind !== 'base' && !f.eds[d.set.kind])) return;
      await o.relaid({}, f); o.toast('教材更新了。');
    } catch { rest = 8; } finally { looking = false; } // the agent may be in the middle of writing, or the reader is closing
  }
  setInterval(look, 4000); addEventListener('focus', look);

  /* ---------- start page ---------- */
  let known = [];
  async function list() { try { known = (await api('lessons')).list; } catch { /* the start page says so already */ } return known; }
  async function start(day, held) {
    const l = await list(), e = $('lessons'); if (!l.length && !has.lessons) return 0;
    const btn = (x, k) => (k === 'base' || x.kinds[k] ? `<button type="button" data-l="${esc(x.id)}" data-k="${k}"${k === 'base' && x.waiting ? ` title="有 ${x.waiting} 處改動等你看"` : x.kinds[k]?.late ? ' title="底稿改過，這一版還沒跟上"' : ''}>${NAMES[k]}${(k === 'base' && x.waiting) || x.kinds[k]?.late ? '<i></i>' : ''}</button>` : `<button type="button" class="no" data-l="${esc(x.id)}" data-want="${k}" title="還沒寫。按一下複製要交代 agent 的話">${NAMES[k]}</button>`);
    e.innerHTML = l.length ? `<div class="rl">${l.map(x => `<div class="le" data-v="${esc(x.id)}"${held && !x.broken ? ' ' + carry({ id: x.id, name: x.title.zh, kind: 'lesson' }) : ''}>${held && !x.broken ? putBtn : ''}<button type="button" class="nm" data-l="${esc(x.id)}"><span class="hcov bk0"></span><span><b>${esc(x.title.zh || x.id)}</b><small${x.broken ? ' class="fg"' : ''}>${esc(x.broken || x.lede?.zh || '')}</small></span></button>${x.broken ? '' : `<div class="ek">${[...EDS, 'base'].map(k => btn(x, k)).join('')}<time>${day(x.at)}</time></div>`}</div>`).join('')}</div>`
      : `<p class="fine">要教材時，對 Claude Code 或 Codex 說「做教材：想學的主題」。寫好會列在這裡。</p>`;
    const press = e.onclick = x => { const b = x.target.closest('[data-l]'), it = b && l.find(v => v.id === b.dataset.l); if (!it) return; if (b.dataset.want) return o.copy(order(it.id, it.title.zh, b.dataset.want), '已複製，貼給 Claude Code 或 Codex。'); if (!it.broken) o.open(it.id, b.dataset.k || o.last(it.id)); };
    all.look = r => { const x = l.find(v => v.id === r.dataset.v), t = x && esc(x.title.zh || x.id); return !x || x.broken ? null : { press, open: '打開', leaf: `<span class="hbk" data-l="${esc(x.id)}"><b>${t}</b></span>`, tell: `<h2>${t}</h2><p>${esc(x.lede?.zh || '')}</p><div class="ws">${EDS.filter(k => x.kinds[k]).map((k, i) => `<button type="button" class="${i ? 'ln' : 'pri'}" data-l="${esc(x.id)}" data-k="${k}">${NAMES[k]}</button>`).join('')}</div>` }; };
    return l.length;
  }
  const all = { heads, close, over, click, update, rewrite, top, list, start };
  return all;
}
