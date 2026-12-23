// The small interactive plots of a lesson: bars or lines from formulas in the knowledge sheet, moved by sliders.
import { esc, txt } from './render.js';
import { many, plotScope, withLets, run, scope, show, sci, power, figText } from './lesson-core.js';

const say = (o, lang) => o?.[lang] || o?.zh || o?.en || '';
/** Round steps for an axis, about `n` of them. */
function ticks(a, b, n = 5) {
  const raw = (b - a) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw * 0.999), out = [];
  for (let v = Math.ceil(a / step - 1e-9) * step; v <= b + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v); return out;
}
const every = (a, b, step) => { const o = []; for (let v = Math.ceil(a / step - 1e-9) * step; v <= b + step * 1e-6 && o.length < 40; v += step) o.push(Math.abs(v) < step * 1e-6 ? 0 : v); return o; };
const num = v => show(+v.toPrecision(6));
/** The powers of ten between two positive numbers, seven at most. */
function decades(a, b) { const l = Math.ceil(Math.log10(a) - 1e-9), h = Math.floor(Math.log10(b) + 1e-9), k = Math.max(1, Math.ceil((h - l) / 6)), out = []; for (let n = Math.ceil(l / k) * k; n <= h; n += k) out.push(10 ** n); return out; }
const mark = (v, log) => (log ? power(Math.round(Math.log10(v))) : num(v)), flat = v => v;
const PAD = { l: 46, r: 14, t: 10, b: 28 };

/**
 * @param {object} f     the figure from the knowledge sheet
 * @param {object} cx    the lesson's context (its values)
 * @param {'zh'|'en'} lang
 * @param {number} W     the width there is
 * @param {object} now   slider positions; kept by the caller, so they survive a change of language
 * @param {{H?:number}} [o]
 * @returns {HTMLElement & {state:()=>string}}
 */
