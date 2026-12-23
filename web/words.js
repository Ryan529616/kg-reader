// Where each word really stands. A PDF hands over whole lines of text with one width, and spreading the letters evenly over it
// misses by a few pixels in justified lines. The gaps between words are visible in the drawn page, so each line is cut there.
const LOW = 0.03, HIGH = 0.72; // the strip that is looked at, in letter heights above the baseline
let pen = null;
const widthOf = (font, s) => { if (!pen) { const c = document.createElement('canvas'); c.lang = 'en'; pen = c.getContext('2d'); pen.textRendering = 'geometricPrecision'; } pen.font = `100px ${font}`; return pen.measureText(s).width / 100; };

/** Height of ordinary letters in PDF points: the median over all characters. */
export function letterHeight(content) {
  const h = content.items.filter(i => i.str?.trim()).map(i => [Math.hypot(i.transform[2], i.transform[3]), i.str.length]).sort((a, b) => a[0] - b[0]);
  let n = h.reduce((s, x) => s + x[1], 0) / 2; for (const [v, k] of h) if ((n -= k) <= 0) return v; return 10;
}

/** Runs of empty columns in a strip of the page: [from, to] in pixels, counted from its left edge. */
function gaps({ data, width: w, height: h }) {
  const lo = new Uint8Array(w).fill(255), hi = new Uint8Array(w), count = new Uint32Array(256);
  for (let i = 0, x = 0; i < data.length; i += 4) { const l = (data[i] * 77 + data[i + 1] * 151 + data[i + 2] * 28) >> 8; count[l]++; if (l < lo[x]) lo[x] = l; if (l > hi[x]) hi[x] = l; if (++x === w) x = 0; }
  let paper = 0; for (let l = 1; l < 256; l++) if (count[l] > count[paper]) paper = l;
  const out = []; let from = -1;
  for (let x = 0; x <= w; x++) { const empty = x < w && hi[x] - lo[x] < 46 && Math.abs(lo[x] - paper) < 90; if (empty && from < 0) from = x; if (!empty && from >= 0) { out.push([from, x]); from = -1; } }
  return out;
}

/** Chooses which gaps are the ones between the words, by comparing the pieces with the widths the words should have. Returns [from, to] for each word, or null. */
function fit(want, list, left, right, em) {
  const g = list.filter(([a, b]) => a > left && b < right && b - a >= Math.max(1.5, 0.07 * em)), n = want.length; if (g.length < n - 1) return null;
  const ends = [...g.map(x => x[0]), right], starts = [left, ...g.map(x => x[1])], thin = g.map(([a, b]) => Math.max(0, 0.2 - (b - a) / em) * 4);
  const wide = [0]; for (const [a, b] of g) wide.push(wide.at(-1) + Math.max(0, (b - a) / em - 0.16) * 6); // a word should not have a wide gap inside
  let scale = 1, best = null;
  for (let round = 0; round < 2; round++) {
    let row = starts.map((_, j) => (j ? Infinity : 0)); const back = [];
    for (let k = 0; k < n; k++) {
      const next = new Array(starts.length).fill(Infinity), from = new Array(starts.length).fill(-1), last = k === n - 1; let end = Infinity, endAt = -1;
      for (let i = k; i < starts.length; i++) {
        if (row[i] === Infinity) continue;
        for (let j = last ? g.length : i; j < (last ? g.length + 1 : g.length); j++) {
          const c = row[i] + Math.abs(ends[j] - starts[i] - want[k] * scale) / em + wide[j] - wide[i] + (last ? 0 : thin[j]);
          if (last) { if (c < end) { end = c; endAt = i; } } else if (c < next[j + 1]) { next[j + 1] = c; from[j + 1] = i; }
        }
      }
      if (last) { if (endAt < 0) return null; back.push(endAt); } else { back.push(from); row = next; }
    }
    const cut = [back.at(-1)]; for (let k = n - 2; k >= 0; k--) cut.unshift(back[k][cut[0]]);
    best = cut.map((i, k) => [starts[i], k === n - 1 ? right : ends[cut[k + 1] - 1]]);
    const got = best.reduce((s, [a, b]) => s + b - a, 0), asked = want.reduce((s, x) => s + x, 0); scale = got / asked;
  }
  const off = best.map(([a, b], k) => Math.abs(b - a - want[k] * scale) / em);
  return Math.max(...off) < 1.4 && off.reduce((s, x) => s + x, 0) / n < 0.5 ? best : null;
}

