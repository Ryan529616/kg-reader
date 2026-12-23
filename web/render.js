// Turns answers into HTML. Everything that comes from the model, the file or the notes is escaped here.
import katex from '/vendor/katex/katex.mjs';
import { has } from './prefs.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** An icon from the sprite in index.html. */
export const icon = n => `<svg class="ic" aria-hidden="true"><use href="#i-${n}"/></svg>`;
/** Full names of the models, by the name the CLI reports with an answer. Filled in once the model list has arrived. */
export const names = new Map();
export const modelName = id => names.get(id) || String(id || '').replace(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/, (_, n, a, b) => `Claude ${n[0].toUpperCase()}${n.slice(1)} ${a}${b ? '.' + b : ''}`);
export const KIND = { formula: '公式', circuit: '電路', plot: '曲線圖', table: '表格', 'block-diagram': '方塊圖', text: '文字', mixed: '混合', other: '其他' };
/** What can be done with an answer about a box, and the icon of each button. */
export const DEST = { understood: '看懂就好', note: '存成筆記' }, SIGN = { understood: 'check', note: 'note' };
/** What a note says about itself in its `status`. Most say nothing. */
export const STATUS = { reviewed: '已審核', draft: '草稿，未審核', 'needs-source': '沒有出處', superseded: '已被取代', unknown: '' };
const FOUND = { list: '用到的筆記：', none: '' };
export const statusTag = s => { const t = STATUS[s] ?? esc(s); return t && `<span class="tg${s in STATUS && s !== 'reviewed' ? ' w' : ''}">${t}</span>`; };

/** KaTeX with trust off; anything it cannot parse is shown as escaped source. */
export const math = (x, display) => {
  try { return katex.renderToString(x, { displayMode: !!display, throwOnError: true, strict: 'ignore', trust: false, maxSize: 30, maxExpand: 500 }); }
  catch { return `<code>${esc(x)}</code>`; }
};
/** Plain text with $...$ or \(...\) formulas. */
export const txt = s => String(s ?? '').replace(/\\\((.+?)\\\)/gs, (_, m) => `$${m}$`)
  .split(/\$([^$\n]+)\$/).map((x, i) => (i % 2 ? math(x) : esc(x))).join('');

/** Short names read off a figure: also shows V_DD, g_m, V_{IN+} with a subscript. Longer identifiers such as clk_div stay as they are. */
const name = s => String(s ?? '').split(/(\$[^$\n]+\$)/).map((x, i) => (i % 2 ? txt(x)
  : esc(x).replace(/(^|[^A-Za-z0-9_])([A-Za-zΑ-ω])_(?:\{([^{}]{1,12})\}|([A-Za-z0-9]{1,5}(?:[+\-−](?![A-Za-z0-9]))?))(?![A-Za-z0-9_])/g, (_, a, b, c, d) => `${a}${b}<sub>${c || d}</sub>`))).join('');

/** Long formulas: shrink a little, then let them scroll sideways instead of being cut off. */
export function fitTex(root) {
  for (const e of root.querySelectorAll('.tex')) {
    e.style.fontSize = ''; e.classList.remove('long');
    const k = e.clientWidth / e.scrollWidth;
    if (!(k < 1)) continue;
    e.style.fontSize = Math.max(0.72, k * 0.98) * 100 + '%';
    if (e.scrollWidth > e.clientWidth + 1) e.classList.add('long');
  }
}

/** What the agent does, by the codes of server/agent/live.mjs: its name, while it goes on, and when it has to be allowed. Anything else is the name of a tool. */
const TOOLS = {
  run: { name: '執行指令', now: '正在執行指令', wish: w => `${w} 想執行指令` },
  read: { name: '讀檔', now: '正在讀檔', wish: w => `${w} 想讀檔` },
  edit: { name: '改檔', now: '正在改檔', wish: w => `${w} 想改檔` },
  write: { name: '寫檔', now: '正在寫檔', wish: w => `${w} 想寫檔` },
  find: { name: '找檔案', now: '正在找檔案', wish: w => `${w} 想找檔案` },
  grep: { name: '搜尋檔案內容', now: '正在搜尋檔案內容', wish: w => `${w} 想搜尋檔案內容` },
  web: { name: '上網搜尋', now: '正在上網搜尋', wish: w => `${w} 想上網搜尋` },
  page: { name: '讀網頁', now: '正在讀網頁', wish: w => `${w} 想讀網頁` },
  skill: { name: '使用 skill', now: '正在使用 skill', wish: w => `${w} 想使用 skill` },
  agent: { name: '派出子代理', now: '正在派出子代理', wish: w => `${w} 想派出子代理` },
  tools: { name: '找工具', now: '正在找工具', wish: w => `${w} 想找工具` },
  look: { name: '看圖', now: '正在看圖', wish: w => `${w} 想看圖` },
  more: { name: '更多權限', now: '正在等權限', wish: w => `${w} 想要更多權限` },
};
const toolName = t => TOOLS[t]?.name || t, toolWish = (t, w) => TOOLS[t]?.wish(w) || `${w} 想使用 ${t}`;
export const toolNow = t => TOOLS[t]?.now || `正在使用 ${t}`;

