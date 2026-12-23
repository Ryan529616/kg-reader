// 一般 mode: the user's own Claude Code, Codex or Antigravity CLI, started with their settings, memory, tools, skills and MCP servers.
// One process per conversation stays open for a while, so a follow-up neither starts it again nor sends the paper again.
// Permission questions are passed on to the page. They are answered here only when the user chose 全部允許, or allowed that tool for the whole conversation;
// never the ones that come from the user's own hooks and rules or concern protected files. No flag that skips permissions is ever used.
// Antigravity says where a question comes from only while it decides by itself (自動) or edits freely (全部允許); under 先問我 a yes for the whole conversation therefore also covers its rules.
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { config } from '../config.mjs';
import { settings, answersIn } from '../settings.mjs';
import { words } from './words.mjs';
import { AgentError, Talk, looseJson, parseJson } from './proc.mjs';
import { claudeExe, cliEnv as claudeEnv, SAY as CLAUDE } from './claude-cli.mjs';
import { codexExe, cliEnv as codexEnv, SAY as CODEX, strict } from './codex-cli.mjs';
import { Acp, complete, erase, flaw, used, GRACE, SAY as GEMINI } from './gemini-cli.mjs';

const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + '…' : s; };
const SHELL = /^(Bash|PowerShell|Monitor)$/, sort = n => (SHELL.test(n) ? 'shell' : n);
/** Reasons for asking that no general yes covers: the user's hooks and rules, protected files, and what auto mode itself handed to a person. */
const OWN = /^(hook|rule|safetyCheck|classifier)$/;
const MODES = { ask: 'manual', auto: 'auto', all: 'manual' }, level = vendor => settings()[vendor + 'Ask'];
/** What a tool does, as a code: web/render.js has the words for it. Tools that are not listed go by their own name. */
const CODE = { Bash: 'run', PowerShell: 'run', Monitor: 'run', Read: 'read', Edit: 'edit', Write: 'write', NotebookEdit: 'edit', Glob: 'find', Grep: 'grep', WebSearch: 'web', WebFetch: 'page', Skill: 'skill', Agent: 'agent', Task: 'agent', ToolSearch: 'tools' };
const toolName = n => CODE[n] || String(n).replace(/^mcp__(.+?)__(.+)$/, (_, s, t) => `${s.replace(/^plugin_/, '')}: ${t}`);
/** One line that says what a tool call is about. */
const about = i => clip(String(i?.description || i?.file_path || i?.path || i?.command || i?.query || i?.url || i?.pattern || i?.skill || i?.prompt || '').replace(/\s+/g, ' ').trim(), 200);
/** What the user is to see before allowing something: all of it. The little that is ever too long is counted, and web/render.js says so. */
const MOST = 200000, whole = s => { s = String(s ?? ''); return s.length > MOST ? { detail: s.slice(0, MOST), left: s.length - MOST } : { detail: s }; };
const detail = (n, i = {}) => whole(SHELL.test(n) ? i.command + (i.dangerouslyDisableSandbox ? '\n\ndangerouslyDisableSandbox' : '') : n === 'Edit' ? `${i.file_path}\n\n− ${i.old_string}\n+ ${i.new_string}${i.replace_all ? '\n\nreplace_all' : ''}` : n === 'Write' ? `${i.file_path}\n\n${i.content}` : n === 'WebFetch' ? i.url : n === 'Read' ? i.file_path : JSON.stringify(i, null, 1));
const tell = () => words({ language: answersIn() });

function workdir() {
  const own = settings().workdir;
  if (own) { try { if (fs.statSync(own).isDirectory()) return own; } catch { } throw new AgentError('input', `找不到一般模式的工作資料夾：${own}。請到設定裡改。`); }
  const d = path.join(config.dataDir, 'workspace'); fs.mkdirSync(d, { recursive: true }); return d;
}

