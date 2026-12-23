// The dialogs that take an answer somewhere: into the notes, or into a lesson. Nothing is saved before the user confirms.
import { api } from './api.js';
import { esc, txt, fitTex, icon, math, statusTag } from './render.js';
import { md } from './md.js';
import { prefs } from './prefs.js';
import { host } from './host.js';

export function setupDialogs(dlg, { toast, saved }) {
  let ctl = null;
  const q = s => dlg.querySelector(s);
  dlg.addEventListener('close', () => { ctl?.abort(); ctl = null; dlg.innerHTML = ''; });
  dlg.addEventListener('click', e => { if (e.target.closest('[data-n]')) dlg.close(); });
  const show = (cls, title, body, foot) => {
    dlg.className = cls; dlg.innerHTML = `<h2>${title}<button class="sq" data-n aria-label="關閉">${icon('close')}</button></h2><div class="bd">${body}</div><div class="ft">${foot}</div>`;
    if (!dlg.open) dlg.showModal();
  };
  const error = m => { q('.sp').innerHTML = `<span class="fg" role="alert">${esc(m)}</span>`; };

  /** Ask the model for a draft; the dialog shows progress, and closing it stops the call. */
  async function draft(title, busyText, path, body, again) {
    show('sm', title, `<p class="wait">${busyText}</p>`, '<span class="sp"></span><button class="ln" data-n>停止</button>');
    const my = ctl = new AbortController();
    try { const d = await api(path, body, my.signal); return ctl === my ? d : null; }
    catch (e) {
      if (e.code === 'cancelled' || ctl !== my) return null;
      show('sm', title, `<p class="fg" role="alert">${esc(e.message)}</p>`, '<span class="sp"></span><button class="ln" data-n>關閉</button><button class="pri" data-again>重試</button>');
      q('[data-again]').onclick = again;
      return null;
    }
  }

  /** Asks for the folder of notes, once; `go` is what needed it. */
  async function notes(go, took, why = '') {
    const { usual = '' } = await api('notes').catch(() => ({}));
    show('sm', '存成筆記', `<p class="lead2">回答會存成 Markdown 檔，放在你選的資料夾裡。之後提問時，也會從這個資料夾找出相關的筆記一起看。原有的筆記不會被改動。</p>
      <label for="ntf">放在哪個資料夾</label><div class="bkf"><input type="text" id="ntf" maxlength="250" spellcheck="false" value="${esc(usual)}">${host ? '<button type="button" class="ln" data-f>選資料夾…</button>' : ''}</div><p class="stl">已經在用 Obsidian 的話，選你的 vault。</p>`,
    '<span class="sp"></span><button class="ln" data-n>取消</button><button class="pri" data-y>存在這裡</button>');
    if (why) error(why); const f = q('#ntf'), yes = q('[data-y]');
    if (host) q('[data-f]').onclick = async () => { const p = (await host.folder(f.value)).path; if (p && dlg.open) f.value = p; };
    f.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); yes.click(); } };
    yes.onclick = async () => {
      if (!f.value.trim()) return f.focus(); yes.disabled = true;
      try { const r = await api('notes', { folder: f.value }); Object.assign(prefs, r.settings); took(r.notes); dlg.close(); go(); } catch (x) { yes.disabled = false; error(x.message); }
    };
  }

  /**
   * A change to a lesson, next to what stands there now. Nothing is written before 接受.
   * @param {{ask:object, html:(s:string, lang:string)=>string, eq:(id:string)=>string, done:(r:object)=>void}} o  `ask` goes to the server as it is
   * @param {object} [given]  a change the reader writes without a model
   */
  async function lesson(o, retryNote = '', given = null) {
    const d = given || await draft('更新教材', '正在寫成一小段修改…', 'lesson/draft', { ...o.ask, retryNote }, () => lesson(o, retryNote)); if (!d) return;
    const change = structuredClone(d.change), was = { facts: [...d.was.facts], blocks: [...d.was.blocks] }; let edit = !!given, bad = d.problem;
    const lang = l => (l === 'en' ? ' class="en" lang="en"' : ''), says = x => (x.tex ? `<div class="tex">${math(x.tex, true)}</div>` : '') + ['zh', 'en'].filter(l => x[l]).map(l => `<p${lang(l)}>${o.html(x[l], l)}</p>`).join('');
    const shown = (x, k) => (k === 'blocks' && x.t === 'eq' ? `<div class="tex">${math(change.facts.find(f => f.id === x.use[0])?.tex || o.eq(x.use[0]), true)}</div>` : says(x));
    const field = (k, i, f, name, rows) => `<label>${name}<textarea rows="${rows}" data-e="${k}.${i}.${f}">${esc(change[k][i][f])}</textarea></label>`;
    const fields = (x, k, i) => (k === 'blocks' && x.t === 'eq' ? shown(x, k) : (x.t === 'eq' ? field(k, i, 'tex', '公式（LaTeX）', 2) : '') + field(k, i, 'zh', '中文', 5) + field(k, i, 'en', '英文', 5));
    const part = k => change[k].map((x, i) => {
      const old = was[k][i], swap = x.op === 'change' || x.op === 'replace', name = k === 'facts' ? (swap ? '底稿：更正這一條' : '底稿：新增一條') : swap ? '這一版：改寫這一段' : '這一版：在這段後面加';
      return `<section class="cg"><h3>${name}${change.facts.length + change.blocks.length > 1 ? `<button type="button" class="ln" data-rm="${k}.${i}">不要這項</button>` : ''}</h3><div class="cols${old ? '' : ' one'}">${old ? `<div class="was">${says(old) || '<p>（圖或公式）</p>'}</div>` : ''}<div class="bk">${edit ? fields(x, k, i) : shown(x, k)}</div></div></section>`;
    }).join('');
    const paint = () => {
      show('', '更新教材', part('blocks') + part('facts'), `<span class="sp">${txt(d.note || '')}</span><button class="ln" data-n>不要</button>${given ? '' : '<button class="ln" data-r>重寫</button>'}<button class="ln" data-w>${edit ? '看排版' : '修改文字'}</button><button class="pri" data-y>接受</button>`);
      if (bad && !edit) error(bad); fitTex(dlg);
      for (const x of dlg.querySelectorAll('[data-e]')) x.oninput = () => { const [k, i, f] = x.dataset.e.split('.'); change[k][i][f] = x.value; bad = ''; };
      for (const x of dlg.querySelectorAll('[data-rm]')) x.onclick = () => { const [k, i] = x.dataset.rm.split('.'); change[k].splice(+i, 1); was[k].splice(+i, 1); paint(); };
      q('[data-w]').onclick = () => { edit = !edit; paint(); };
      if (!given) q('[data-r]').onclick = () => lesson(o, [...change.facts, ...change.blocks].map(x => x.zh || x.tex || '').join('\n'));
      q('[data-y]').onclick = async e => {
        e.target.disabled = true;
        try { const r = await api('lesson/apply', { ...o.ask, change }); dlg.close(); o.done(r); } catch (x) { e.target.disabled = false; error(x.message); }
      };
    };
    paint();
  }
  /** What should be different about a passage; the reader can also write it without a model. */
  function wish(o) {
    show('sm', '改這段', `<blockquote class="qt">${esc(o.ask.quote)}</blockquote><label>要怎麼改<textarea id="wT" rows="3" maxlength="2000" placeholder="例如：講白話一點，補上為什麼"></textarea></label><div class="ws">${['更白話', '更短', '補一個數字例子', '補上推導'].map(x => `<button type="button" class="ln">${x}</button>`).join('')}</div>`,
      `<span class="sp"></span>${o.own ? '<button class="ln" data-w>自己改文字</button>' : ''}<button class="pri" data-y>請 ${esc(o.who)} 改寫</button>`);
    const t = q('#wT'), go = () => { const question = t.value.trim(); if (!question) return t.focus(); lesson({ ...o, ask: { ...o.ask, question } }); };
    t.focus(); t.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); } }; q('[data-y]').onclick = go; q('.ws').onclick = e => { if (e.target.nodeName === 'BUTTON') { t.value = e.target.textContent; go(); } };
    if (o.own) q('[data-w]').onclick = () => lesson({ ...o, ask: { ...o.ask, question: '自己改的文字' } }, '', o.own);
  }
  /** One of the user's notes, to read. The quoted sentences are marked and the first one is brought into view. */
  function page(p, quotes, status) {
    show('', `<span>${esc(p.title)} <span class="tg${p.status === 'reviewed' ? '' : ' w'}">${esc(status)}</span></span>`, `<div class="md kp">${md(p.body.replace(/^#\s+.*$/m, '').replace(/!\[\[[^\]]*\]\]/g, '').replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2').replace(/\[\[([^\]]*)\]\]/g, '$1'), n => `（第 ${n} 頁）`)}</div>`, `<span class="sp">${esc(p.path)}</span><button class="ln" data-n>關閉</button>`);
    fitTex(dlg); const root = q('.kp'), letters = [], keep = /[\p{L}\p{N}]/u; const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) if (!t.parentElement.closest('.katex-html')) for (let i = 0; i < t.data.length; i++) { const c = t.data[i].normalize('NFKC').toLowerCase(); if (keep.test(c)) letters.push([c, t, i]); }
    const all = letters.map(x => x[0]).join(''), found = quotes.map(s => { const w = [...s.normalize('NFKC').toLowerCase()].filter(c => keep.test(c)).join(''), at = w ? all.indexOf(w) : -1; if (at < 0 || all.length !== letters.length) return null; const r = document.createRange(), a = letters[at], z = letters[at + w.length - 1]; r.setStart(a[1], a[2]); r.setEnd(z[1], z[2] + 1); return r; }).filter(Boolean);
    if (globalThis.CSS?.highlights) CSS.highlights.set('kgr-quote', new Highlight(...found)); found[0]?.startContainer.parentElement.scrollIntoView({ block: 'center' });
  }
  const all = { notes, lesson, wish, page };
  return all;
}
