// 存進 PDF: a copy with the highlights, or the opened file itself. Opened by Ctrl+S, from the list of highlights, and before a file is closed.
import { withMarks, stamp, overwrite, write, SaveError } from './pdfsave.js';
import { esc, icon } from './render.js';

const MARKED = '（畫線）', copyName = name => { const n = name.replace(/\.pdf$/i, ''); return (n.endsWith(MARKED) ? n : n + MARKED) + '.pdf'; };

/** @param {{now:()=>{doc:object, rec:object}, done:(doc:object, rec:object, saved:{sig:string, name:string})=>void, toast:(m:string)=>void}} o */
export function setupSave(dlg, { now, done, toast }) {
  let running = null;
  const q = s => dlg.querySelector(s);
  const error = m => { q('.sp').innerHTML = `<span class="fg" role="alert">${esc(m)}</span>`; };

  /** @returns {Promise<'saved'|'later'|'cancel'>} */
  function ask(why) {
    const { doc, rec } = now(), n = rec.marks.length, sig = stamp(rec.marks), name = esc(doc.name), away = why !== 'key'; let out = null, answer = 'cancel';
    dlg.className = 'sm';
    dlg.innerHTML = `<h2>${away ? '畫線還沒存進 PDF' : '把畫線存進 PDF'}<button class="sq" data-w="cancel" aria-label="關閉">${icon('close')}</button></h2><div class="bd">
      <p>${n ? `${n} 條畫線會寫成標準的螢光筆註解，其他 PDF 軟體也看得到。` : '畫線都刪掉了，存了以後 PDF 裡的也會拿掉。'}${away ? '不存也沒關係，它們會留在閱讀器裡，下次打開還在。' : ''}</p>
      <div class="ways"><button type="button" data-w="as" disabled>${icon('copy')}<span><b>另存新檔</b>存成「${esc(copyName(doc.name))}」，原檔不動。</span></button>
      <button type="button" data-w="over" disabled>${icon('doc')}<span><b>覆寫原檔</b>${doc.handle ? `直接寫進「${name}」。只加上畫線，內文不變。` : window.chrome?.webview ? '這是貼上來的，電腦裡沒有原檔。' : '這個檔案是用拖曳或貼上打開的，瀏覽器不讓網頁寫回去。用「開檔」選它一次就可以覆寫。'}</span></button></div></div>
      <div class="ft"><span class="sp" role="status">準備中…</span><button type="button" class="ln" data-w="later">${away ? '先不存' : '取消'}</button></div>`;
    return new Promise(ok => {
      const ready = v => { for (const b of dlg.querySelectorAll('[data-w=as],[data-w=over]')) b.disabled = !v || (b.dataset.w === 'over' && !doc.handle); };
      dlg.onclose = () => { dlg.onclose = dlg.onclick = null; dlg.innerHTML = ''; ok(answer); };
      dlg.onclick = async e => {
        const w = e.target.closest('[data-w]')?.dataset.w; if (!w) return;
        if (w === 'cancel' || w === 'later') { answer = w === 'later' && away ? 'later' : 'cancel'; return dlg.close(); }
        ready(false); q('.sp').textContent = '存檔中…';
        try {
          let saved = doc.name;
          if (w === 'over') await overwrite(doc.handle, doc.sha256, out);
          else if (window.showSaveFilePicker) { const h = await showSaveFilePicker({ suggestedName: copyName(doc.name), types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }] }); await write(h, out); saved = h.name; }
          else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([out], { type: 'application/pdf' })); a.download = saved = copyName(doc.name); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
          answer = 'saved'; done(doc, rec, { sig, name: saved }); toast(why === 'close' && !window.chrome?.webview ? `已存進「${saved}」，可以關掉視窗了。` : `已存進「${saved}」。`); dlg.close();
        } catch (x) { if (!dlg.open) return; ready(true); if (x?.name === 'AbortError') q('.sp').textContent = ''; else { if (!(x instanceof SaveError)) console.warn(x); error(x instanceof SaveError ? x.message : '沒有存成功，請再試一次。'); } }
      };
      dlg.showModal();
      doc.bytes().then(b => withMarks(b, doc.sha256, rec.marks)).then(b => { out = b; if (dlg.open && q('.ways')) { ready(true); q('.sp').textContent = ''; q('[data-w=as]').focus(); } }, x => { if (dlg.open && q('.ways')) error(x instanceof SaveError ? x.message : '畫線存不進這份 PDF。'); });
    });
  }
  return {
    get busy() { return !!running; },
    /** Only one of these at a time; whoever asks meanwhile gets the same answer. */
    ask: why => (running ??= ask(why).finally(() => { running = null; })),
  };
}
