// The Windows program around the page (app/src/ReaderWindow.cs). In an ordinary browser there is none, and `host` is null.
const wv = window.chrome?.webview, waits = new Map(); let last = 0, on = {};
const call = (m, files) => new Promise(ok => { const id = ++last; waits.set(id, ok); if (files) wv.postMessageWithAdditionalObjects({ ...m, id }, files); else wv.postMessage({ ...m, id }); });
wv?.addEventListener('message', e => {
  const m = e.data, handle = e.additionalObjects?.[0];
  if (m.id) { waits.get(m.id)?.({ ...m, handle }); waits.delete(m.id); } else on[m.do]?.(m, handle);
});
export const host = wv ? {
  tell: m => wv.postMessage(m),
  /** `handlers`: what the program may ask for, by name. */
  ready(handlers) { on = handlers; wv.postMessage({ do: 'ready' }); },
  /** The system's file dialog: {path, handle}, or no path when it was closed. */
  pick: () => call({ do: 'pick' }),
  /** The system's dialog for a folder, starting at `path`: {path}, or no path when it was closed. */
  folder: path => call({ do: 'folder', path }),
  /** A file by its place on the disk: {handle} that may be read and written without asking again, or {missing}. */
  file: path => call({ do: 'file', path }),
  /** The same, only to look at it: a window that has it open does not come to the front. */
  peek: path => call({ do: 'peek', path }),
  /** Where a dropped or pasted file lies, '' when it is not on the disk. */
  pathOf: async file => { try { return (await call({ do: 'path' }, [file])).path || ''; } catch { return ''; } },
  /** {login, openWith}: starting with Windows, and the "open with" list. */
  setup: () => call({ do: 'setup' }), set: (key, value) => call({ do: 'set', key, on: value }),
} : null;