/** Collects one answer. Text that is followed by a tool call or another message was only a remark on the way; the last text is the answer. */
class Turn {
  constructor(h) { this.h = h; this.text = ''; this.steps = []; this.open = new Map(); }
  delta(s) { if (s) { this.text += s; this.h.onDelta?.(s); } }
  remark() { const said = this.text.trim(); this.text = ''; if (said) { this.steps.push({ said: clip(said, 600) }); this.h.onStep?.({ said: clip(said, 600) }); } }
  tool(id, name, what) { this.remark(); const s = { id, tool: name, what }; this.open.set(id, s); this.steps.push(s); this.h.onStep?.(s); }
  done(id, ok) { const s = this.open.get(id); if (s && s.ok === undefined) { s.ok = ok; this.h.onStep?.(s); } }
  record() { return this.steps.slice(-60).map(({ id, ...s }) => s); }
}

class ClaudeLive {
  who = 'Claude';
  constructor(o) {
    this.id = o.resume || randomUUID(); this.mode = MODES[level('claude')]; this.n = 0;
    this.talk = new Talk(claudeExe(), [...config.claudeArgs, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-mode', this.mode, '--permission-prompt-tool', 'stdio', '--permission-prompts', 'host', '--disallowedTools', 'AskUserQuestion', '--model', o.model, ...(o.effort ? ['--effort', o.effort] : []), '--append-system-prompt', o.system,
      ...(o.schema ? ['--json-schema', JSON.stringify(o.schema)] : []), ...(o.keep ? (o.resume ? ['--resume', this.id] : ['--session-id', this.id, '--name', o.name]) : ['--no-session-persistence'])], claudeEnv(), o.cwd, CLAUDE);
  }
  /** Follows the menu while the process runs. Should it refuse, it goes on asking, which is the safe side. */
  relevel() { const m = MODES[level('claude')]; if (m === this.mode) return; this.mode = m; this.talk.send({ type: 'control_request', request_id: 'level' + ++this.n, request: { subtype: 'set_permission_mode', mode: m === 'manual' ? 'default' : m } }); }
  ask(content, h, turn) {
    return new Promise((resolve, reject) => {
      const t = this.talk, waits = new Map(); let model = '';
      t.onEnd = reject; if (!t.alive) return reject(t.fail(t.err));
      t.onLine = async j => {
        if (j.type === 'control_cancel_request') return waits.get(j.request_id)?.abort();
        if (j.type === 'control_request') {
          const r = j.request || {}, reply = x => t.send({ type: 'control_response', response: { request_id: j.request_id, ...x } });
          if (r.subtype !== 'can_use_tool') return reply({ subtype: 'error', error: 'not supported by this host' });
          const c = new AbortController(), own = OWN.test(r.decision_reason_type || '') || r.requires_user_interaction === true; waits.set(j.request_id, c);
          const a = await h.onAsk({ tool: toolName(r.tool_name), sort: sort(r.tool_name), own, why: clip(r.input?.description || r.decision_reason || '', 300), ...detail(r.tool_name, r.input), always: !own }, c.signal);
          waits.delete(j.request_id); if (c.signal.aborted) return;
          return reply({ subtype: 'success', response: a !== 'no' ? { behavior: 'allow', updatedInput: r.input } : { behavior: 'deny', message: tell().no } });
        }
        if (j.parent_tool_use_id) return; // inside a sub-agent
        if (j.type === 'system' && j.subtype === 'init') model = j.model;
        else if (j.type === 'stream_event') { const e = j.event || {}; if (e.type === 'message_start') turn.remark(); else if (e.delta?.type === 'text_delta') turn.delta(e.delta.text); }
        else if (j.type === 'assistant') { for (const b of j.message?.content || []) if (b.type === 'tool_use' && b.name !== 'StructuredOutput') turn.tool(b.id, toolName(b.name), about(b.input)); }
        else if (j.type === 'user') { for (const b of Array.isArray(j.message?.content) ? j.message.content : []) if (b.type === 'tool_result') turn.done(b.tool_use_id, !b.is_error); }
        else if (j.type === 'result') {
          if (j.is_error) return reject(t.fail([j.result, ...(j.errors || []), j.api_error_status, j.subtype, t.err].filter(Boolean).join('\n')));
          const raw = typeof j.result === 'string' && j.result.trim() ? j.result : turn.text;
          resolve({ raw: raw || JSON.stringify(j.structured_output ?? ''), json: j.structured_output || parseJson(raw), model, usage: j.usage });
        }
      };
      t.send({ type: 'user', message: { role: 'user', content } });
    });
  }
}

