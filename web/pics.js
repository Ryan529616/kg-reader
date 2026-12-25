// Small pictures for the start page: the first page of a file, and the page its reader stopped at, with their own boxes and highlights on it.
// They stay in the browser's own storage on this computer, next to the list of recent files, and go when a file leaves that list.
const COVER = 200, PAGE = 1000; // widths in pixels
const open = () => new Promise((ok, no) => { const r = indexedDB.open('kgr-pics', 1); r.onupgradeneeded = () => { for (const s of ['cover', 'page']) r.result.createObjectStore(s, { keyPath: 'sha' }); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function run(names, mode, fn) {
  const db = await open(); try { return await new Promise((ok, no) => { const t = db.transaction(names, mode), q = fn(t); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); }); } finally { db.close(); }
}
const covers = new Map(); let now = {}, read = null; // file → address of the picture of its first page; `now`: the large one shown last
const known = (sha, blob) => { const was = covers.get(sha); if (was) URL.revokeObjectURL(was); covers.set(sha, URL.createObjectURL(blob)); };
/** Reads the first pages once; after that `cover` answers without waiting. */
export const ready = () => (read ??= run(['cover'], 'readonly', t => t.objectStore('cover').getAll()).then(l => { for (const c of l) if (!covers.has(c.sha)) known(c.sha, c.blob); }, () => { }));
export const cover = sha => covers.get(sha) || '';
/** The page the reader stopped at: {src, n, w, h, title, boxes, marks}, the last two in fractions of the page; or null. */
export async function page(sha) {
  const p = await run(['page'], 'readonly', t => t.objectStore('page').get(sha)).catch(() => null); if (!p) return null;
  if (now.sha !== sha || now.at !== p.at) { if (now.src) URL.revokeObjectURL(now.src); now = { sha, at: p.at, src: URL.createObjectURL(p.blob) }; } return { ...p, src: now.src };
}
export async function drop(sha) { URL.revokeObjectURL(covers.get(sha)); covers.delete(sha); await run(['cover', 'page'], 'readwrite', t => { t.objectStore('cover').delete(sha); t.objectStore('page').delete(sha); }).catch(() => { }); }

const small = (cv, width) => { const k = Math.min(1, width / cv.width), o = document.createElement('canvas'); o.width = Math.max(1, Math.round(cv.width * k)); o.height = Math.max(1, Math.round(cv.height * k)); const c = o.getContext('2d'); c.imageSmoothingQuality = 'high'; c.fillStyle = '#fff'; c.fillRect(0, 0, o.width, o.height); c.drawImage(cv, 0, 0, o.width, o.height); return new Promise(ok => o.toBlob(ok, 'image/webp', 0.84)); };
async function drawn(pg, width) { const cv = document.createElement('canvas'); await pg.render(cv, width / pg.w / (window.devicePixelRatio || 1)).done; return cv; }
/** A title from inside the file is used only when it reads like one: many hold the name of a template or of a Word file. */
export function heading(t, name = '') {
  t = String(t || '').replace(/\s+/g, ' ').trim(); const own = name.replace(/\.\w{2,4}$/, '').replace(/_+/g, ' ').trim();
  return t.length > 11 && t.length < 260 && /\s|[\u3400-\u9fff]{6}/.test(t) && !/^(microsoft|untitled|powerpoint|slide|layout|template|paper title|title|document|無標題|doi:|arxiv:)|\.(docx?|pptx?|tex|dvi|pdf|indd|qxd|rtf)\b|[\uFFFD\u0000-\u001f]/i.test(t) ? t : own;
}
/**
 * Takes the pictures of a file. `cv`: page `n` as it is drawn on the screen, so it need not be drawn again.
 * @param {object} d  a document from doc.js   @param {{boxes?:object[], marks?:object[]}} rec  what the reader did with it
 */
export async function take(d, n, rec = {}, cv) {
  if (d.kind === 'lesson') return; const pg = await d.page(n), at = r => { const v = pg.toView(r, 1); return [v.x / pg.w, v.y / pg.h, v.w / pg.w, v.h / pg.h].map(x => +x.toFixed(4)); };
  const blob = await small(cv || await drawn(pg, PAGE), PAGE), first = n === 1 ? await small(cv || await drawn(pg, PAGE), COVER) : covers.has(d.sha256) ? null : await small(await drawn(await d.page(1), COVER * 2), COVER); if (!blob) return;
  const title = heading(await d.title?.().catch(() => ''), d.name), p = { sha: d.sha256, n, w: Math.round(pg.w), h: Math.round(pg.h), title, blob, at: Date.now(), boxes: (rec.boxes || []).filter(b => b.page === n && b.rect).map(b => at(b.rect)).slice(0, 40), marks: (rec.marks || []).filter(m => m.page === n).flatMap(m => m.rects.map(r => [m.color, ...at(r)])).slice(0, 400) };
  await run(['cover', 'page'], 'readwrite', t => { if (first) t.objectStore('cover').put({ sha: d.sha256, blob: first }); t.objectStore('page').put(p); }); if (first) known(d.sha256, first);
}
