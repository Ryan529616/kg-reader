// Calls to the local server. The token is new at every server start and lives only in this page.
const TOKEN = document.querySelector('meta[name=kgr-token]').content;
/** This load of the page. Private questions are kept in the server's memory under it and dropped when the page goes away. */
const VISIT = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const HEAD = { 'X-KGR-Token': TOKEN, 'X-KGR-Visit': VISIT }, JSON_HEAD = { ...HEAD, 'Content-Type': 'application/json' };
export const leaving = () => fetch('/api/leave', { method: 'POST', keepalive: true, headers: JSON_HEAD, body: '{}' }).catch(() => { });
addEventListener('pagehide', leaving);
const OFFLINE = window.chrome?.webview ? '閱讀器正在重新連線，請稍等再試一次。' : '連不到 KG Reader 的伺服器。請重新執行 start.cmd，再重新整理這一頁。';

export class ApiError extends Error { constructor(code, message) { super(message); this.code = code; } }

export async function api(path, body, signal) {
  let r;
  try {
    r = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET', signal,
      headers: body ? JSON_HEAD : HEAD,
      body: body && JSON.stringify(body),
    });
  } catch (e) {
    throw e.name === 'AbortError' ? new ApiError('cancelled', '已停止。') : new ApiError('offline', OFFLINE);
  }
  let j = null; try { j = await r.json(); } catch { }
  if (!r.ok) throw new ApiError(j?.error?.code || 'x', j?.error?.message || '沒有成功，請再試一次。');
  return j;
}

/** A call that answers in JSON lines; onLine gets each one as it arrives. */
export async function stream(path, body, signal, onLine) {
  let r;
  try {
    r = await fetch('/api/' + path, { method: 'POST', signal, headers: JSON_HEAD, body: JSON.stringify(body) });
    if (!r.ok) { let j = null; try { j = await r.json(); } catch { } throw new ApiError(j?.error?.code || 'x', j?.error?.message || '沒有成功，請再試一次。'); }
    const rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
    for (;;) {
      const { value, done } = await rd.read(); if (done) return;
      buf += value; let i;
      while ((i = buf.indexOf('\n')) >= 0) { const j = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (j.error) throw new ApiError(j.error.code, j.error.message); onLine(j); }
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw e.name === 'AbortError' ? new ApiError('cancelled', '已停止。') : new ApiError('offline', OFFLINE);
  }
}

/** A picture of a lesson. */
export async function blobOf(path) { const r = await fetch('/api/' + path, { headers: HEAD }); if (!r.ok) throw new ApiError('gone', '找不到這張圖。'); return r.blob(); }

/** Saved crop image as a blob URL (an <img src> cannot carry the token). */
export async function cropImage(sha, id) {
  const r = await fetch(`/api/crop/${sha}/${id}`, { headers: HEAD });
  return r.ok ? URL.createObjectURL(await r.blob()) : '';
}

export const toBase64 = blob => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = no;
  r.readAsDataURL(blob);
});
