// 設定: every change takes effect and is saved at once, so there is no save button.
import { prefs, setPrefs, resetPrefs, has } from './prefs.js';
import { esc, icon, fitTex } from './render.js';
import { md } from './md.js';
import { host } from './host.js';
import { api } from './api.js';
import { PARTS } from './lesson-core.js';
import { partsOff } from './layoutmenu.js';
import { VENDOR, GOOGLE, state, step, press } from './ready.js';

const TABS = [['model', 'chip', '模型'], ['mode', 'tool', '模式與記憶'], ['answer', 'ask', '回答'], ['read', 'doc', '閱讀畫面'], ...(has.lessons ? [['lesson', 'book', '教材']] : []), ...(host ? [['app', 'win', '視窗與啟動']] : []), ['backup', 'cloud', '備份'], ['more', 'keys', '快捷鍵與資料']];
const EFFORT = [['low', '低'], ['medium', '中'], ['high', '高'], ['xhigh', '很高'], ['max', '最高']];
const KEYS = [['S', '選字工具列：問、解釋、翻譯、畫線'], ['H', '螢光筆：選字就畫上去'], ['B', '框選：拖一個框，按住 Shift 拖也可以'], ['1  –  6', '螢光筆開著時換顏色'], ['Ctrl F', '在整份檔案裡找字，F3 找下一個'], ['T', '目錄和畫線清單'], ['Alt ←', '回到跳走前的位置'], ['Ctrl Z', '復原畫線或刪除'], ['Ctrl S', '把畫線存進 PDF，另存或覆寫'],
  ['←  →', '上一頁、下一頁'], ['PgUp  PgDn', '捲一個畫面，空白鍵也可以'], ['+  −', '放大、縮小，Ctrl 加滾輪也可以'], ['0', '符合頁寬'], ['Ctrl Enter', '送出問題'], ['Ctrl O', '選檔'], ...(host ? [['Ctrl N', '開新視窗，Ctrl 加點最近的檔案也可以'], ['Ctrl W', '關掉這個視窗'], ['F11', '全螢幕']] : []), ['Esc', '關掉目前開著的工具'], [',', '打開設定']];
const SAMPLE = '等化器的高頻增益由 $\\omega_z$ 和 $\\omega_{p1}$ 的距離決定，拉太開會把 crosstalk 一起放大 [[3|peaking amplifies crosstalk]]。\n\n$$H(s)=\\frac{g_m R_D\\,(1+s/\\omega_z)}{(1+s/\\omega_{p1})(1+s/\\omega_{p2})}$$';

/** What is said about the folder of notes, and about what can be done with an answer. */
const SAID = {
  box: ['框選提問時找相關的筆記', '把相關的筆記一起送出，回答會標明哪些來自筆記。匿名模式不找。'],
  paper: ['提問整篇時找相關的筆記', '每次附上最相關的三則，和問題無關時它會略過。匿名模式不找。'],
  folder: '筆記', terms: '術語都保留英文。', kept: '關掉時，關閉或重新整理分頁就清掉。存成筆記的那一則會留在筆記資料夾。', lesson: '',
};