/**
 * The same text content with every line cut into words and spaces, each at its real place.
 * @param {object} content  what getTextContent gave
 * @param {HTMLCanvasElement} cv  the drawn page
 * @param {number[]} m  matrix from PDF points to pixels of that canvas
 */
export function splitWords(content, cv, m) {
  const g = cv.getContext('2d', { willReadFrequently: true }), k = Math.hypot(m[0], m[1]), items = [];
  for (const it of content.items) {
    const words = it.str?.match(/\S+/g), t = it.transform; let cut = null;
    if (words?.length > 1 && it.dir !== 'rtl' && !content.styles[it.fontName]?.vertical) {
      const dx = m[0] * t[0] + m[2] * t[1], dy = m[1] * t[0] + m[3] * t[1], em = Math.hypot(t[2], t[3]) * k;
      if (dx > 0 && Math.abs(dy) < 0.01 * dx && em > 4) {
        const x = m[0] * t[4] + m[2] * t[5] + m[4], y = m[1] * t[4] + m[3] * t[5] + m[5], w = it.width * k, x0 = Math.max(0, Math.floor(x - 0.15 * em)), x1 = Math.min(cv.width, Math.ceil(x + w + 0.15 * em)), y0 = Math.max(0, Math.round(y - HIGH * em)), h = Math.min(cv.height - y0, Math.round((HIGH - LOW) * em));
        if (x1 - x0 > 8 && h > 2) {
          const all = gaps(g.getImageData(x0, y0, x1 - x0, h)), left = all[0]?.[0] === 0 ? all[0][1] : 0, right = all.at(-1)?.[1] === x1 - x0 ? all.at(-1)[0] : x1 - x0, font = content.styles[it.fontName]?.fontFamily || 'sans-serif';
          cut = fit(words.map(s => widthOf(font, s) * em), all, left, right, em)?.map(([a, b]) => [(a + x0 - x) / k, (b + x0 - x) / k]);
        }
      }
    }
    if (!cut) { items.push(it); continue; }
    const u = Math.hypot(t[0], t[1]), put = (str, a, b) => items.push({ ...it, str, width: Math.max(0.01, b - a), transform: [t[0], t[1], t[2], t[3], t[4] + t[0] / u * a, t[5] + t[1] / u * a], hasEOL: false });
    let n = 0; const parts = it.str.match(/\s+|\S+/g);
    for (const s of parts) if (s.trim()) put(s, ...cut[n++]); else if (n && n < cut.length) put(s, cut[n - 1][1], cut[n][0]); else if (n) put(s, cut[n - 1][1], Math.max(it.width, cut[n - 1][1])); else put(s, 0, Math.max(0.01, cut[0][0]));
    items.at(-1).hasEOL = it.hasEOL;
  }
  return { ...content, items };
}

/**
 * Gives every element of the text layer the width its text has on the page, spaces too, so a selection fits and has no holes.
 * The layer's own widths are measured with letters rounded to whole pixels and drift by a few pixels when the page is enlarged.
 */
export function stretch(content, els) {
  content.items.forEach((it, i) => { if (!els[i] || !it.str || content.styles[it.fontName]?.vertical) return; const w = widthOf(content.styles[it.fontName]?.fontFamily || 'sans-serif', it.str) * Math.hypot(it.transform[2], it.transform[3]); if (w > 0 && it.width > 0.05) els[i].style.setProperty('--scale-x', it.width / w); });
}