class CodexLive {
  who = 'ChatGPT';
  constructor(o) { this.o = o; this.n = 0; this.calls = new Map(); this.talk = new Talk(codexExe(), [...config.codexArgs, 'app-server'], codexEnv(), o.cwd, CODEX); }
  call(method, params) { const id = ++this.n; return new Promise((ok, no) => { this.calls.set(id, [ok, no]); this.talk.send({ id, method, params }); }); }
  /** Handshake once, then the conversation: a new one, or the earlier one again. */
  async begin() {
    const { o } = this; await this.call('initialize', { clientInfo: { name: 'kg-reader', title: 'KG Reader', version: '1' }, capabilities: null }); this.talk.send({ method: 'initialized' });
    // Read-only: nothing is changed without the user's yes. Whether Codex asks is up to the model, so it is told to; stricter policies ask for every look at a file and then still run the command in the sandbox.
    const own = settings().codexAsk === 'ask' ? { cwd: o.cwd, model: o.model, developerInstructions: o.system + tell().askFirst, sandbox: 'read-only', approvalPolicy: 'on-request' } : { cwd: o.cwd, model: o.model, developerInstructions: o.system };
    const r = o.resume ? await this.call('thread/resume', { threadId: o.resume, excludeTurns: true, ...own }).catch(e => { throw new AgentError('resume', CODEX.failed, e.detail); }) : await this.call('thread/start', { ephemeral: !o.keep, ...own });
    this.id = r.thread.id; if (o.keep && !o.resume) this.call('thread/name/set', { threadId: this.id, name: o.name }).catch(() => { });
  }
  ask(content, h, turn) {
    return new Promise((resolve, reject) => {
      const t = this.talk, waits = new Map(), files = new Map(); let last = '', usage, failure = '';
      t.onEnd = e => { for (const [, no] of this.calls.values()) no(e); reject(e); }; if (!t.alive) return reject(t.fail(t.err));
      const what = i => about({ command: i.commandActions?.map(a => a.command).filter(Boolean).join('; ') || i.command, path: i.changes?.map(c => c.path).join(', '), query: i.query, description: i.type === 'mcpToolCall' ? about(i.arguments) : '' });
      const step = { commandExecution: () => 'run', fileChange: () => 'edit', mcpToolCall: i => `${i.server}: ${i.tool}`, webSearch: () => 'web', dynamicToolCall: i => i.tool, collabAgentToolCall: () => 'agent', imageView: () => 'look' };
      const request = async j => {
        const p = j.params || {}, reply = result => t.send({ id: j.id, result }), c = new AbortController(); waits.set(j.id, c);
        const put = async (info, yes, no) => { const a = await h.onAsk({ sort: info.tool, ...info }, c.signal); waits.delete(j.id); if (c.signal.aborted) return; reply(a === 'no' ? no : yes); };
        if (j.method === 'item/commandExecution/requestApproval') return put({ tool: 'run', why: p.reason || '', ...whole([p.command, p.networkApprovalContext && `${p.networkApprovalContext.protocol}://${p.networkApprovalContext.host}`].filter(Boolean).join('\n\n') || JSON.stringify(p, null, 1)), always: true }, { decision: 'accept' }, { decision: 'decline' });
        if (j.method === 'item/fileChange/requestApproval') return put({ tool: 'edit', why: p.reason || '', ...whole([...(files.get(p.itemId) || []).map(x => `${x.path}\n${x.diff || ''}`), p.grantRoot && `grantRoot: ${p.grantRoot}`].filter(Boolean).join('\n\n') || JSON.stringify(p, null, 1)), always: true }, { decision: 'accept' }, { decision: 'decline' });
        if (j.method === 'item/permissions/requestApproval') return put({ tool: 'more', why: p.reason || '', ...whole(JSON.stringify(p.permissions, null, 1)), always: false }, { permissions: p.permissions, scope: 'turn' }, { permissions: {}, scope: 'turn' });
        if (j.method === 'mcpServer/elicitation/request' && !Object.keys(p.requestedSchema?.properties || {}).length && p.mode !== 'url') return put({ tool: `${p.serverName}`, why: p.message || '', ...whole(JSON.stringify(p._meta?.tool_params ?? {}, null, 1)), own: !p._meta?.tool_params, always: !!p._meta?.tool_params }, { action: 'accept', content: {} }, { action: 'decline', content: null });
        if (j.method === 'mcpServer/elicitation/request') return reply({ action: 'decline', content: null });
        if (j.method === 'item/tool/requestUserInput') return reply({ answers: {} });
        t.send({ id: j.id, error: { code: -32601, message: 'not supported by this host' } });
      };
      t.onLine = j => {
        if (j.id !== undefined && !j.method) { const c = this.calls.get(j.id); this.calls.delete(j.id); if (c) j.error ? c[1](t.fail(j.error.message || 'error')) : c[0](j.result); return; }
        if (j.id !== undefined) return request(j);
        const p = j.params || {}, i = p.item || {}; if (this.id && p.threadId && p.threadId !== this.id) return; // a sub-agent's thread
        if (j.method === 'serverRequest/resolved') return waits.get(p.requestId)?.abort();
        if (j.method === 'item/started') { if (i.type === 'agentMessage') turn.remark(); else if (step[i.type]) { if (i.changes) files.set(i.id, i.changes); turn.tool(i.id, step[i.type](i), what(i)); } }
        if (j.method === 'item/agentMessage/delta') turn.delta(p.delta);
        if (j.method === 'item/completed') { if (i.type === 'agentMessage') last = i.text || last; else turn.done(i.id, !/failed|declined/.test(i.status || '')); }
        if (j.method === 'thread/tokenUsage/updated') usage = p.tokenUsage?.last;
        if (j.method === 'error' && !p.willRetry) failure = p.error?.message || '';
        if (j.method === 'turn/completed') {
          if (p.turn?.status !== 'completed') return reject(t.fail(p.turn?.error?.message || failure || p.turn?.status || 'failed'));
          resolve({ raw: last || turn.text, json: parseJson(last), model: this.o.model, usage: usage && { input_tokens: usage.inputTokens, cached_input_tokens: usage.cachedInputTokens, output_tokens: usage.outputTokens } });
        }
      };
      const input = content.map(c => (c.type === 'text' ? { type: 'text', text: c.text, text_elements: [] } : { type: 'image', url: `data:${c.source.media_type};base64,${c.source.data}` }));
      (this.id ? Promise.resolve() : this.begin()).then(() => this.call('turn/start', { threadId: this.id, input, model: this.o.model, ...(this.o.effort ? { effort: this.o.effort } : {}), ...(this.o.schema ? { outputSchema: strict(this.o.schema) } : {}) })).catch(reject);
    });
  }
}

