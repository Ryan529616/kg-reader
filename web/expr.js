// Small arithmetic for the figures and numbers of a lesson. A lesson is written by an agent, so nothing in it is ever run as code:
// a formula is parsed here and can only reach numbers, the names it is given, and the functions below.
const FN = {
  abs: Math.abs, sqrt: Math.sqrt, exp: Math.exp, ln: Math.log, log2: Math.log2, log10: Math.log10, sin: Math.sin, cos: Math.cos, tan: Math.tan, atan: Math.atan, atan2: Math.atan2, tanh: Math.tanh,
  floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign, min: Math.min, max: Math.max, mod: (a, b) => a - b * Math.floor(a / b), step: x => (x >= 0 ? 1 : 0), db: x => 20 * Math.log10(Math.abs(x)),
  clamp: (x, a, b) => Math.min(b, Math.max(a, x)), if: (c, a, b) => (c ? a : b),
};
const CONST = { pi: Math.PI };
const MAX_LEN = 600, MAX_SUM = 2000;
export class ExprError extends Error { }
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const TOKEN = /\s*(?:(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+)|([A-Za-z_]\w*)|(<=|>=|==|!=|[-+*/^()[\],<>]))/y;
function tokens(src) {
  const out = []; TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    const at = TOKEN.lastIndex, m = TOKEN.exec(src); if (!m) { if (!src.slice(at).trim()) break; throw new ExprError(`看不懂「${src.slice(at, at + 12)}」`); }
    out.push(m[1] !== undefined ? { n: +m[1] } : m[2] ? { id: m[2] } : { op: m[3] });
  }
  return out;
}

const cache = new Map();
/** @returns {{names:Set<string>, run:(scope:object)=>number}} names: everything the formula needs from the scope */
export function compile(source) {
  const src = String(source); if (cache.has(src)) return cache.get(src);
  if (src.length > MAX_LEN) throw new ExprError('算式太長');
  const ts = tokens(src), names = new Set(), bound = []; let i = 0;
  const is = op => ts[i]?.op === op, take = op => { if (!is(op)) throw new ExprError(`「${src}」少了 ${op}`); i++; };
  const need = k => { if (!bound.includes(k) && !own(CONST, k)) names.add(k); };
  const chain = (next, ops) => () => { let a = next(); while (ts[i]?.op && own(ops, ts[i].op)) { const f = ops[ts[i++].op], x = a, y = next(); a = s => f(x(s), y(s)); } return a; };
  function primary() {
    const t = ts[i++]; if (!t) throw new ExprError(`「${src}」沒有寫完`);
    if (t.n !== undefined) return () => t.n;
    if (t.op === '(') { const e = expr(); take(')'); return e; }
    if (!t.id) throw new ExprError(`「${src}」的 ${t.op} 位置不對`);
    if (is('(')) {
      i++;
      if (t.id === 'sum') { // sum(k, from, to, term)
        const k = ts[i++]?.id; if (!k) throw new ExprError('sum 的第一項要是變數名稱'); if (bound.length > 1) throw new ExprError('sum 最多套兩層'); take(','); const a = expr(); take(','); const b = expr(); take(','); bound.push(k); const f = expr(); bound.pop(); take(')');
        return s => { const from = Math.round(a(s)), to = Math.round(b(s)); if (to - from > MAX_SUM) throw new ExprError('sum 的項數太多'); const in_ = Object.create(s); let v = 0; for (let n = from; n <= to; n++) { in_[k] = n; v += f(in_); } return v; };
      }
      if (!own(FN, t.id)) throw new ExprError(`沒有 ${t.id} 這個函數`);
      const args = []; if (!is(')')) do args.push(expr()); while (is(',') && ++i); take(')'); const f = FN[t.id]; return s => f(...args.map(a => a(s)));
    }
    need(t.id);
    if (is('[')) { i++; const k = expr(); take(']'); return s => { const v = s[t.id]; if (!Array.isArray(v)) throw new ExprError(`${t.id} 不是一串數字`); return v[Math.round(k(s))] ?? 0; }; }
    return s => { const v = t.id in s ? s[t.id] : CONST[t.id]; if (typeof v !== 'number') throw new ExprError(`不知道 ${t.id} 是多少`); return v; };
  }
  const power = () => { const a = primary(); if (!is('^')) return a; i++; const b = unary(); return s => a(s) ** b(s); };
  function unary() { if (is('-')) { i++; const a = unary(); return s => -a(s); } if (is('+')) { i++; return unary(); } return power(); }
  const product = chain(unary, { '*': (a, b) => a * b, '/': (a, b) => a / b }), sum = chain(product, { '+': (a, b) => a + b, '-': (a, b) => a - b });
  const expr = chain(sum, { '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b), '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b) });
  if (!ts.length) throw new ExprError('算式是空的');
  const run = expr(); if (i < ts.length) throw new ExprError(`「${src}」後面多了東西`);
  const out = { names, run }; if (cache.size > 2000) cache.clear(); cache.set(src, out); return out;
}
/** An object without a prototype, so a formula cannot see `constructor` and the like. */
export const scope = (...parts) => Object.assign(Object.create(null), ...parts);

/** The numbers of a lesson: {name: {v|calc, d, unit}} → {name: number}. A `calc` may use other values, in any order. */
export function solve(values) {
  const out = scope(), busy = new Set();
  const get = k => {
    if (k in out) return; const x = own(values, k) ? values[k] : null; if (!x) throw new ExprError(`沒有 ${k} 這個數值`);
    if (x.calc === undefined) { out[k] = x.v; return; }
    if (busy.has(k)) throw new ExprError(`${k} 繞回來用到自己`); busy.add(k);
    const f = compile(x.calc); for (const n of f.names) get(n); out[k] = f.run(out); busy.delete(k);
  };
  for (const k of Object.keys(values || {})) get(k); return out;
}
/** 10⁻¹² */
export const power = n => (n === 0 ? '1' : n === 1 ? '10' : '10' + String(n).replace(/./g, c => '⁰¹²³⁴⁵⁶⁷⁸⁹'[c] ?? '⁻'));
/** Three digits over any number of decades: 0.98, 148, 3.1×10¹². */
export function sci(v) {
  const a = Math.abs(v); if (!Number.isFinite(v) || !a || (a >= 0.01 && a < 1e5)) return show(+v.toPrecision(3));
  let n = Math.floor(Math.log10(a)), m = v / 10 ** n; if (Math.abs(+m.toFixed(1)) >= 10) { m /= 10; n++; } return show(m, 1) + '×' + power(n);
}
/** 0.40, −0.16, 400,000: a real minus sign, and thousands separated. */
export function show(v, d) {
  if (typeof v === 'string') return v; if (!Number.isFinite(v)) return '—';
  const s = Math.abs(v).toLocaleString('en', d === undefined ? { maximumFractionDigits: 6 } : { minimumFractionDigits: d, maximumFractionDigits: d }); return (v < 0 && /[1-9]/.test(s) ? '−' : '') + s;
}
