// Runs a model CLI once: empty temp folder, prompt on stdin, JSON lines on stdout, hard timeout, stops when the caller aborts.
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

export class AgentError extends Error {
  constructor(code, message, detail) { super(message); this.code = code; this.detail = detail; }
}

export const messages = (who, { login, missing }) => ({
  auth: `${who} 還沒登入，或登入已失效。${login}`,
  missing,
  limit: `${who} 的用量到上限了，請晚點再試，或換另一家的模型。`,
  cancelled: '已停止。',
  failed: `${who} 這次沒有成功回答，可以按重試。`,
  unsafe: `${who} 啟動時帶了不該有的工具，為了安全已停止這次呼叫。`,
});

export function classify(text) {
  const t = text.toLowerCase();
  if (/hit your .{0,40}limit|usage limit|rate.?limit|limit reached|quota|\b429\b/.test(t)) return 'limit';
  if (/not logged in|\/login|invalid api key|authentication|oauth|unauthorized|\b401\b/.test(t)) return 'auth';
  return 'failed';
}

/** First existing `name` on PATH, then in the folders its installers use, then where npm keeps it: npm puts only a script on PATH, and the program in `packages` next to it. */
export function findExe(name, installed, packages = []) {
  const on = (process.env.PATH || process.env.Path || '').split(path.delimiter).map(d => d.replace(/^"|"$/g, '')).filter(Boolean), npm = [path.join(os.homedir(), 'AppData/Roaming/npm'), ...on];
  for (const d of [...on, ...installed, ...npm.flatMap(d => packages.map(p => path.join(d, 'node_modules', p)))]) {
    const f = path.join(d, name);
    try { fs.statSync(f); return f; } catch { }
  }
  return null;
}

/**
 * Opens a window of its own for a program that talks with the user, such as the vendor's sign-in. It stays until a key is pressed, so that what was said last can be read.
 * Without a program it is an empty PowerShell, for a command the user pastes. The program is started by its name in its own folder: no quoting copes with every folder name.
 */
export function openWindow(exe, args = [], env = process.env) {
  if (process.platform !== 'win32') throw new AgentError('input', '這個按鈕只有 Windows 能用。請自己打開終端機執行。');
  const put = s => (/[\s&()^]/.test(s) ? `"${s}"` : s), own = exe ? `cmd.exe /d /s /c "${exe.includes('\\') ? '.\\' : ''}${path.basename(exe)} ${args.map(put).join(' ')} & pause"` : 'powershell.exe -NoLogo', at = exe && path.dirname(exe);
  const [file, list] = process.env.KGR_NO_OPEN ? [exe || 'powershell.exe', exe ? args : ['-NoProfile', '-Command', 'exit']] : ['cmd.exe', ['/d', '/s', '/c', `"start "KG Reader" ${own}"`]]; // a test sees no window
  spawn(file, list, { cwd: at && at !== '.' ? at : os.homedir(), env, stdio: 'ignore', detached: !process.env.KGR_NO_OPEN, windowsHide: true, windowsVerbatimArguments: file === 'cmd.exe' }).on('error', () => { }).unref();
}