/** Antigravity's tools by its own names, and those it may get later by their kind. */
const AGY = { read_file: 'read', view_file: 'read', read_resource: 'read', write_file: 'write', write_to_file: 'write', edit_file: 'edit', run_command: 'run', manage_task: 'run', search_web: 'web', read_url_content: 'page', invoke_subagent: 'agent', define_subagent: 'agent', manage_subagents: 'agent', send_message: 'agent' };
const KINDS = { read: 'read', edit: 'edit', delete: 'edit', move: 'edit', execute: 'run', search: 'grep', fetch: 'page' };
class GeminiLive {
  who = 'Gemini';
  constructor(o) {
    this.o = o; this.acp = new Acp([], o.cwd); this.talk = this.acp.talk;
    if (!o.keep) this.talk.p.on('close', () => { if (this.acp.id) erase(this.acp.id); }); // it keeps every conversation by itself, also one that was stopped before the first word
  }
  /** Handshake once, then the conversation: a new one, or the earlier one again. */
  async begin() {
    const { o, acp } = this, s = await acp.open({ cwd: o.cwd, resume: o.resume, rules: o.system + (o.schema ? tell().json(o.schema) : '') }).catch(e => { throw o.resume && e.code === 'failed' ? new AgentError('resume', GEMINI.failed, e.detail) : e; });
    this.modes = (s.modes?.availableModes || []).map(m => m.id); if (o.model) await acp.set('model', o.model); if (o.effort) await acp.set('thought_level', o.effort);
    await this.toLevel(); this.id = acp.id;
  }
  /** 全部允許 lets it change files by itself and is asked about the rest, with the reason: then the user's own rules can be told from an ordinary question. */
  async toLevel() { const m = { ask: 'default', auto: 'auto', all: 'accept-edits' }[level('gemini')], to = this.modes.includes(m) ? m : 'default'; if (to !== this.mode) { await this.acp.set('mode', to); this.mode = to; } }
  /** Follows the menu while the process runs; the next question tries again if this fails. */
  relevel() { if (this.id) this.toLevel().catch(() => { }); }
  async ask(content, h, turn) {
    const { acp, o } = this, given = c => c.rawInput || c.args || {}, quiet = new AbortController().signal; let part, refused = false, last;
    const name = c => (c.name === 'call_mcp_tool' ? `${given(c).ServerName}: ${given(c).ToolName}` : AGY[c.name] || KINDS[c.kind] || String(c.name || c.title || ''));
    const what = (c, i = given(c)) => about({ description: i.toolSummary, path: i.Path, command: i.CommandLine, query: i.query, url: i.Url || i.url, prompt: i.Arguments ? JSON.stringify(i.Arguments) : c.title });
    const all = (c, i = given(c)) => (i.CommandLine ? i.CommandLine + (i.BypassSandbox ? '\n\nBypassSandbox' : '') : (c.content || []).filter(x => x.type === 'diff').map(x => `${x.path}\n\n${x.oldText ? `− ${x.oldText}\n+ ` : ''}${x.newText}`).join('\n\n') || i.Url || i.url || i.Path || JSON.stringify(i, null, 1));
    acp.onAsk = async p => {
      const c = p.toolCall || {}, t = name(c), own = this.mode === 'auto' || (this.mode === 'accept-edits' && p._meta?.antigravity?.autoReview?.trigger?.type !== 'default_fallback');
      const a = await h.onAsk({ tool: t, sort: t, own, why: clip(given(c).toolSummary, 300), ...whole(all(c)), always: !own }, quiet); if (a === 'no') refused = true; return a !== 'no';
    };
    const say = blocks => new Promise((ok, no) => {
      acp.onNews = u => {
        if (u.sessionUpdate === 'agent_message_chunk' && u.content?.text) { if (turn.text && u.messageId !== part) turn.remark(); part = u.messageId; turn.delta(u.content.text); if (o.schema && complete(turn.text, o.schema)) setTimeout(ok, GRACE); }
        else if (u.sessionUpdate === 'tool_call') turn.tool(u.toolCallId, name(u), what(u));
        else if (u.sessionUpdate === 'tool_call_update' && /^(completed|failed)$/.test(u.status)) turn.done(u.toolCallId, u.status === 'completed');
      };
      acp.prompt(blocks).then(ok, no);
    });
    if (this.id) await this.toLevel(); else await this.begin();
    last = await say(content);
    for (let n = 0; n < 3 && refused && !turn.text.trim(); n++) { refused = false; last = await say([{ type: 'text', text: tell().no }]); } // after a no it stops without a word: let it say what was not done
    const wrong = o.schema && flaw(turn.text, o.schema); if (wrong) { turn.text = ''; last = await say([{ type: 'text', text: tell().again(wrong) }]); }
    return { raw: turn.text, json: o.schema ? looseJson(turn.text) : undefined, model: o.model, usage: used(last?.usage) };
  }
}

