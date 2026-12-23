// Backend: run the logged-in `claude` CLI non-interactively. No tools, no MCP, no session saved,
// safe mode (no CLAUDE.md, plugins, hooks), in an empty temp folder. Images go in as base64
// content blocks over stream-json, so the model never needs file access.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { config } from '../config.mjs';
import { AgentError, runProcess, capture, findExe, classify, messages, parseJson, jsonPart } from './proc.mjs';

export const SAY = messages('Claude', {
  login: '請開一個終端機執行 claude，用 /login 登入後再按重試。',
  missing: '找不到 claude 指令。要用 Claude，請先安裝 Claude Code。',
});

// The subscription login is used, never an API key, and nothing from a parent Claude session leaks in. Only the folder the user keeps Claude Code's own files in, login included, stays.
export function cliEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(ANTHROPIC_|CLAUDE(?!_CONFIG_DIR$))/i.test(k)) env[k] = v;
  env.DISABLE_AUTOUPDATER = '1'; // a reader must never update or replace the user's Claude Code
  if (config.claudeConfigDir) env.CLAUDE_CONFIG_DIR = config.claudeConfigDir;
  return env;
}

/** `claude` from PATH, or from the places its installers use when PATH has no entry (a failed winget update removes the link but keeps the program). */
export function claudeExe() {
  if (config.claudeCmd !== 'claude' || process.platform !== 'win32') return config.claudeCmd;
  const home = os.homedir(), pkgs = path.join(home, 'AppData/Local/Microsoft/WinGet/Packages');
  let winget = []; try { winget = fs.readdirSync(pkgs).filter(d => d.startsWith('Anthropic.ClaudeCode')).map(d => path.join(pkgs, d)); } catch { }
  return findExe('claude.exe', [path.join(home, '.local/bin'), ...winget], ['@anthropic-ai/claude-code/bin']) || config.claudeCmd;
}

// No tools, no MCP, no session saved, safe mode: the same for every start of the CLI.
const CLOSED = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--tools', '', '--strict-mcp-config',
  '--safe-mode', '--disable-slash-commands', '--no-session-persistence', '--no-chrome'];

const ABOUT = { 'For complex work and everyday tasks': '複雜的工作和日常都適合', 'For your toughest challenges': '留給最難的問題', 'Most efficient for simpler tasks': '簡單的事最省', 'Fastest for quick answers': '最快，適合短問題' };
// Shown only when the CLI cannot list its models. The names carry no version because the CLI decides which one an alias means.
const ALIASES = ['opus', 'fable', 'sonnet', 'haiku'].map(id => ({ id, label: 'Claude ' + id[0].toUpperCase() + id.slice(1), full: '', about: '', older: false, efforts: null }));
/** The models this account can pick, with full names. This asks the CLI itself: it answers the first message of its protocol without a model call. */
export async function claudeModels() {
  let out; try { out = await capture(claudeExe(), [...config.claudeArgs, ...CLOSED], cliEnv(), { input: JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }) + '\n' }); }
  catch { return ALIASES; }
  const line = String(out || '').split('\n').find(l => l.includes('"control_response"')), list = parseJson(line)?.response?.response?.models;
  const models = (Array.isArray(list) ? list : []).filter(m => m.value !== 'default' && /^[\w.-]{1,60}$/.test(m.value) && m.displayName)
    .map(m => ({ id: m.value, label: 'Claude ' + String(m.displayName).replace(/^Claude /, '').slice(0, 60), full: String(m.resolvedModel || m.value).slice(0, 80), about: ABOUT[m.description] || String(m.description || '').slice(0, 120), older: !!m.overflow, efforts: m.supportedEffortLevels || [] }));
  return models.length ? models : ALIASES;
}

/** Login state without spending a model call. */
export async function claudeStatus() {
  let out; try { out = await capture(claudeExe(), [...config.claudeArgs, 'auth', 'status'], cliEnv()); }
  catch { return { ok: false, code: 'missing', message: SAY.missing }; }
  const j = parseJson(jsonPart(out));
  if (!j) return { ok: null };
  return j.loggedIn ? { ok: true } : { ok: false, code: 'auth', message: SAY.auth };
}

/**
 * @param {object} o
 * @param {string} o.model   alias or full model name
 * @param {string} [o.effort] how long it thinks; empty leaves it to the CLI
 * @param {string} o.system  system prompt
 * @param {Array}  o.content user content blocks ({type:'text'} / {type:'image'})
 * @param {object} [o.schema] JSON schema; without it the answer is free text
 * @param {(s:string)=>void} [o.onDelta] text as it is written
 * @returns {Promise<{json:any, raw:string, ms:number, model:string, init:object, usage:object}>}
 */
export async function runClaude(o) {
  try { return await once(o); } catch (e) {
    // The cache mark must agree with the ones the CLI adds itself. If a CLI version changes them, answer without the mark.
    if (!/cache_control/.test(e.detail || '') || !o.content.some(c => c.cache_control)) throw e;
    return once({ ...o, content: o.content.map(({ cache_control, ...c }) => c) });
  }
}
async function once({ model, effort, system, content, schema, onDelta, timeoutMs, signal }) {
  let init = null, result = null;
  const r = await runProcess({
    exe: claudeExe(), env: cliEnv(), who: 'Claude', say: SAY, signal, timeoutMs,
    args: () => [...config.claudeArgs, ...CLOSED, '--model', model, '--system-prompt', system, ...(effort ? ['--effort', effort] : []),
      ...(schema ? ['--json-schema', JSON.stringify(schema)] : []), ...(onDelta ? ['--include-partial-messages'] : [])],
    stdin: JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n',
    onLine: (j, stop) => {
      if (j.type === 'system' && j.subtype === 'init') {
        init = { model: j.model, tools: j.tools || [], mcp: (j.mcp_servers || []).map(s => s.name), plugins: (j.plugins || []).length };
        // Belt and braces: the flags should give an empty list; refuse to go on if they ever stop doing so.
        if (init.tools.some(t => t !== 'StructuredOutput') || init.mcp.length) stop(new AgentError('unsafe', SAY.unsafe, JSON.stringify(init)));
      }
      if (j.type === 'stream_event' && j.event?.delta?.type === 'text_delta') onDelta?.(j.event.delta.text);
      if (j.type === 'result') result = j;
    },
  });
  if (!result || result.is_error || r.code !== 0) {
    const text = result ? [result.result, result.api_error_status, result.subtype, r.err].filter(Boolean).join('\n') : [r.err, r.out.slice(-2000)].join('\n');
    const kind = classify(text);
    throw new AgentError(kind, SAY[kind], text.slice(0, 1500));
  }
  const raw = typeof result.result === 'string' ? result.result : '';
  const json = schema ? result.structured_output || parseJson(raw) : undefined;
  return { json, raw: raw || JSON.stringify(json), ms: r.ms, model: init?.model || model, init, usage: result.usage };
}
