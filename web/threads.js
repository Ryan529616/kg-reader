// Finding words again in an answer on screen, and follow-up questions that open right under the words they are about.
const key = c => c.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const LEFT_OUT = '.ct,.fu,button,summary,.meta,.up,.katex-html';

/** The letters and digits of an element, each with its place. A formula counts as its LaTeX, all of it at one place, which is how a selection gives it. */
export function letters(root) {
  let s = ''; const from = [], add = (c, a, i, b, j) => { const k = key(c); for (let u = 0; u < k.length; u++) from.push([a, i, b, j]); s += k; };
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, n => (n.nodeType === 1 ? (n !== root && n.matches(LEFT_OUT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT));
  for (let n; (n = w.nextNode());) {
    const math = n.parentElement.closest('.katex');
    if (math && root.contains(math) && math !== root) { if (n.parentElement.localName === 'annotation') { const p = math.parentNode, i = [...p.childNodes].indexOf(math); for (const c of n.data) add(c, p, i, p, i + 1); } continue; }
    let i = 0; for (const c of n.data) { add(c, n, i, n, i + c.length); i += c.length; }
  }
  return { s, from };
}
const range = ([a, i], [, , b, j]) => { const r = document.createRange(); r.setStart(a, i); r.setEnd(b, j); return r; };
/** Every place where the words stand, as ranges. */
export function places(l, words, most = 500) { const q = key(words), out = []; if (q) for (let p = l.s.indexOf(q); p >= 0 && out.length < most; p = l.s.indexOf(q, p + q.length)) out.push(Object.assign(range(l.from[p], l.from[p + q.length - 1]), { at: p })); return out; }
/** Where a range starts, counted in letters. */
export const offset = (l, r) => Math.max(0, l.from.findIndex(([a, i]) => r.comparePoint(a, i) >= 0));

/** Whether some words are in a text, spaces and punctuation aside. */
export const holds = (text, words) => { const q = key(words); return !!q && key(text).includes(q); };
/** Opens or closes a follow-up on screen. */
export function unfold(f, open) { f.classList.toggle('open', open); const b = f.querySelector(':scope>.ft'); b.setAttribute('aria-expanded', open); b.setAttribute('aria-label', open ? '收起這個追問' : '展開這個追問'); }
/** The words of a quote in an answer: all of them, or its last line that is there when it ran on over something else. The one nearest to `at` counts. */
export function quoted(answer, q) {
  const l = letters(answer.querySelector(':scope>.md') || answer), near = a => a.sort((x, y) => Math.abs(x.at - q.at) - Math.abs(y.at - q.at))[0], whole = places(l, q.text); if (whole.length) return Number.isFinite(q.at) ? near(whole) : whole[0];
  let got = null; for (const line of q.text.split('\n')) { const r = key(line).length > 3 && places(l, line).find(x => !got || x.at > got.at); if (r) got = r; else if (got) break; } return got;
}

/**
 * Moves questions about words of an earlier answer to those words. What cannot be placed stays where it is, in the order it was asked.
 * @param {HTMLElement} log
 * @param {{id:string, about:object, els:HTMLElement[], open:boolean}[]} kids  in the order they were asked
 * @returns {Range[]} the words that have a question under them
 */
export function nest(log, kids) {
  const words = [];
  kids.forEach((k, i) => {
    if (k.about?.from !== 'answer') return;
    let host = k.about.in && log.querySelector(`.a[data-t="${CSS.escape(k.about.in)}"]`), r = host && quoted(host, k.about);
    if (!host && key(k.about.text).length > 3) for (const { els: [, a] } of kids.slice(0, i).reverse()) if (a?.dataset.t && (r = quoted(a, k.about))) { host = a; break; } // asked before the place was kept
    if (!host || k.els.includes(host)) return;
    const md = host.querySelector(':scope>.md'), end = r && (r.endContainer.nodeType === 3 ? r.endContainer.parentElement : r.endContainer), li = end?.closest('li'), item = li && md.contains(li) && li;
    let unit = end; while (unit && unit.parentElement !== md && md.contains(unit)) unit = unit.parentElement;
    const own = item || unit, eq = unit?.parentElement === md && !(item && unit.lastElementChild !== item) && !/[。！？.!?]\s*$/.test(own.textContent) && unit.nextElementSibling?.matches('.tex') && unit.nextElementSibling; // "… is written as" stays with its formula
    const box = document.createElement('div'); box.className = 'fu'; box.dataset.f = k.id;
    box.innerHTML = `<button type="button" class="ft" data-fold><svg class="ic" aria-hidden="true"><use href="#i-next"/></svg></button>`;
    const after = e => { while (e.nextElementSibling?.classList.contains('fu')) e = e.nextElementSibling; e.after(box); };
    if (eq) after(eq); else if (item) { const inner = item.querySelector(':scope>ul,:scope>ol'); if (inner) inner.before(box); else item.append(box); } else if (unit && unit !== md && unit.parentElement === md) after(unit); else md.append(box);
    box.append(...k.els); unfold(box, !!k.open); if (r) words.push(r);
  });
  return words;
}