const KIND = { claude: ClaudeLive, codex: CodexLive, gemini: GeminiLive }, lives = new Map(); // conversation → its open process
const drop = key => { const l = lives.get(key); if (l) { clearTimeout(l.idle); lives.delete(key); l.agent.talk.kill(); } };
/** Ends the open process of a conversation; what the user allowed in it stays allowed. */
export const restart = prefix => { for (const k of [...lives.keys()]) if (k.startsWith(prefix)) drop(k); };
/** The conversation is gone, and with it what was allowed for it. */
export const forget = prefix => { restart(prefix); for (const k of [...granted.keys()]) if (k.startsWith(prefix)) granted.delete(k); };
const granted = new Map();  // conversation → the sorts of tools the user allowed for all of it, also when its process has ended meanwhile
const waiting = new Set();  // questions on screen: {vendor, info, yes}
const free = (vendor, info) => !info.own && level(vendor) === 'all';
/** The menu for permissions was changed: the open processes follow, and what waits on screen is answered if nothing needs to be asked any more. */
export function relevel() { for (const { agent } of lives.values()) agent.relevel?.(); for (const w of [...waiting]) if (free(w.vendor, w.info)) w.yes(); }
process.on('exit', () => { for (const { agent } of lives.values()) agent.talk.p.kill(); });

