// How the pages stand: one or two side by side, downwards or sideways, and how wide the question panel is. One small menu in the top bar; the settings show the same choices.
import { prefs, setPrefs, onPrefs } from './prefs.js';
import { icon } from './render.js';
import { PARTS } from './lesson-core.js';

/** What the page view needs to know. */
export const pageLook = () => ({ two: prefs.spread === 'two', cover: !!prefs.cover, across: prefs.flow === 'across' });
/** Widths of the panel that follow the window. 'slim' is the normal one, a number is a width drawn by hand. */
export const WIDTHS = { slim: '', half: 'max(500px,32vw)', wide: 'max(590px,45vw)' };
export const ROWS = {
  spread: ['頁面', [['one', '單頁'], ['two', '雙頁']]],
  flow: ['捲動', [['down', '垂直'], ['across', '水平']]],
  panel: ['問答欄', [['left', '左邊'], ['right', '右邊']]],
};
const SIDE = ['欄寬', [['slim', '窄'], ['half', '中'], ['wide', '寬']]];

/** What is put away, after one kind of content was switched. */
export const partsOff = (k, on) => Object.keys(PARTS).filter(x => (x === k ? !on : prefs.lessonOff?.includes(x)));
/** @param {{parts:()=>Array, width:()=>string|number, setWidth:(w:string)=>void, failed:(e:Error)=>void}} o */
export function setupLayout(btn, menu, o) {
  const seg = (k, [label, opts], now) => `<div class="lr"><span id="l-${k}">${label}</span><div class="seg" role="radiogroup" aria-labelledby="l-${k}">${opts.map(([v, t]) => `<label data-v="${v}"><input type="radio" name="l-${k}" data-l="${k}" value="${v}"${now === v ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div></div>`;
  function paint() {
    const at = menu.contains(document.activeElement) && document.activeElement.dataset, w = o.width() || 'slim', parts = o.parts();
    menu.innerHTML = seg('spread', ROWS.spread, prefs.spread || 'one') + (prefs.spread === 'two' ? `<label class="lr ck2"><span>第一頁單獨放，像書的封面</span><input type="checkbox" role="switch" class="tog" data-l="cover"${prefs.cover ? ' checked' : ''}></label>` : '')
      + seg('flow', ROWS.flow, prefs.flow || 'down') + '<hr>' + seg('panel', ROWS.panel, prefs.panel) + seg('side', SIDE, w)
      + (parts.length ? `<hr><p class="lh">教材裡要看到的</p>${parts.map(([k, name, n]) => `<label class="lr ck2 pt"><span>${name}<small>${n}</small></span><input type="checkbox" role="switch" class="tog" data-part="${k}"${prefs.lessonOff?.includes(k) ? '' : ' checked'}></label>`).join('')}` : '');
    if (at?.part) menu.querySelector(`[data-part="${at.part}"]`)?.focus();
    if (at?.l) (menu.querySelector(`[data-l="${at.l}"]:checked`) || menu.querySelector(`[data-l="${at.l}"]`))?.focus();
  }
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.innerHTML = icon('two');
  btn.onclick = () => {
    if (!menu.hidden) return close(); paint(); menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
    const r = btn.getBoundingClientRect(); menu.style.left = Math.max(6, Math.min(r.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 6)) + 'px'; menu.style.top = r.bottom + 4 + 'px'; menu.querySelector('input:checked')?.focus();
  };
  menu.onchange = e => { if (e.target.dataset.part) return setPrefs({ lessonOff: partsOff(e.target.dataset.part, e.target.checked) }).catch(o.failed); const k = e.target.dataset.l, v = e.target.type === 'checkbox' ? e.target.checked : e.target.value; if (k === 'side') { o.setWidth(v); return paint(); } setPrefs({ [k]: v }).catch(o.failed); };
  menu.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); document.activeElement?.blur(); } }; // the keys go back to turning pages
  onPrefs(() => { if (!menu.hidden) paint(); });
  return { close };
}
