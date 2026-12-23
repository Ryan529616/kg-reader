// Backend: the signed-in Antigravity CLI (`agy`, a Google account), spoken to over its Agent Client Protocol, which is how Google lets other
// programs show it. The program runs as it is: signing in stays between the user and Google, and nothing here updates it.
// A call of its own (匿名) gets an agent without tools and an empty folder instead of ~/.gemini: no memory, rules, skills or MCP servers are read,
// and the transcript goes with the folder when the answer is there. Checked with 1.6.3.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { config } from '../config.mjs';
import { answersIn, EFFORTS } from '../settings.mjs';
import { words } from './words.mjs';
import { validate } from './schemas.mjs';
import { AgentError, Talk, capture, clear, findExe, looseJson, messages, scratch } from './proc.mjs';

export const SAY = messages('Gemini', {
  login: '請開一個終端機執行 agy login，用 Google 帳號登入後再按重試。',
  missing: '找不到 agy 指令。要用 Gemini，請先安裝 Google 的 Antigravity CLI。',
});

/** The Google login is used, never an API key. The program would replace itself by a newer version when it starts; that is not for a reader to set off. */
export function cliEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GEMINI_|GOOGLE_|AGY_|ANTIGRAVITY_|ANTHROPIC_|CLAUDE|OPENAI_|CODEX_)/i.test(k)) env[k] = v;
  env.AGY_CLI_DISABLE_AUTO_UPDATE = 'true'; return env;
}
export function geminiExe() {
  if (config.geminiCmd !== 'agy' || process.platform !== 'win32') return config.geminiCmd;
  return findExe('agy.exe', [path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local'), 'agy/bin')]) || config.geminiCmd;
}

/** One `agy acp`: requests to it, its news about the answer (`onNews`), and its questions whether it may do something (`onAsk`: yes or no). */
export class Acp {
  constructor(args, cwd, env = cliEnv()) {
    this.n = 0; this.calls = new Map(); this.onNews = () => { }; this.onAsk = async () => false;
    const t = this.talk = new Talk(geminiExe(), [...config.geminiArgs, 'acp', ...args], env, cwd, SAY);
    t.onEnd = e => { this.over = e; for (const [, no] of this.calls.values()) no(e); this.calls.clear(); };
    t.onLine = j => {
      if (!j.method) { const c = this.calls.get(j.id); this.calls.delete(j.id); if (c) j.error ? c[1](this.wrong(j.error)) : c[0](j.result || {}); return; }
      const p = j.params || {};
      if (j.method === 'session/update') { if (!this.id || p.sessionId === this.id) this.onNews(p.update || {}); return; }
      if (j.id === undefined) return;
      if (j.method === 'session/request_permission') return this.asked(j.id, p);
      t.send({ jsonrpc: '2.0', id: j.id, error: { code: -32601, message: 'not supported by this host' } });
    };
  }
  wrong(e) { const text = [e.message, e.data && JSON.stringify(e.data)].filter(Boolean).join('\n'); return e.code === -32000 ? new AgentError('auth', SAY.auth, text) : this.talk.fail(text); }
  call(method, params) {
    return new Promise((ok, no) => {
      if (!this.talk.alive) return no(this.over || this.talk.fail(this.talk.err));
      const id = ++this.n; this.calls.set(id, [ok, no]); this.talk.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  async asked(id, p) {
    const pick = kind => p.options?.find(o => o.kind === kind)?.optionId, yes = pick('allow_once'), no = pick('reject_once');
    const a = yes === undefined ? null : await this.onAsk(p); // without a plain yes to give it is not a question for this window
    this.talk.send({ jsonrpc: '2.0', id, result: { outcome: a ? { outcome: 'selected', optionId: yes } : a === false && no !== undefined ? { outcome: 'selected', optionId: no } : { outcome: 'cancelled' } } });
  }
  /** Opens a conversation, a new one or an earlier one again; `rules` are added to what the agent is told. */
  async open({ cwd, resume, rules }) {
    await this.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'kg-reader', title: 'KG Reader', version: '1' } });
    const o = { cwd, mcpServers: [], ...(rules ? { _meta: { antigravity: { systemPrompt: { append: rules } } } } : {}) };
    const s = resume ? await this.call('session/resume', { sessionId: resume, ...o }) : await this.call('session/new', o); this.id = resume || s.sessionId; return s;
  }
  set(configId, value) { return this.call('session/set_config_option', { sessionId: this.id, configId, value }); }
  prompt(content) { return this.call('session/prompt', { sessionId: this.id, prompt: content.map(c => (c.type === 'text' ? { type: 'text', text: c.text } : { type: 'image', mimeType: c.source.media_type, data: c.source.data })) }); }
}
/** Takes a conversation out of the user's own list again; the program has to be closed first. */
export const erase = id => capture(geminiExe(), [...config.geminiArgs, 'conversations', 'clean', '--yes', id], cliEnv()).catch(() => { });
/** What was used, by the names the others have for it. */
export const used = u => u && { input_tokens: u.inputTokens, cached_input_tokens: u.cachedReadTokens, output_tokens: u.outputTokens };
/** What is wrong with an answer that should have been JSON of this shape: '' when nothing is. */
export const flaw = (text, schema) => { const j = looseJson(text); return j ? validate(schema, j).slice(0, 5).join('; ') : 'not JSON'; };
/** Is the JSON complete? The end of the turn can come many seconds after the last word. */
export const complete = (text, schema) => /\}\s*(?:```)?\s*$/.test(text) && !flaw(text, schema);
/** How long the end of the turn, which says what was used, is still waited for. */
export const GRACE = 1500;

const PLAIN = '---\nname: kgr-plain\ndescription: Answers one question about a document. No tools.\ntools: []\nexcludeDefaultComponents: true\nmainAgent: true\nsubagent: false\n---\n\n';
/** Belt and braces: the agent has no tools; should it ever get one, nothing is allowed. */
const DENY = { permissions: { deny: ['read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)', 'command(*)', 'mcp(*)'] } };
const inUse = new Map(); // the folders in use, and the program in each
process.on('exit', () => { for (const [dir, acp] of inUse) { acp?.talk.p.kill(); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }); } catch { } } });
/** `work(acp)` with a program that knows only `rules`, in folders of its own that are gone afterwards. The number of the installation is kept, so that Google does not see a new one with every question. */
async function alone(rules, { timeoutMs, signal }, work) {
  if (signal?.aborted) throw new AgentError('cancelled', SAY.cancelled);
  const dir = scratch('gemini'), cwd = path.join(dir, 'work'), own = path.join(dir, 'gemini/antigravity-cli'), agents = path.join(cwd, '.agents/agents'), number = path.join(config.dataDir, 'gemini-id'), its = path.join(own, 'installation_id');
  let acp, timer, stop; inUse.set(dir);
  try {
    for (const d of [agents, own, path.join(dir, 'tmp')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(agents, 'kgr-plain.md'), PLAIN + rules); fs.writeFileSync(path.join(own, 'settings.json'), JSON.stringify(DENY)); if (fs.existsSync(number)) fs.copyFileSync(number, its);
    const halted = new Promise((_, no) => { timer = setTimeout(() => no(new AgentError('timeout', `Gemini 在 ${Math.round(timeoutMs / 1000)} 秒內沒有答完，已停止這次呼叫。可以按重試，或把問題縮小一點。`)), timeoutMs); stop = () => no(new AgentError('cancelled', SAY.cancelled)); signal?.addEventListener('abort', stop); });
    acp = new Acp(['--agent=kgr-plain', `--gemini-dir=${path.dirname(own)}`, '--disable-telemetry', '--include-default-customizations=false'], cwd, { ...cliEnv(), TEMP: path.join(dir, 'tmp'), TMP: path.join(dir, 'tmp') }); inUse.set(dir, acp);
    return await Promise.race([work(acp, cwd), halted]);
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', stop); acp?.talk.kill();
    try { if (!fs.existsSync(number) && fs.existsSync(its)) { fs.mkdirSync(config.dataDir, { recursive: true }); fs.copyFileSync(its, number); } } catch { }
    clear(dir).then(() => inUse.delete(dir));
  }
}

const ABOUT = [[/neon|carbon/, '適合難的問題'], [/helium|hydrogen/, '快，適合日常的問題']];
/** The list has one entry for each thinking level. Models of others, and pairs of two models, are left out. */
function modelsOf(list = []) {
  const all = new Map();
  for (const { modelId = '', name = '' } of list) {
    const m = /^(gemini-[\w.-]+?)(?:-(low|medium|high|xhigh|max))?$/.exec(modelId); if (!m || /orchestrator/.test(modelId)) continue;
    if (!all.has(m[1])) all.set(m[1], { id: m[1], label: name.replace(/\s*\([^()]*\)\s*$/, '').slice(0, 60) || m[1], full: m[1], about: (ABOUT.find(([re]) => re.test(m[1])) || [0, ''])[1], older: false, efforts: [] });
    if (m[2]) all.get(m[1]).efforts.push(m[2]);
  }
  return [...all.values()].map(m => ({ ...m, efforts: EFFORTS.filter(e => m.efforts.includes(e)) }));
}
let before = [], mine = '', check = null; // the models at the last check and the one the account uses by itself, for a time when the program does not answer; the check that is going on
async function look() {
  try {
    const s = await alone('', { timeoutMs: 30000 }, (acp, cwd) => acp.open({ cwd })), at = s.models?.currentModelId || '';
    before = modelsOf(s.models?.availableModels); mine = before.find(m => at === m.id || EFFORTS.some(e => at === `${m.id}-${e}`))?.id || before[0]?.id || ''; return { ok: true, models: before, mine };
  } catch (e) { return e.code === 'missing' || e.code === 'auth' ? { ok: false, code: e.code, message: SAY[e.code], models: [] } : { ok: null, models: before, mine }; }
}
/** Login state and the models this account can pick. The program says both when a conversation is opened, before anything is asked. The others are not kept waiting for it: `busy` says that it has not answered yet. */
export async function geminiStatus() {
  if (config.geminiOff) return { ok: false, code: 'missing', message: SAY.missing, models: [] };
  check ||= look().finally(() => { check = null; });
  return Promise.race([check, new Promise(ok => { setTimeout(() => ok({ ok: null, busy: true, models: before, mine }), 6000).unref(); })]);
}

/** Same contract as runClaude. A schema cannot be handed over, so the shape is asked for in words, read with some patience, and asked for once more when it is wrong. */
export async function runGemini({ model, effort, system, content, schema, onDelta, timeoutMs, signal }) {
  const t0 = Date.now(), w = words({ language: answersIn() });
  return alone(system + (schema ? w.json(schema) : ''), { timeoutMs, signal }, async (acp, cwd) => {
    const say = blocks => new Promise((ok, no) => {
      let text = '', part; const end = r => ok({ text, usage: used(r?.usage) });
      acp.onNews = u => {
        if (u.sessionUpdate === 'tool_call') return no(new AgentError('unsafe', SAY.unsafe, u.name)); // none is offered; if one ever runs, stop at once
        if (u.sessionUpdate !== 'agent_message_chunk' || !u.content?.text) return;
        const s = (text && u.messageId !== part ? '\n\n' : '') + u.content.text; part = u.messageId; text += s;
        if (!schema) onDelta?.(s); else if (complete(text, schema)) setTimeout(end, GRACE);
      };
      acp.prompt(blocks).then(end, no);
    });
    await acp.open({ cwd }); if (model) await acp.set('model', model); if (effort) await acp.set('thought_level', effort);
    let r = await say(content), wrong = schema && flaw(r.text, schema); if (wrong) r = await say([{ type: 'text', text: w.again(wrong) }]);
    return { json: schema ? looseJson(r.text) : undefined, raw: r.text, ms: Date.now() - t0, model: model || 'gemini', usage: r.usage };
  });
}
