// Files opened before. The browser keeps a handle to each file, not a copy, so a click can read it again from where it is.
import * as pics from './pics.js';
const open = () => new Promise((ok, no) => { const r = indexedDB.open('kgr', 1); r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'sha' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function run(mode, fn) {
  const db = await open(); try { return await new Promise((ok, no) => { const t = db.transaction('files', mode), q = fn(t.objectStore('files')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); } finally { db.close(); }
}
/** Files that are in a workspace: they are remembered however long ago they were opened. */
export const held = new Set();
const all = async () => { try { return await run('readonly', s => s.getAll()); } catch { return []; } };
/** What was opened, the last one first. A file that was only put into a workspace has no time yet. */
export const recent = async () => (await all()).filter(o => o.at).sort((a, b) => b.at - a.at);
export const find = async sha => (await all()).find(o => o.sha === sha);
/** `path` is known only in the Windows program, which can open the file again without asking. `quiet`: it was opened in 匿名, so no picture may be made of it, also not later, until it is read without. */
export async function keep(sha, name, pages, handle, path = '', lesson, opened = true, quiet = false) {
  if (!handle && !lesson) return; // a lesson is known by its name: {id, kind}
  try {
    const old = await all(), was = old.find(o => o.sha === sha); await run('readwrite', s => s.put({ sha, name, pages, handle, path, ...(lesson && { lesson }), at: opened ? Date.now() : was?.at || 0, quiet: opened ? quiet : was?.quiet }));
    for (const o of old) if (o.sha !== sha && handle && o.handle && (path ? o.path?.toLowerCase() === path.toLowerCase() : await o.handle.isSameEntry?.(handle))) await erase(o.sha); // the file was saved again under the same name
    for (const o of old.filter(x => x.at && x.sha !== sha).sort((a, b) => b.at - a.at).slice(29)) await drop(o.sha);
  } catch (e) { console.warn(e); }
}
/** 匿名 was switched on or off over this file. */
export async function hush(sha, quiet) { const o = await find(sha); if (o && o.quiet !== quiet) await run('readwrite', s => s.put({ ...o, quiet })).catch(() => { }); }
const erase = sha => { pics.drop(sha); return run('readwrite', s => s.delete(sha)).catch(() => { }); };
/** Off the list. One that is in a workspace can still be opened from there. */
export const drop = async sha => { const o = held.has(sha) && await find(sha); return o ? run('readwrite', s => s.put({ ...o, at: 0 })).catch(() => { }) : erase(sha); };
/** May we read it without asking? 'granted', 'prompt' (a click can ask) or 'denied'. */
export const allowed = async (o, ask) => { try { return await (ask ? o.handle.requestPermission({ mode: 'read' }) : o.handle.queryPermission({ mode: 'read' })); } catch { return 'granted'; } };