export function plot(f, cx, lang, W, now, { H = 200 } = {}) {
  const el = document.createElement('div'); el.className = 'plot x';
  const panels = many(f.panels), side = panels.length === 2 && W >= 560, w = side ? (W - 28) / 2 : W, params = many(f.params), d = p => (String(p.step ?? '').split('.')[1] || '').length;
  el.innerHTML = (params.length ? `<div class="ctl${W >= 560 && params.length > 1 ? ' pair' : ''}">${params.map(p => `<label><span>${txt(say(p, lang))}</span><input type="range" min="${+p.min}" max="${+p.max}" step="${+p.step || 'any'}" value="${+(now[p.id] ?? p.value)}" data-p="${esc(p.id)}"><output></output></label>`).join('')}</div>` : '')
    + `<div class="pans${side ? ' side' : ''}">${panels.map(p => `<div class="pan" style="width:${w}px"><div class="cap1"><span>${txt(say(p.y, lang))}</span>${p.t === 'lines' && many(p.lines).length > 1 ? `<span class="leg">${p.lines.map((l, i) => `<span><i class="k${i + 1}${l.dash ? ' da' : ''}"></i>${txt(say(l, lang))}</span>`).join('')}</span>` : ''}</div><div class="cv" style="height:${H}px"><svg width="${w}" height="${H}" role="img" aria-label="${esc(figText({ ...f, params: [], let: [], panels: [p] }, lang))}"></svg><div class="plb"></div><div class="tip" hidden></div></div>${p.t === 'lines' ? `<div class="xl">${txt(say(p.x, lang))}</div>` : ''}</div>`).join('')}</div>`
    + (many(f.show).length ? `<div class="out">${f.show.map(s => `<span>${txt(say(s, lang))}<b></b>${esc(s.unit || '')}</span>`).join('')}</div>` : '');
  const told = x => { const v = run(x.y, s); return x.sci ? sci(v) : show(v, x.d ?? 2); };
  const cvs = [...el.querySelectorAll('.cv')], at = []; let s;

  function axes(p, x0, x1, y0, y1, xs) {
    const fx = p.x?.log ? Math.log10 : flat, fy = p.y?.log ? Math.log10 : flat, X = v => PAD.l + (fx(v) - fx(x0)) / (fx(x1) - fx(x0)) * (w - PAD.l - PAD.r), Y = v => PAD.t + (fy(y1) - fy(v)) / (fy(y1) - fy(y0)) * (H - PAD.t - PAD.b), g = [];
    for (const v of p.y?.log ? decades(y0, y1) : ticks(y0, y1, 4)) g.push(`<path class="${v === 0 ? 'ze' : 'gr'}" d="M${PAD.l} ${Y(v).toFixed(1)}H${w - PAD.r}"/><text x="${PAD.l - 7}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${mark(v, p.y?.log)}</text>`);
    for (const v of xs) g.push(`<text x="${X(v).toFixed(1)}" y="${H - 8}" text-anchor="middle">${mark(v, p.x?.log)}</text>`);
    return { X, Y, g };
  }
  function bars(p, i) {
    const list = many(p.bars), v = list.map(b => run(b.y, s)), was = list.map(b => (b.was === undefined ? null : run(b.was, s))), all = [...v, ...was.filter(x => x !== null), 0];
    const y0 = p.y?.from ?? Math.min(...all) * 1.15, y1 = p.y?.to ?? (Math.max(...all) * 1.15 || 1), { X, Y, g } = axes(p, 0, list.length, y0, y1, []), clip = q => Math.max(y0, Math.min(y1, q));
    const band = X(1) - X(0), bw = Math.min(30, band * 0.34), rod = (x, q, cls) => { const a = Y(0), b = Y(clip(q)), r = Math.min(4, Math.abs(a - b), bw / 2), k = b < a ? 1 : -1; return Math.abs(a - b) < 0.6 ? '' : `<path class="${cls}" d="M${x} ${a}V${b + k * r}Q${x} ${b} ${x + r} ${b}H${x + bw - r}Q${x + bw} ${b} ${x + bw} ${b + k * r}V${a}Z"/>`; };
    let html = ''; list.forEach((b, j) => {
      const c = X(j + 0.5), two = was[j] !== null, x = two ? c + 1 : c - bw / 2; if (two) g.push(rod(c - bw - 1, was[j], 'was')); g.push(rod(x, v[j], 'ba'));
      const up = v[j] >= 0; html += `<span class="vl" style="left:${x + bw / 2}px;top:${Y(clip(v[j])) + (up ? -19 : 3)}px">${show(v[j], b.d ?? 2)}</span><span class="xn" style="left:${c}px;top:${H - 24}px">${txt(b.label)}</span>`;
    });
    cvs[i].firstChild.innerHTML = g.join(''); cvs[i].children[1].innerHTML = html;
  }
  function lines(p, i) {
    const { from: x0, to: x1, id } = p.x, n = Math.min(1200, p.x.n || 160), t = scope(s), pts = many(p.lines).map(() => []), xAt = k => (p.x.log ? x0 * (x1 / x0) ** (k / n) : x0 + (x1 - x0) * k / n), log = p.y?.log;
    for (let k = 0; k <= n; k++) { t[id] = xAt(k); withLets(f, t); many(p.lines).forEach((l, j) => pts[j].push(run(l.y, t))); }
    const marks = many(p.marks).map(m => [run(m.x, s), run(m.y, s)]), all = [...pts.flat(), ...marks.map(m => m[1])].filter(v => Number.isFinite(v) && (!log || v > 0)), lo = Math.min(...all), hi = Math.max(...all), y0 = p.y?.from ?? (log ? 10 ** Math.floor(Math.log10(lo)) : lo - (hi - lo) * 0.08), y1 = p.y?.to ?? (log ? 10 ** (Math.floor(Math.log10(hi)) + 1) : hi + ((hi - lo) * 0.08 || 1));
    const { X, Y, g } = axes(p, x0, x1, y0, y1, p.x.log ? decades(x0, x1) : p.x.ticks ? every(x0, x1, p.x.ticks) : ticks(x0, x1, 6)), clip = `c${Math.random().toString(36).slice(2)}`;
    g.push(`<clipPath id="${clip}"><rect x="${PAD.l}" y="${PAD.t - 2}" width="${w - PAD.l - PAD.r}" height="${H - PAD.t - PAD.b + 4}"/></clipPath><g clip-path="url(#${clip})">`);
    pts.forEach((q, j) => { let path = '', up = true; q.forEach((v, k) => { if (!Number.isFinite(v) || (log && v <= 0)) { up = true; return; } path += `${up ? 'M' : 'L'}${X(xAt(k)).toFixed(1)} ${Y(v).toFixed(1)}`; up = false; }); g.push(`<path class="li k${j + 1}${p.lines[j].dash ? ' da' : ''}" d="${path}"/>`); });
    g.push('</g>', ...marks.map(m => `<circle class="mk1" cx="${X(m[0]).toFixed(1)}" cy="${Y(m[1]).toFixed(1)}" r="4.5"/>`), `<path class="hair" d="" />`);
    cvs[i].firstChild.innerHTML = g.join(''); at[i] = { p, X, Y, pts, n, xAt };
  }
  function draw() {
    s = plotScope(f, cx, now); panels.forEach((p, i) => (p.t === 'bars' ? bars : lines)(p, i));
    el.querySelectorAll('.ctl input').forEach((e, i) => { const p = params[i]; e.style.setProperty('--v', (s[p.id] - p.min) / (p.max - p.min) * 100 + '%'); e.nextElementSibling.textContent = show(s[p.id], p.d ?? d(p)) + (p.unit ? ' ' + p.unit : ''); });
    el.querySelectorAll('.out b').forEach((b, i) => { b.textContent = told(f.show[i]); });
  }
  el.addEventListener('input', e => { const k = e.target.dataset.p; if (!k) return; now[k] = +e.target.value; draw(); });
  cvs.forEach((c, i) => {
    const tip = c.querySelector('.tip'), off = () => { tip.hidden = true; c.querySelector('.hair')?.setAttribute('d', ''); }; if (panels[i].t !== 'lines') return;
    c.onpointermove = e => {
      const a = at[i], r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * w, k = Math.round((x - PAD.l) / (w - PAD.l - PAD.r) * a.n); if (k < 0 || k > a.n) return off();
      const v = a.xAt(k), px = a.X(v); c.querySelector('.hair').setAttribute('d', `M${px} ${PAD.t}V${H - PAD.b}`);
      tip.innerHTML = `<b>${a.p.x.log ? sci(v) : num(+v.toFixed(3))}</b>${a.pts.map((q, j) => `<span><i class="k${j + 1}${a.p.lines[j].dash ? ' da' : ''}"></i>${a.p.y?.log ? sci(q[k]) : show(q[k], 3)}</span>`).join('')}`; tip.hidden = false; tip.style.left = Math.min(px + 10, w - tip.offsetWidth - 4) + 'px';
    };
    c.onpointerleave = off;
  });
  draw();
  /** What is set now, in words, for a question about the figure. */
  el.state = () => [...params.map(p => `${say(p, lang)} = ${show(s[p.id], d(p))}`), ...many(f.show).map(x => `${say(x, lang)} = ${told(x)}`)].join('，');
  return el;
}