/** The small line on top of an answer that says which way it was made. */
export const MODE = { normal: '一般', private: '匿名' };
const stepHtml = s => (s.said ? `<li class="sd">${esc(s.said)}</li>` : `<li class="${s.ok === false ? 'bad' : s.ok ? 'yes' : 'run'}"><b>${esc(toolName(s.tool))}</b> ${esc(s.what)}</li>`);
export const stepsHtml = steps => steps.map(stepHtml).join('');
/** What the agent did on the way, folded away once the answer is there. */
export function didHtml(t) {
  const n = t.steps?.filter(s => s.tool).length || 0; if (!t.steps?.length) return '';
  return `<details class="did"><summary>${n ? `用了 ${n} 次工具` : '過程'}</summary><ol class="steps">${stepsHtml(t.steps)}</ol></details>`;
}
/** A question of the running agent that only the user can answer. `soft` offers to let the program itself judge from now on. */
export const askHtml = (a, who, soft) => `<div class="perm" role="group" aria-label="需要你允許"><p><b>${esc(toolWish(a.tool, who))}</b>${a.why ? `<br>${esc(a.why)}` : ''}</p><pre>${esc(a.detail)}</pre>${a.left ? `<p class="stl">太長了，後面還有 ${a.left} 個字沒有列出來。</p>` : ''}${a.own ? '<p class="stl">這一項每次都會先問你。</p>' : ''}
  <div class="acts"><button type="button" class="ln" data-allow="no" data-id="${esc(a.id)}">不允許</button>${a.always ? `<button type="button" class="ln" data-allow="always" data-id="${esc(a.id)}">這段對話都允許</button>` : ''}<button type="button" class="pri" data-allow="yes" data-id="${esc(a.id)}">允許一次</button></div>${soft && !a.own ? '<p class="stl">一直問很煩？<button type="button" data-level="auto">改成自動判斷</button>有風險的才會再問你。</p>' : ''}</div>`;
/** Quoted words. Formulas are drawn when `tex` says that $...$ is one: in the text of a PDF it is a price. A formula is never cut in half. */
export function quoteHtml(s, tex, most = 1e9) {
  let h = '', left = most; const l = tex ? String(s).split(/(\$(?!\s)[^$\n]*[^\s$]\$)/) : [String(s)];
  for (const [i, x] of l.entries()) { if (!x) continue; if (left <= 0) return h + '…'; if (i % 2) { h += math(x.slice(1, -1)); left -= 20; } else { h += esc(x.length > left ? x.slice(0, left) + '…' : x); if (x.length > left) return h; left -= x.length; } }
  return h;
}
/** Part of the document or of an answer that a question is about. `ed` names the edition of a lesson. */
export function aboutHtml(q, ed = '') {
  if (!q) return ''; if (q.from === 'map') return `<small><button type="button" class="qp" title="回到心智圖">心智圖：「${esc(q.names)}」</button></small>`; const s = `${q.page ? `第 ${q.page} 頁：` : q.from === 'marks' ? '螢光筆畫的重點：' : '回答裡的：'}「${quoteHtml(q.text, ed || q.look || (!q.page && q.from !== 'marks'), 140)}」`;
  return `<small>${q.page ? `<button type="button" class="qp" data-page="${q.page}" data-ed="${esc(ed)}" title="回到原文">${s}</button>` : s}</small>`;
}

/** Where a point of an answer comes from, by the names of server/agent/words.mjs in both languages. */
const LAYER = { 框選圖: '框選圖', box: '框選圖', 本頁: '本頁', page: '本頁', 其他頁: '其他頁', pages: '其他頁', 筆記: '筆記', notes: '筆記', 一般知識: '一般知識，這份檔案沒寫', general: '一般知識，這份檔案沒寫' };
const tag = l => `<span class="tg${l === '一般知識' || l === 'general' ? ' w' : ''}">${LAYER[l] || esc(l)}</span>`;

/** 「我讀到的」: what the model saw, before any explanation. */
export function readHtml(r) {
  const h = [];
  if (r.latex.length) h.push('<h5>公式</h5>' + r.latex.map(x => `<div class="tex">${math(x.replace(/^\$+|\$+$/g, ''), true)}</div>`).join(''));
  if (r.axes.length) h.push(`<h5>座標軸</h5><table><tr><th>軸</th><th>標示</th><th>刻度範圍</th></tr>${r.axes.map(a => `<tr><td>${esc(a.axis)}</td><td>${name(a.label)}${a.unit && !a.label.includes(a.unit) ? `（${txt(a.unit)}）` : ''}</td><td class="n">${txt(a.range)}</td></tr>`).join('')}</table>`);
  if (r.values.length) h.push(`<h5>數值</h5><table>${r.values.map(v => `<tr><td>${name(v.name)}</td><td class="n">${txt(v.value)} ${txt(v.unit)}</td></tr>`).join('')}</table>`);
  if (r.connections.length) h.push('<h5>連接</h5><ul>' + r.connections.map(c => `<li>${name(c)}</li>`).join('') + '</ul>');
  if (r.labels.length) h.push('<h5>圖上的標示</h5><div class="lb">' + r.labels.map(l => `<span>${name(l)}</span>`).join('') + '</div>');
  if (r.text) h.push('<h5>其他文字</h5>' + r.text.split('\n').filter(Boolean).map(l => `<p>${txt(l)}</p>`).join(''));
  return h.join('') || '<p class="none">沒有讀到內容。</p>';
}