const get = k => k.split('.').reduce((o, x) => o[x], prefs);
const row = (title, help, control, cls = '') => `<div class="pf ${cls}"><div><b>${title}</b>${help ? `<small>${help}</small>` : ''}</div>${control}</div>`;
const seg = (k, label, opts, cls = '') => `<div class="seg ${cls}" role="radiogroup" aria-label="${label}">${opts.map(([v, t]) => `<label data-v="${v}"><input type="radio" name="p-${k}" data-k="${k}" value="${v}"${get(k) === v ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>`;
const sw = (k, label) => `<input type="checkbox" role="switch" class="tog" data-k="${k}" aria-label="${label}"${get(k) ? ' checked' : ''}>`;
let setup = null; // what the Windows program says about itself
const hsw = (k, label) => `<input type="checkbox" role="switch" class="tog" data-h="${k}" aria-label="${label}"${setup?.[k] ? ' checked' : ''}${setup ? '' : ' disabled'}>`;
const pick = (k, label, opts) => `<select class="pick" data-k="${k}" aria-label="${label}">${opts.map(o => (Array.isArray(o) ? `<option value="${esc(o[0])}"${get(k) === o[0] ? ' selected' : ''}>${esc(o[1])}</option>` : o)).join('')}</select>`;
const lines = (k, label) => `<label class="ln3"><span>${label}</span><textarea rows="${Math.max(3, get(k).length)}" data-k="${k}" maxlength="1700" spellcheck="false">${esc(get(k).join('\n'))}</textarea></label>`;

/** @param {{plans:()=>object, inMenu:(m:object)=>boolean, reload:()=>Promise<void>, day:(at:string)=>string, restored:()=>void, noted:()=>void, language:(ui:string)=>Promise<boolean>}} o */
export function setupSettings(dlg, { plans, inMenu, reload, day, restored, noted, language }) {
  let tab = 'model', timer = 0, late = null, typing = null;
  const q = s => dlg.querySelector(s);
  const say = m => { q('.sp').innerHTML = m ? `<span class="fg" role="alert">${esc(m)}</span>` : '改了馬上生效，也會記住。'; };
  const save = patch => setPrefs(patch).then(() => dlg.open && say(''), e => dlg.open && say('沒有存下來：' + e.message));
  const flush = () => { clearTimeout(timer); const f = late; late = null; f?.(); };

  function models(v) {
    const p = plans(), all = p.models.filter(m => m.vendor === v), item = m => `<label class="mi"><input type="checkbox" data-m="${esc(m.id)}"${inMenu(m) ? ' checked' : ''}><span><b>${esc(m.label)}</b><small>${esc(m.about)}</small></span></label>`;
    const now = all.filter(m => !m.older), old = all.filter(m => m.older), on = old.filter(inMenu).length, [look, said] = state(p[v]);
    return `<section class="ml"><h3>${VENDOR[v]}<span class="tg ${look}">${said}</span></h3>${step(v, p[v])}${v === 'gemini' && p[v]?.ok !== false ? `<p class="lead2">${GOOGLE}</p>` : ''}
      <div class="mg">${now.map(item).join('')}</div>${old.length ? `<details data-o="${v}"${on ? ' open' : ''}><summary>較舊的模型，${old.length} 個${on ? `，顯示 ${on} 個` : ''}</summary><div class="mg">${old.map(item).join('')}</div></details>` : ''}</section>`;
  }
  let bk = null, typed = ''; // the copy in another folder, as the server last told; `old`: it does not know about this yet
  const count = (at, n) => (at ? `${day(at)}，${n} 個檔案` : '還沒有');
  async function backup(path, body, said) {
    const b = dlg.querySelectorAll('.pb button'); for (const x of b) x.disabled = true;
    try { bk = await api('backup' + path, body); if (dlg.open && tab === 'backup') { paint(); say(''); if (said) q('.sp').textContent = said(bk); } }
    catch (e) { if (!bk && !body) bk = { old: true }; if (dlg.open && tab === 'backup') { paint(); if (body) say(e.message); } }
  }
  const WHY = { away: '找不到這個資料夾，雲端硬碟的程式可能沒開。打開之後會自己補上，這段時間的紀錄都還在這台電腦裡。', failed: '上次沒有複製完，可能是空間不夠或寫不進去。會自己再試。', bad: '有紀錄檔壞了，沒有拿去蓋掉備份裡好的那一份。' };
  /** A place on the disk: typed, or picked in the system's own dialog. */
  const place = (id, label, example, value, act, go) => `<div class="bkf"><input type="text" id="${id}" maxlength="250" spellcheck="false" aria-label="${label}" placeholder="${example}" value="${esc(value)}">${host ? `<button type="button" class="ln" data-find="${id}">選資料夾…</button>` : ''}<button type="button" class="ln" data-act="${act}">${go}</button></div>`;
  let other = false; // another folder for the notes is being chosen
  let notes = () => {
    const n = plans().notes, about = !n ? '選一個放 Markdown 筆記的資料夾，例如 Obsidian 的 vault。提問時會找出相關的筆記一起送出，回答也能存成新的筆記。原有的筆記不會被改動。' : n.missing ? `${esc(n.folder)}<br><span class="fg">現在找不到這個資料夾。</span>` : `${esc(n.folder)}${n.count == null ? '' : `，${n.count} 則`}`;
    return !n || other ? row('筆記資料夾', about, place('ntf', '筆記資料夾', '例如 D:\\Notes', '', 'nt-use', '用這個資料夾'), 'wide')
      : row('筆記資料夾', about, '<div class="bkf"><button type="button" class="ln" data-act="nt-other">換一個</button><button type="button" class="ln" data-act="nt-off">不用了</button></div>');
  };
  async function useNotes(folder, b) {
    b.disabled = true; if (folder) b.textContent = '讀取中…';
    try { const r = await api('notes', { folder }); Object.assign(prefs, r.settings); plans().notes = r.notes; noted(); other = false; if (dlg.open && tab === 'answer') { paint(); say(''); } } catch (e) { if (dlg.open && tab === 'answer') { b.disabled = false; b.textContent = '用這個資料夾'; say(e.message); } }
  }
  const choices = (k, first) => { const list = plans().models.filter(m => inMenu(m) || m.id === get(k)); return [['', first], ...list.map(m => [m.id, m.label])]; };
  const body = {
    model: () => `<p class="lead2">勾起來的會出現在提問欄的選單裡。名單來自你電腦上的 Claude Code、Codex 和 Antigravity CLI，更新後會跟著變。</p>${Object.keys(VENDOR).map(models).join('')}<p><button type="button" class="ln" data-act="reload">重新讀取模型和登入狀態</button></p>
      ${row('打開閱讀器時用', '', pick('defaultModel', '打開閱讀器時用的模型', choices('defaultModel', '上次選的模型')))}
      ${row('翻譯選取的文字時用', '可以換成比較快的模型，問答還是用選單裡的。', pick('translateModel', '翻譯時用的模型', choices('translateModel', '和選單一樣')))}
      ${row('Claude 思考強度', '越高想得越久、越準，也用掉越多額度。模型沒有那一級就用它最高的，翻譯最多用「中」。', pick('effort.claude', 'Claude 思考強度', [['', 'Claude 自己決定'], ...EFFORT]))}
      ${row('ChatGPT 思考強度', '', pick('effort.codex', 'ChatGPT 思考強度', [['', 'ChatGPT 自己決定'], ...EFFORT]))}
      ${row('Gemini 思考強度', '', pick('effort.gemini', 'Gemini 思考強度', [['', 'Gemini 自己決定'], ...EFFORT]))}`,
    mode: () => `${row('打開閱讀器時用', '隨時可以按問答欄右上角的匿名圖示切換，那只影響當時的對話，不會改這裡。', seg('mode', '打開閱讀器時用的模式', [['normal', '一般'], ['private', '匿名']]))}
      <h3 class="sec2">一般</h3><p class="lead2">用你電腦上的 Claude Code、Codex 或 Antigravity CLI 回答，工具、記憶、skill 和 MCP 都照你平常的設定。要先問你的動作，會在回答裡跳出來讓你決定。三家動手前要不要先問，在提問欄裡也能直接換。</p>
      ${row('工作資料夾', '它從這個資料夾開始找檔案，也會讀裡面的 CLAUDE.md、AGENTS.md 或 GEMINI.md。空白就用閱讀器自己的 workspace 資料夾。', `<input type="text" data-k="workdir" maxlength="260" spellcheck="false" aria-label="工作資料夾" placeholder="例如 D:\\論文" value="${esc(prefs.workdir)}">`, 'wide')}
      ${row('Claude 動手前', '「自動」由 Claude Code 判斷，有風險的才問你。「全部允許」時它改檔案和跑指令都不會先問，只有你自己的 hook、規則和受保護的檔案還會問。', seg('claudeAsk', 'Claude 動手前', [['ask', '先問我'], ['auto', '自動'], ['all', '全部允許']]))}
      ${row('ChatGPT 動手前', plans().codex.free ? '你的 Codex 設成完全存取，照 Codex 設定時它改檔案和跑指令都不會先問。' : '', seg('codexAsk', 'ChatGPT 動手前', [['ask', '先問我'], ['same', '照 Codex 設定'], ['all', '全部允許']]))}
      ${row('Gemini 動手前', '「自動」由 Antigravity 判斷，其他和 Claude 一樣。系統的暫存資料夾是它的例外，在那裡改檔案不會先問。', seg('geminiAsk', 'Gemini 動手前', [['ask', '先問我'], ['auto', '自動'], ['all', '全部允許']]))}
      <h3 class="sec2">匿名</h3><p class="lead2">沒有工具、不連網，也不讀電腦的記憶，只讀下面這段。用 ChatGPT 時是例外，Codex 還是會附上你寫的 ~/.codex/AGENTS.md（有的話），閱讀器只能請它不要理會。</p>
      ${row('閱讀器的記憶', '你的背景、想要的講法、要它記得的事。一般模式不讀這裡，讀你電腦上的記憶。', `<textarea rows="4" data-k="reader" maxlength="4000" aria-label="閱讀器的記憶">${esc(prefs.reader)}</textarea>`, 'wide')}
      ${row('匿名對話也留紀錄', SAID.kept, sw('keepPrivate', '匿名對話也留紀錄'))}`,
    answer: () => `${row('長度', '', seg('length', '回答長度', [['short', '精簡'], ['normal', '適中'], ['long', '詳細']]))}
      ${row('回答語言', SAID.terms, pick('language', '回答語言', [['', '和介面一樣'], ...Object.entries(has.answers)]))}
      ${row('提問整篇時附上目前頁的畫面', '看得到圖和公式。關掉會省一點額度，但它就看不到這一頁的圖。', sw('pagePicture', '提問整篇時附上目前頁的畫面'))}
      ${notes()}${plans().notes ? row(...SAID.box, sw('kg', SAID.box[0])) + row(...SAID.paper, sw('kgPaper', SAID.paper[0])) : ''}
      ${row('按 Enter', prefs.enter === 'send' ? '換行用 Shift Enter。' : '送出用 Ctrl Enter。', seg('enter', '按 Enter 時', [['send', '送出'], ['newline', '換行']]))}
      ${row('常用提問', '一行一個，最多 8 個。清空就不顯示。', `<div class="asks">${lines('ask.paper', '整篇')}${lines('ask.box', '框選')}${lines('ask.quote', '選取的文字')}</div>`, 'wide')}`,
    read: () => `${Object.keys(has.languages).length > 1 ? row('介面語言（Language）', '', pick('ui', '介面語言', [['auto', '和系統一樣'], ...Object.entries(has.languages)])) : ''}
      ${row('底色', '', seg('theme', '底色', [['auto', '自動'], ['white', '白'], ['sepia', '米'], ['night', '夜']], 'look'))}
      ${row('夜間底色時，PDF 頁面', '只影響看的畫面，送出去的圖一律是原色。', seg('nightPage', '夜間底色時的頁面', [['keep', '原樣'], ['dim', '調暗'], ['invert', '反相']]))}
      ${row('回答字級', '', seg('size', '回答字級', [['small', '小'], ['normal', '標準'], ['large', '大'], ['xlarge', '特大']]))}
      ${row('回答字體', '', seg('font', '回答字體', [['sans', '黑體'], ['serif', '明體']]))}
      <div class="sample a" aria-label="回答的樣子"><div class="md">${md(SAMPLE, n => `<span class="ct">第 ${n} 頁</span>`)}</div></div>
      ${row('頁面', '', seg('spread', '一次排幾頁', [['one', '單頁'], ['two', '雙頁']]))}
      ${row('雙頁時第一頁單獨放', '像書的封面，後面的左右頁才會對齊。只有雙頁時有作用。', sw('cover', '雙頁時第一頁單獨放'))}
      ${row('捲動方向', '水平時一次翻一頁或一對，滾輪、方向鍵和空白鍵都能翻。', seg('flow', '捲動方向', [['down', '垂直'], ['across', '水平']]))}
      ${row('問答欄位置', '頁首的「版面」選單也能換，還可以選欄寬。', seg('panel', '問答欄位置', [['left', '左邊'], ['right', '右邊']]))}
      ${row('打開檔案後先顯示', '', pick('openTab', '打開檔案後先顯示', [['auto', '上次用到的地方'], ['paper', '整篇'], ['ask', '框選'], ['log', '提問紀錄'], ['closed', '只看頁面，收起問答欄']]))}
      ${row('頁邊標出問過的地方', '選頁面上的字問過之後，那一行旁邊會有記號，點了就回到那次問答。', sw('askMarks', '頁邊標出問過的地方'))}
      ${row('停在引用、圖號和頁碼上就預覽', '看得到參考文獻、圖表或那句原文，不用跳過去再跳回來。', sw('peek', '停在引用、圖號和頁碼上就預覽'))}
      ${row('每次選字都跳出工具列', '關掉時，按住 S 選字，或選好再按 S 才會跳出來。輕點 S 也能切換。', sw('selTool', '每次選字都跳出工具列'))}
      ${row('關掉檔案前，問要不要把畫線存進 PDF', '畫線一畫就會記在閱讀器裡，這裡問的是要不要也寫進 PDF 檔。', sw('askSave', '關掉檔案前，問要不要把畫線存進 PDF'))}`,
    lesson: () => `<h3 class="sec2">教材裡要有的內容</h3><p class="lead2">關掉的，新教材不會寫；已經寫好的會收起來，打開就回來。看教材時，頁首的「版面」選單也能換。</p>
      ${Object.entries(PARTS).map(([k, [name, help]]) => row(name, help + '。', `<input type="checkbox" role="switch" class="tog" data-part="${k}" aria-label="${name}"${prefs.lessonOff?.includes(k) ? '' : ' checked'}>`)).join('')}
      ${SAID.lesson}`,
    app: () => `<p class="lead2">關掉視窗後，KG Reader 會留在系統匣，再打開比較快。要完全結束，在系統匣圖示上按右鍵選「結束」。</p>
      ${row('打開時接著上次的檔案', '關掉就先到首頁。', sw('resume', '打開時接著上次的檔案'))}
      ${row('登入 Windows 時先待命', '只在系統匣放一個圖示，打開視窗時才會載入其他東西。', hsw('login', '登入 Windows 時先待命'))}
      ${row('PDF 的「開啟檔案」清單加入 KG Reader', '在檔案總管對 PDF 按右鍵就選得到。雙擊時用的程式不變。', hsw('openWith', 'PDF 的「開啟檔案」清單加入 KG Reader'))}`,
    backup: () => (!bk ? '<p class="lead2">讀取中…</p>' : bk.old ? '<p class="lead2">重開 KG Reader 之後才能設定備份。</p>' : !bk.folder ? `<p class="lead2">選一個資料夾，問答、畫線${has.lessons ? '、工作區和教材' : '和工作區'}會自動複製一份過去。選雲端硬碟裡的資料夾，內容就會上傳到你的雲端帳號。</p>
      ${bk.clouds.map(c => row('Google 雲端硬碟', esc(c), `<button type="button" class="ln" data-bk="${esc(c)}">開始備份</button>`)).join('') || row('Google 雲端硬碟', '沒找到。先打開它的電腦版，再按重新找。', '<button type="button" class="ln" data-act="bk-look">重新找</button>')}
      ${row('別的資料夾', '', place('bkf', '別的資料夾', '例如 E:\\備份\\KG Reader', typed, 'bk-own', '開始備份'), 'wide')}`
      : `${row('備份到', esc(bk.folder), '<button type="button" class="ln" data-act="bk-off">停止備份</button>')}
      ${row('最後一次有新東西', `${count(bk.at, bk.files)}。${bk.trouble ? `<span class="fg">${WHY[bk.trouble] || ''}</span>` : '有新的紀錄時會自動複製。'}`, '<button type="button" class="ln" data-act="bk-now">現在備份</button>')}
      ${bk.others.length ? `<h3 class="sec2">找回</h3><p class="lead2">只補上這台電腦沒有的，已經有的不會動。</p>${bk.others.map(c => row(esc(c.computer) + (c.here ? '，這台電腦' : ''), count(c.at, c.files), `<button type="button" class="ln" data-back="${esc(c.name)}">找回</button>`)).join('')}` : ''}`)
      + (bk && !bk.old ? '<p class="lead2 bkn">不會複製 PDF 和匿名的問答。想在雲端也有 PDF，就把檔案放進雲端資料夾，再從那裡打開。有 NDA 的內容不要放雲端。</p>' : ''),
    more: () => `<table class="keys"><tbody>${KEYS.map(([k, t]) => `<tr><th scope="row">${k.split(/\s+/).map(x => `<kbd>${esc(x)}</kbd>`).join(' ')}</th><td>${t}</td></tr>`).join('')}</tbody></table>
      <dl class="dirs">${has.version ? `<dt>版本</dt><dd>${esc(has.version)}</dd>` : ''}${plans().folders ? `<dt>問答紀錄、裁切圖和這些設定</dt><dd>${esc(plans().folders.data)}</dd>${plans().notes ? `<dt>${SAID.folder}</dt><dd>${esc(plans().notes.folder)}${plans().notes.count ? `，${plans().notes.count} 則` : ''}</dd>` : ''}` : ''}</dl>
      ${row('還原所有設定', '不會動到問答紀錄。', '<button type="button" class="ln" data-act="reset">還原</button>')}`,
  };

  function paint() {
    if (tab === 'backup' && !bk) backup(''); const pane = q('.pb'), y = pane.scrollTop, open = [...dlg.querySelectorAll('details[open]')].map(d => d.dataset.o), at = document.activeElement?.dataset ?? {};
    pane.innerHTML = body[tab](); for (const v of open) { const d = q(`details[data-o="${v}"]`); if (d) d.open = true; }
    for (const b of dlg.querySelectorAll('[role=tab]')) b.setAttribute('aria-selected', b.dataset.tab === tab);
    pane.scrollTop = y; fitTex(pane);
    if (at.m) q(`[data-m="${CSS.escape(at.m)}"]`)?.focus({ preventScroll: true });
  }
  function open(to = tab) {
    tab = to; if (dlg.open) return paint();
    dlg.innerHTML = `<nav role="tablist" aria-label="設定分類"><h2 id="prefsT">設定</h2>${TABS.map(([k, i, t]) => `<button type="button" role="tab" data-tab="${k}">${icon(i)}${t}</button>`).join('')}</nav>
      <div class="pm"><div class="pb" role="tabpanel"></div><div class="ft"><span class="sp"></span><button type="button" class="pri" data-act="close">完成</button></div></div>`;
    host?.setup().then(s => { setup = s; if (dlg.open && tab === 'app') paint(); });
    say(''); paint(); dlg.showModal(); q(`[data-tab="${tab}"]`).focus();
  }
  dlg.addEventListener('close', () => { flush(); dlg.innerHTML = ''; bk = null; typed = ''; other = false; });
  dlg.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest('.bkf input')) { e.preventDefault(); e.target.parentElement.querySelector('[data-act]').click(); } });
  dlg.addEventListener('mousedown', e => { if (e.target === dlg) dlg.close(); }); // a click beside the window
  dlg.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) { flush(); tab = b.dataset.tab; bk = null; other = false; q('.pb').scrollTop = 0; return paint(); }
    if (b.dataset.act === 'close') dlg.close();
    if (await press(e, say)) return;
    if (b.dataset.act === 'reload') { b.disabled = true; b.textContent = '讀取中…'; await reload(); if (dlg.open && tab === 'model') paint(); }
    if (b.dataset.find) { const f = q('#' + b.dataset.find), { path } = await host.folder(f.value); if (path && f.isConnected) { f.value = path; b.nextElementSibling.focus(); } return; }
    if (b.dataset.act === 'nt-other') { other = true; paint(); return q('#ntf').focus(); }
    if (b.dataset.act === 'nt-use') { const f = q('#ntf').value.trim(); return f ? useNotes(f, b) : q('#ntf').focus(); }
    if (b.dataset.act === 'nt-off') return useNotes('', b);
    if (b.dataset.bk) return backup('', { folder: b.dataset.bk }, () => '備份好了，之後會自動複製。');
    if (b.dataset.act === 'bk-own') { typed = q('#bkf').value.trim(); return typed ? backup('', { folder: typed }, () => '備份好了，之後會自動複製。') : q('#bkf').focus(); }
    if (b.dataset.act === 'bk-look') return backup('');
    if (b.dataset.act === 'bk-now') return backup('/now', {}, r => (r.trouble ? '' : '都備份好了。'));
    if (b.dataset.act === 'bk-off') return backup('', { folder: '' }, () => '停止了。已經複製過去的檔案還在原處。');
    if (b.dataset.back) return backup('/restore', { name: b.dataset.back }, ({ found: f }) => { const l = [f.docs && `${f.docs} 份檔案的問答和畫線`, f.lessons && `${f.lessons} 份教材`, f.shelves && `${f.shelves} 個工作區`].filter(Boolean); if (l.length) restored(); return l.length ? `找回${l.join('、')}。` : '沒有缺的，都已經在這台電腦裡。'; });
    if (b.dataset.act === 'reset') {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '確定還原'; b.classList.add('fg'); return; }
      try { await resetPrefs(); paint(); say(''); } catch (x) { say('沒有還原：' + x.message); }
    }
  });
  const write = el => {
    const k = el.dataset.k, [a, b] = k.split('.'), v = el.type === 'checkbox' ? el.checked : a === 'ask' ? el.value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 8) : el.value;
    save({ [a]: b ? { ...prefs[a], [b]: v } : v });
  };
  dlg.addEventListener('input', e => { if (e.target.matches('textarea[data-k],input[type=text][data-k]')) { if (typing !== e.target) flush(); typing = e.target; clearTimeout(timer); late = () => write(typing); timer = setTimeout(flush, 500); } });
  dlg.addEventListener('change', async e => {
    const el = e.target, id = el.dataset.m;
    if (el.dataset.h) { setup = await host.set(el.dataset.h, el.checked); if (!dlg.open) return; el.checked = setup[el.dataset.h]; return say(setup.error ? '沒有改成功：' + setup.error : ''); }
    if (el.dataset.part) return save({ lessonOff: partsOff(el.dataset.part, el.checked) });
    if (id) { save({ shown: { ...prefs.shown, [id]: el.checked } }); return paint(); }
    if (el.dataset.k === 'ui') { if (!await language(el.value)) el.value = prefs.ui; return; }
    if (el.dataset.k && el.tagName !== 'TEXTAREA' && el.type !== 'text') { write(el); if (/^(size|font)$/.test(el.dataset.k)) fitTex(dlg); if (el.dataset.k === 'enter') { paint(); q('[name="p-enter"]:checked').focus({ preventScroll: true }); } }
  });
  return { open, refresh: () => { if (dlg.open && !['answer', 'mode', 'backup'].includes(tab)) paint(); } };
}
