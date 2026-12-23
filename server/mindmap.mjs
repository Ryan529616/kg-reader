// Mind maps: what the model wrote becomes one tree. Ids are given here; whatever does not fit the tree hangs on the point it was asked for, or is left out.
const MOST = 160, DEEP = 6, cut = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

/** The points from the root down, each after the one it is under: [{id, up, title, note, page, quote}]. */
export function tidy(list, { base = [], under = '', pages = 0 } = {}) {
  const got = [...base], depth = new Map(), own = new Map(); let next = Math.max(0, ...base.map(n => +n.id.slice(1) || 0)) + 1;
  for (const n of base) depth.set(n.id, n.up ? (depth.get(n.up) ?? 0) + 1 : 0);
  const raw = list.filter(n => cut(n.title, 60)), known = new Set(raw.map(n => n.id)), named = new Set(base.filter(n => n.up === under).map(n => n.title));
  const add = (n, up) => {
    const d = up ? depth.get(up) + 1 : 0; if (d > DEEP || got.length >= MOST || own.has(n)) return; const id = 'n' + next++, page = Math.trunc(+n.page) || 0; own.set(n, id); depth.set(id, d);
    got.push({ id, up, title: cut(n.title, 60), note: cut(n.note, 200), page: page > 0 && page <= pages ? page : 0, quote: page > 0 && page <= pages ? cut(n.quote, 300) : '' });
    for (const k of raw) if (k !== n && k.parent === n.id) add(k, id);
  };
  if (under) { for (const n of raw) if (!known.has(n.parent) && !named.has(cut(n.title, 60))) add(n, under); return got; }
  const root = raw.find(n => !n.parent) || raw[0]; if (!root) return [];
  add(root, ''); for (const n of raw) if (!own.has(n) && !known.has(n.parent)) add(n, own.get(root)); return got;
}
/** The way from the root to a point, as titles. */
export function way(nodes, id) { const by = new Map(nodes.map(n => [n.id, n])), out = []; for (let n = by.get(id); n; n = by.get(n.up)) out.unshift(n.title); return out; }