/** Output of a short status command, or null when it does not finish. Rejects only when the program is missing. */
export function capture(exe, args, env, { ms = 15000, input } = {}) {
  return new Promise((resolve, reject) => {
    let out = '', c;
    const gone = () => reject(new AgentError('missing', 'missing'));
    try { c = spawn(exe, args, { env, windowsHide: true, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'], cwd: os.tmpdir() }); } catch { return gone(); }
    const timer = setTimeout(() => { c.kill(); resolve(null); }, ms);
    c.on('error', () => { clearTimeout(timer); gone(); });
    c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8');
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
    if (input) { c.stdin.on('error', () => { }); c.stdin.end(input); }
    c.on('close', () => { clearTimeout(timer); resolve(out); });
  });
}

/** The program lets go of its files a moment after it was ended. */
export const clear = dir => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 }).catch(() => { });
const LEFT = /^kgr-(?:call|gemini)-(\d+)-/; let tidied = false;
/** A folder for one call, with what is handed over for it. It carries the number of this process, so that one left by a reader that ended in the middle of an answer is known, and removed, at the next start. */
export function scratch(kind) {
  if (!tidied) for (const d of (tidied = true, fs.readdirSync(os.tmpdir()))) {
    const pid = +LEFT.exec(d)?.[1]; if (!pid) continue; let runs = pid === process.pid; try { runs ||= process.kill(pid, 0); } catch { }
    try { const f = path.join(os.tmpdir(), d); if (!runs || Date.now() - fs.statSync(f).mtimeMs > 6 * 3600e3) clear(f); } catch { }
  }
  return fs.mkdtempSync(path.join(os.tmpdir(), `kgr-${kind}-${process.pid}-`));
}

/**
 * @param {object} o
 * @param {(dir:string)=>string[]} o.args  builds the argument list; may write input files into the temp folder
 * @param {(line:object, stop:(e:Error)=>void)=>void} o.onLine
 * @returns {Promise<{code:number, out:string, err:string, ms:number}>}
 */
export function runProcess({ exe, args, env, stdin, timeoutMs, say, who, signal, onLine }) {
  return new Promise((resolve, reject) => {
    const cwd = scratch('call'), t0 = Date.now();
    let child, timer, out = '', err = '', buf = '', done = false;
    const finish = fn => {
      if (done) return;
      done = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      clear(cwd); fn();
    };
    const stop = e => { try { child?.kill(); } catch { } finish(() => reject(e)); };
    const onAbort = () => stop(new AgentError('cancelled', say.cancelled));
    if (signal?.aborted) return onAbort();
    try { child = spawn(exe, args(cwd), { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); }
    catch (e) { return stop(new AgentError('missing', say.missing, String(e))); }
    timer = setTimeout(() => stop(new AgentError('timeout', `${who} 在 ${Math.round(timeoutMs / 1000)} 秒內沒有答完，已停止這次呼叫。可以按重試，或把問題縮小一點。`)), timeoutMs);
    signal?.addEventListener('abort', onAbort);
    child.on('error', e => stop(new AgentError(e.code === 'ENOENT' ? 'missing' : 'failed', e.code === 'ENOENT' ? say.missing : say.failed, String(e))));
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => {
      out = (out + d).slice(-4000); buf += d;
      if (buf.length > 4e6) return stop(new AgentError('failed', say.failed, 'output too large'));
      let i;
      while (!done && (i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let j; try { j = JSON.parse(line); } catch { continue; }
        if (j && typeof j === 'object') onLine(j, stop);
      }
    });
    child.stderr.on('data', d => { err = (err + d).slice(-4000); });
    child.on('close', code => finish(() => resolve({ code, out, err, ms: Date.now() - t0 })));
    child.stdin.on('error', () => { });
    child.stdin.end(stdin);
  });
}

/** A child process that speaks JSON lines in both directions. */
export class Talk {
  constructor(exe, args, env, cwd, say) {
    this.say = say; this.err = ''; this.buf = ''; this.alive = true; this.onLine = () => { }; this.onEnd = () => { };
    try { this.p = spawn(exe, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch (e) { this.alive = false; throw new AgentError('missing', say.missing, String(e)); }
    this.p.stdout.setEncoding('utf8'); this.p.stderr.setEncoding('utf8'); this.p.stdin.on('error', () => { });
    this.p.stderr.on('data', d => { this.err = (this.err + d).slice(-4000); });
    this.p.stdout.on('data', d => { this.buf += d; let i; while ((i = this.buf.indexOf('\n')) >= 0) { const l = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1); let j; try { j = JSON.parse(l); } catch { continue; } if (j && typeof j === 'object') this.onLine(j); } });
    const end = e => { if (!this.alive) return; this.alive = false; this.onEnd(e); };
    this.p.on('error', e => end(new AgentError(e.code === 'ENOENT' ? 'missing' : 'failed', e.code === 'ENOENT' ? say.missing : say.failed, String(e))));
    this.p.on('close', code => end(this.fail(`${this.err}\nexit ${code}`)));
  }
  fail(text) { const kind = classify(text); return new AgentError(kind, this.say[kind], text.slice(0, 1500)); }
  send(o) { if (this.alive) this.p.stdin.write(JSON.stringify(o) + '\n'); }
  /** Also stops a command the agent is running at the moment. */
  kill() {
    if (!this.alive) return; this.alive = false;
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(this.p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => this.p.kill()); else this.p.kill();
  }
}

/** A JSON answer that came back as text, with or without a code fence. */
export const parseJson = s => { try { return JSON.parse(String(s).replace(/^```(?:json)?\s*|\s*```\s*$/g, '')); } catch { return undefined; } };
// LaTeX names that begin like an escape JSON knows: \nu is not a new line and a u
const N_NAME = /^n(?:u|e|eq|eqq|abla|ot|otin|ewline|i|leq|geq|mid|earrow|warrow|parallel|subseteq|supseteq)(?![a-zA-Z.])/;
/** The JSON object in an answer that was written as plain text: words around it, line breaks inside its strings and LaTeX with single backslashes are put right. */
export function looseJson(text) {
  const s = String(text ?? ''), a = s.indexOf('{'), z = s.lastIndexOf('}'); if (a < 0 || z < a) return undefined; let out = '', inside = false;
  for (let i = a; i <= z; i++) {
    const c = s[i], next = s.slice(i + 1, i + 14);
    if (c === '"') { inside = !inside; out += c; } else if (!inside) out += c; else if (c < ' ') out += c === '\n' ? '\\n' : c === '\t' ? '\\t' : '';
    else if (c !== '\\') out += c; else if (/^(?:["\\/]|u[0-9a-fA-F]{4}|[tr](?![a-zA-Z]))/.test(next) || (next[0] === 'n' && !N_NAME.test(next))) { out += c + next[0]; i++; } else out += '\\\\';
  }
  try { const j = JSON.parse(out); return j && typeof j === 'object' ? j : undefined; } catch { return undefined; }
}
/** The JSON object inside command output that may also carry warnings. */
export const jsonPart = s => String(s || '').slice(String(s || '').indexOf('{'), String(s || '').lastIndexOf('}') + 1);