/**
 * @param {object} o
 * @param {string} [o.key]      conversation; without it the process ends after this answer and nothing is kept
 * @param {string} [o.resume]   the agent's own session id from an earlier question
 * @param {(known:boolean)=>object[]} o.content  what to send; `known` is true when the agent still has the earlier part of the conversation
 * @param {(info:{tool:string,why:string,detail:string,own:boolean,always:boolean}, cancelled:AbortSignal)=>Promise<'yes'|'no'|'always'>} o.onAsk
 */
export async function runOpen(o) {
  const t0 = Date.now(), cwd = workdir(), same = JSON.stringify([o.vendor, o.model, o.effort, cwd, o.vendor === 'codex' && settings().codexAsk === 'ask']);
  if (o.signal?.aborted) throw new AgentError('cancelled', '已停止。');
  let l = o.key && lives.get(o.key); if (l && (l.same !== same || !l.agent.talk.alive || l.agent.id !== o.resume)) { drop(o.key); l = null; }
  const warm = !!l, turn = new Turn(o), agent = l?.agent || new KIND[o.vendor]({ ...o, cwd, keep: !!o.key && config.keepSessions });
  clearTimeout(l?.idle); if (o.key) lives.set(o.key, l = { agent, same });
  let paused = 0, since = 0, open = 0, stop; const h = { onAsk: async (info, c) => {
    const had = o.key && granted.get(o.key), about = `${o.vendor} ${info.sort}`; if (free(o.vendor, info) || (info.always && had?.has(about))) return 'yes';
    const off = new AbortController(), stop = () => off.abort(), w = { vendor: o.vendor, info }, freed = new Promise(ok => { w.yes = () => ok('yes'); }); c.addEventListener('abort', stop); waiting.add(w); if (!open++) since = Date.now();
    try { const { sort, own, ...shown } = info, a = await Promise.race([freed, o.onAsk({ ...shown, own }, off.signal)]); if (a === 'always' && o.key) granted.set(o.key, (granted.get(o.key) || new Set()).add(about)); return a; }
    finally { waiting.delete(w); c.removeEventListener('abort', stop); stop(); if (!--open) paused += Date.now() - since; }
  } };
  const end = () => (o.key ? drop(o.key) : agent.talk.kill());
  try {
    const halted = new Promise((_, no) => { stop = no; }), onAbort = () => stop(new AgentError('cancelled', '已停止。')); halted.catch(() => { });
    o.signal?.addEventListener('abort', onAbort);
    const clock = setInterval(() => { if ((open ? since : Date.now()) - t0 - paused > o.timeoutMs) stop(new AgentError('timeout', `${agent.who} 做了 ${Math.round(o.timeoutMs / 60000)} 分鐘還沒做完，已停止。`)); }, 1000);
    let r; try { r = await Promise.race([agent.ask(o.content(warm || !!o.resume), h, turn), halted]); } finally { clearInterval(clock); o.signal?.removeEventListener('abort', onAbort); }
    if (o.key) l.idle = setTimeout(() => drop(o.key), config.openIdleMs).unref(); else end();
    return { ...r, steps: turn.record(), session: agent.id, ms: Date.now() - t0 };
  } catch (e) {
    end();
    // the agent no longer has that session: start over with everything
    if (o.resume && !warm && (e.code === 'resume' || /no conversation found|session.{0,40}not found|no rollout found/i.test(e.detail || ''))) return runOpen({ ...o, resume: undefined });
    throw e;
  }
}
