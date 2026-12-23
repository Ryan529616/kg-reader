// Highlights written into the PDF itself, as ordinary highlight annotations any PDF program shows.
// The new part is added behind the untouched original, followed by one line that says where the original ends. So the reader finds
// the same file again (same record, same questions), can take its own marks out before writing new ones, and never writes them twice.
import * as pdfjs from '/vendor/pdfjs/legacy/build/pdf.min.mjs';
import { strips } from './marks.js';

const COLORS = { yellow: [255, 238, 58], pink: [255, 162, 206], orange: [255, 191, 115], green: [174, 240, 140], blue: [145, 220, 251], violet: [210, 180, 251] }; // the same as --c in app.css
const NAME = 'KG Reader', TAIL = /\n%KG-Reader original=(\d{1,12}) sha256=([a-f0-9]{64})\n$/;
const hex = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
export class SaveError extends Error { }

/** Splits a file this reader has written into: {bytes: the original, sha256, full: all of it}. Any other file comes back as it is. */
export async function original(buf) {
  const all = new Uint8Array(buf), m = TAIL.exec(new TextDecoder('latin1').decode(all.subarray(-140)));
  if (m && +m[1] > 0 && +m[1] < all.length) { const bytes = all.slice(0, +m[1]); if (await hex(bytes) === m[2]) return { bytes, sha256: m[2], full: all }; }
  return { bytes: all, sha256: await hex(all), full: null };
}

/** Changes whenever a mark is added, removed, moved or recoloured, or its note is edited. */
export function stamp(marks) {
  let a = 0x811c9dc5, b = 0x1b873593; const s = marks.map(m => `${m.page} ${m.color} ${m.rects.map(r => r.map(x => x.toFixed(1)))}${m.note ? ' ' + m.note : ''}`).sort().join('\n');
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x01000193); b = Math.imul(b ^ s.charCodeAt(i), 0x5bd1e995) ^ (b >>> 13); }
  return marks.length + 'x' + (a >>> 0).toString(16) + (b >>> 0).toString(16);
}

const open = data => pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false });
const ours = a => a.subtype === 'Highlight' && a.titleObj?.str === NAME;

/** The original with these marks, as bytes. Checked by opening it again before anyone gets it. */
export async function withMarks(bytes, sha256, marks) {
  if (!marks.length) return bytes;
  const task = open(bytes.slice()); let out;
  try {
    const pdf = await task.promise;
    marks.forEach((m, i) => {
      const rects = strips(m.rects), box = [0, 1, 2, 3].map(k => Math[k < 2 ? 'min' : 'max'](...rects.map(r => r[k])));
      pdf.annotationStorage.setValue(`pdfjs_internal_editor_${i}`, { annotationType: pdfjs.AnnotationEditorType.HIGHLIGHT, pageIndex: m.page - 1, color: COLORS[m.color], opacity: 1, thickness: 12, rotation: 0, user: NAME, rect: box, structTreeParentId: null,
        quadPoints: rects.flatMap(([x0, y0, x1, y1]) => [x0, y1, x1, y1, x0, y0, x1, y0]), outlines: rects.map(([x0, y0, x1, y1]) => [x0, y0, x1, y0, x1, y1, x0, y1]), ...(m.note && { popup: { contents: m.note, rect: [box[2] + 6, box[3] - 90, box[2] + 206, box[3]] } }) });
    });
    const saved = await pdf.saveDocument(), end = new TextEncoder().encode(`\n%KG-Reader original=${bytes.length} sha256=${sha256}\n`);
    out = new Uint8Array(saved.length + end.length); out.set(saved); out.set(end, saved.length);
  } catch (e) { console.warn(e); throw new SaveError(e?.name === 'PasswordException' ? '這份 PDF 有密碼保護，畫線存不進去。' : '這份 PDF 的結構比較特別，畫線存不進去。'); }
  finally { task.destroy(); }
  let same = out.length > bytes.length; for (let i = 0; same && i < bytes.length; i++) if (bytes[i] !== out[i]) same = false;
  const back = same && await read(out, new Set(marks.map(m => m.page)));
  const notes = l => l.map(m => m.note || '').sort().join('\0');
  if (!back || back.length !== marks.length || notes(back) !== notes(marks)) throw new SaveError('寫好後檢查不過，所以沒有存。閱讀器裡的畫線都還在。');
  return out;
}

/** Marks this reader once wrote into a file: [{page, color, rects, note?}]. For a file that comes from another computer. */
export async function read(full, pages) {
  const task = open(full.slice()), out = [];
  try {
    const pdf = await task.promise;
    for (const n of pages || Array.from({ length: pdf.numPages }, (_, i) => i + 1)) for (const a of await (await pdf.getPage(n)).getAnnotations()) {
      if (!ours(a) || !a.quadPoints) continue; const q = a.quadPoints, rects = [];
      for (let i = 0; i + 7 < q.length; i += 8) { const xs = [q[i], q[i + 2], q[i + 4], q[i + 6]], ys = [q[i + 1], q[i + 3], q[i + 5], q[i + 7]]; rects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]); }
      const far = c => c.reduce((s, x, i) => s + Math.abs(x - (a.color?.[i] ?? 0)), 0); out.push({ page: n, color: Object.keys(COLORS).sort((x, y) => far(COLORS[x]) - far(COLORS[y]))[0], rects, ...(a.contentsObj?.str && { note: a.contentsObj.str.replace(/\r\n?/g, '\n') }) });
    }
  } finally { task.destroy(); }
  return out;
}

/** Writes over a file the reader has a handle to, but only when it still is the file that was opened. */
export async function overwrite(handle, sha256, out) {
  if (await handle.requestPermission?.({ mode: 'readwrite' }) === 'denied') throw new SaveError('瀏覽器沒有允許寫這個檔案。');
  let now; try { now = await original(await (await handle.getFile()).arrayBuffer()); } catch { throw new SaveError('找不到原檔，可能搬走或改名了。可以改用另存新檔。'); }
  if (now.sha256 !== sha256) throw new SaveError('原檔打開之後在別的地方改過了，所以沒有覆寫。可以改用另存新檔。');
  await write(handle, out);
}
export async function write(handle, out) {
  try { const w = await handle.createWritable(); await w.write(out); await w.close(); }
  catch (e) { console.warn(e); throw new SaveError(e?.name === 'NotAllowedError' ? '瀏覽器沒有允許寫這個檔案。' : '寫不進去，檔案可能正被別的程式開著。關掉後再試一次。'); }
  const back = new Uint8Array(await (await handle.getFile()).arrayBuffer()); if (back.length !== out.length || await hex(back) !== await hex(out)) throw new SaveError('寫完後讀回來的內容不一樣，請再存一次。');
}