function sentHtml(t) {
  const s = t.sent || {}, kg = s.kg || [];
  const parts = [s.textLayer ? '框選圖、框內與附近文字、本頁文字' : '框選圖（此頁沒有文字層）', s.caption && '圖說', s.otherPages?.length && `第 ${s.otherPages.join('、')} 頁的相關段落`].filter(Boolean).join('、');
  const pages = kg.map(k => `<li>${esc(k.title)} ${statusTag(k.status)}</li>`).join('');
  return `<p>送出：${esc(parts)}。</p>${kg.length ? `<p>${FOUND.list}</p><ul>${pages}</ul>` : FOUND.none}<p>${esc(modelName(t.model))}，${t.mode ? MODE[t.mode] + '，' : ''}${Math.round((t.ms || 0) / 1000)} 秒</p>`;
}
/** The answer about a box as Markdown for the clipboard. */
export function boxText(t) {
  const r = t.answer.read, l = [...r.latex.map(x => `$$${x.replace(/^\$+|\$+$/g, '')}$$`), ...r.values.map(v => `- ${v.name}：${v.value} ${v.unit}`.trim()), ...r.axes.map(a => `- ${a.axis} 軸：${a.label}，${a.range} ${a.unit}`.trim()), ...r.connections.map(c => `- ${c}`), r.labels.length ? `標示：${r.labels.join('、')}` : '', r.text].filter(Boolean);
  return [l.length ? '**讀到的**\n\n' + l.join('\n') : '', '**解釋**\n\n' + t.answer.explain.map(e => e.text).join('\n\n'), t.answer.uncertain.length ? '**不確定**\n\n' + t.answer.uncertain.map(u => `- ${u}`).join('\n') : ''].filter(Boolean).join('\n\n');
}
/** Where an answer was kept as a note. */
export const keptHtml = n => `已存成筆記：${esc(n.file)}`;
function destHtml(d) {
  const out = [];
  if (d.understood) out.push('已標為看懂');
  if (d.note) out.push(keptHtml(d.note));
  return out.map(x => `<p class="stl">${x}</p>`).join('');
}

export function turnHtml(t) {
  const a = t.answer, d = t.dest || {};
  const flags = (a.read.legible ? '' : '<span class="tg w">圖看不清楚</span>') + (t.misread ? '<span class="tg w">你標為讀錯，更正後的在下面</span>' : '');
  const btn = k => `<button data-d="${k}" aria-pressed="${!!d[k]}">${icon(SIGN[k])}${DEST[k]}</button>`;
  return `<div class="u">${aboutHtml(t.quote)}${esc(t.question)}${t.correction ? `<small>更正：${esc(t.correction)}</small>` : ''}</div>
  <div class="a" data-t="${esc(t.id)}">${didHtml(t)}
  <div class="rd"><h4>我讀到的<span class="tg">${KIND[a.read.kind] || '其他'}</span>${flags}</h4>${readHtml(a.read)}</div>
  <h4>解釋</h4>${a.explain.map(e => `<p>${txt(e.text)}${tag(e.layer)}</p>`).join('')}
  <h4>不確定的地方</h4>${a.uncertain.length ? '<ul>' + a.uncertain.map(u => `<li>${txt(u)}</li>`).join('') + '</ul>' : '<p>沒有標出不確定的地方。</p>'}
  ${t.layerWarning?.length ? `<p class="fg">有些內容標成來自「${t.layerWarning.map(l => LAYER[l] || esc(l)).join('、')}」，但這次沒有送出那些資料，請當作一般知識看。</p>` : ''}
  <details><summary>依據和送出的資料</summary><ul>${a.basis.map(b => `<li>${txt(b.ref)} ${tag(b.layer)}</li>`).join('')}</ul>${sentHtml(t)}</details>
  <div class="sug">${DEST[a.suggest.dest] ? `<p>建議<b>${DEST[a.suggest.dest]}</b>：${txt(a.suggest.reason)}</p>` : ''}
  <div class="acts">${Object.keys(DEST).map(btn).join('')}<button data-d="wrong">${icon('flag')}讀錯了</button><button data-d="copy" title="複製這個回答">${icon('copy')}複製</button></div>${destHtml(d)}</div></div>`;
}

