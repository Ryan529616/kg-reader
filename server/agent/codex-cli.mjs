// Backend: run the logged-in `codex` CLI (ChatGPT subscription) non-interactively, with every tool switched off.
// Checked with 0.177.4: with these switches the model is offered no tools at all. The user's config.toml, plugins, MCP
// servers, hooks and skills are not loaded. ~/.codex/AGENTS.md has no switch and is still sent; the instructions tell the model to ignore it.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { config } from '../config.mjs';
import { answersIn } from '../settings.mjs';
import { words } from './words.mjs';
import { AgentError, runProcess, capture, findExe, classify, messages, parseJson, jsonPart } from './proc.mjs';

export const SAY = messages('ChatGPT', {
  login: '請開一個終端機執行 codex login，用 ChatGPT 帳號登入後再按重試。',
  missing: '找不到 codex 指令。要用 ChatGPT，請先安裝 Codex。',
});
const OFF = `shell_tool unified_exec apps plugins hooks browser_use browser_use_external browser_use_full_cdp_access computer_use in_app_browser
image_generation view_image multi_agent multi_agent_v2 multi_agent_mode memories tool_suggest goals remote_plugin sleep_tool code_mode_host
skill_mcp_dependency_install workspace_dependencies plugin_sharing in_app_local_automation shell_snapshot model_catalog_lookup model_catalog_in_context
send_message_to_user_async send_async_message mentions_v2 incremental_tools incremental_tools_legacy deferred_tool_world_state`.split(/\s+/);
const SET = {
  web_search: '"disabled"', approval_policy: '"never"', 'agents.enabled': 'false', 'tools.experimental_request_user_input.enabled': 'false',
  include_permissions_instructions: 'false', include_environment_context: 'false', include_collaboration_mode_instructions: 'false',
  include_apps_instructions: 'false', 'skills.include_instructions': 'false', project_doc_max_bytes: '0',
};
export function cliEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(OPENAI_|CODEX_(?!HOME$)|ANTHROPIC_|CLAUDE)/i.test(k)) env[k] = v;
  return env;
}
export function codexExe() {
  if (config.codexCmd !== 'codex' || process.platform !== 'win32') return config.codexCmd;
  const own = '@openai/' + (process.arch === 'arm64' ? 'codex-win32-arm64/vendor/aarch64-pc-windows-msvc/bin' : 'codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin');
  return findExe('codex.exe', [path.join(os.homedir(), 'AppData/Local/Programs/OpenAI/Codex/bin')], ['@openai/codex/node_modules/' + own, own]) || config.codexCmd;
}

const ABOUT = [[/most capable/i, '能力最強'], [/visual understanding/i, '省，擅長看圖'], [/^fast, go-to/i, '快，日常首選'], [/fast and affordable/i, '快又省，適合簡單的事'], [/legacy fast/i, '舊款，快'],
  [/^previous.*complex/i, '上一代，適合複雜的工作'], [/^previous/i, '上一代，日常用'], [/^legacy/i, '舊款，日常用']];
/** Login state and the models this account can pick, without spending a model call. */
export async function codexStatus() {
  if (config.codexOff) return { ok: false, code: 'missing', message: SAY.missing, models: [] };
  let login, list;
  try { [login, list] = await Promise.all([capture(codexExe(), [...config.codexArgs, 'login', 'status'], cliEnv()), capture(codexExe(), [...config.codexArgs, 'debug', 'models'], cliEnv())]); }
  catch { return { ok: false, code: 'missing', message: SAY.missing, models: [] }; }
  if (login === null) return { ok: null, models: [] };
  // an API key login would be billed separately; only the ChatGPT subscription is used here
  if (!/logged in using chatgpt/i.test(login)) return { ok: false, code: 'auth', message: SAY.auth, models: [] };
  const all = parseJson(jsonPart(list))?.models || [];
  const models = all.filter(m => m.visibility === 'list' && /^[\w.-]+$/.test(m.slug) && (m.input_modalities || []).includes('image'))
    .map(m => { const d = String(m.description || ''); return { id: m.slug, label: String(m.display_name || m.slug).replace(/-/g, ' '), full: m.slug, about: (ABOUT.find(([re]) => re.test(d)) || [0, d.slice(0, 120)])[1], older: /^(previous|legacy)/i.test(d), efforts: m.supported_reasoning_levels?.map(x => x.effort) ?? null }; });
  return { ok: true, models };
}

/** OpenAI's structured output wants every object closed and every property required. */
export const strict = s => (s.type === 'object' ? { ...s, additionalProperties: false, required: Object.keys(s.properties), properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, strict(v)])) }
  : s.type === 'array' ? { ...s, items: strict(s.items) } : s);

/** Same contract as runClaude. The CLI only reports finished messages, so onDelta is called once at the end. */
export async function runCodex({ model, effort, system, content, schema, onDelta, timeoutMs, signal }) {
  let answer = '', usage, failure = '';
  const r = await runProcess({
    exe: codexExe(), env: cliEnv(), who: 'ChatGPT', say: SAY, signal, timeoutMs,
    args: dir => {
      const put = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, data); return f.replace(/\\/g, '/'); };
      const images = content.filter(c => c.type === 'image').map((c, i) => put(`image-${i + 1}.${c.source.media_type === 'image/png' ? 'png' : 'jpg'}`, Buffer.from(c.source.data, 'base64')));
      const set = { ...SET, model_instructions_file: put('instructions.md', system + words({ language: answersIn() }).bare), ...(effort ? { model_reasoning_effort: `"${effort}"` } : {}) };
      return [...config.codexArgs, 'exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only', '--json',
        ...OFF.flatMap(f => ['--disable', f]), ...Object.entries(set).flatMap(([k, v]) => ['-c', `${k}=${v}`]),
        ...(model ? ['-m', model] : []), ...(schema ? ['--output-schema', put('schema.json', JSON.stringify(strict(schema)))] : []),
        ...images.map(f => `--image=${f}`), '-'];
    },
    stdin: content.filter(c => c.type === 'text').map(c => c.text).join('\n'),
    onLine: (j, stop) => {
      const kind = j.item?.type;
      // no tool is offered; if one ever runs, stop at once
      if (kind && !['agent_message', 'reasoning', 'error'].includes(kind)) return stop(new AgentError('unsafe', SAY.unsafe, kind));
      if (j.type === 'item.completed' && kind === 'agent_message') answer = j.item.text || '';
      if (j.type === 'turn.completed') usage = j.usage;
      if (j.type === 'turn.failed' || j.type === 'error') failure = j.error?.message || j.message || j.type;
    },
  });
  if (failure || r.code !== 0 || !answer) {
    const text = [failure, r.err].join('\n'), kind = classify(text);
    throw new AgentError(kind, SAY[kind], text.slice(0, 1500));
  }
  onDelta?.(answer);
  return { json: schema ? parseJson(answer) : undefined, raw: answer, ms: r.ms, model: model || 'codex', usage };
}
