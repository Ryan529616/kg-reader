// All limits and paths in one place. Environment variables override for tests only.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const num = (v, d) => (v !== undefined && v !== '' && !isNaN(+v) ? +v : d);
/** Questions, highlights and settings are kept in the user's own folder, where an update of the program never touches them, or in `data` next to the program when there is one. app/src/Program.cs has the same rule. */
const beside = path.join(ROOT, 'data'), home = { win32: env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local'), darwin: path.join(os.homedir(), 'Library/Application Support') }[process.platform] || env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');

export const config = {
  version: JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version,
  host: '127.0.0.1',
  port: num(env.KGR_PORT, 8931),       // 8931..8940 are tried in order
  portTries: num(env.KGR_PORT_TRIES, 10),
  app: env.KGR_APP === '1',             // started by app/KGReader.exe, which shows the page in its own window
  openBrowser: env.KGR_NO_OPEN !== '1' && env.KGR_APP !== '1',
  mayOpen: env.KGR_NO_OPEN !== '1',     // tests never open a browser window
  dataDir: env.KGR_DATA_DIR || (fs.existsSync(beside) ? beside : path.join(home, 'KG Reader')),
  codeDir: env.KGR_CODE_DIR || path.join(ROOT, 'server'), // watched for a newer version than the one that is running

  // the user's own notes, a folder of Markdown files that is chosen in the settings; what it is called in the texts; the folders in it that count, or that are left out, or count less
  notes: { folder: env.KGR_NOTES || '', name: '', only: [], skip: [], less: '' },


  // claude CLI
  claudeCmd: env.KGR_CLAUDE_CMD || 'claude',
  claudeArgs: env.KGR_CLAUDE_ARGS ? JSON.parse(env.KGR_CLAUDE_ARGS) : [], // test only: run a stand-in script
  model: env.KGR_MODEL || 'opus',
  language: env.KGR_LANGUAGE || '',     // zh or en, whatever the settings say; the tests are written for zh
  claudeConfigDir: env.KGR_CLAUDE_CONFIG_DIR || '', // test only: an empty folder simulates "not logged in"
  // codex CLI (ChatGPT subscription)
  codexOff: env.KGR_CODEX === 'off',
  codexCmd: env.KGR_CODEX_CMD || 'codex',
  codexArgs: env.KGR_CODEX_ARGS ? JSON.parse(env.KGR_CODEX_ARGS) : [], // test only
  // Antigravity CLI (Gemini with a Google account)
  geminiOff: env.KGR_GEMINI === 'off',
  geminiCmd: env.KGR_GEMINI_CMD || 'agy',
  geminiArgs: env.KGR_GEMINI_ARGS ? JSON.parse(env.KGR_GEMINI_ARGS) : [], // test only

  callTimeoutMs: num(env.KGR_CALL_TIMEOUT_MS, 180000),
  chatTimeoutMs: num(env.KGR_CALL_TIMEOUT_MS, 300000), // a whole paper takes longer
  openTimeoutMs: num(env.KGR_OPEN_TIMEOUT_MS, 1800000), // 一般 mode may work for a while; waiting for the user does not count
  keepSessions: env.KGR_NO_SESSIONS !== '1', // test only: leave no conversations behind in Claude Code and Codex
  openIdleMs: num(env.KGR_OPEN_IDLE_MS, 600000),         // how long an agent stays ready for a follow-up
  maxConcurrentCalls: num(env.KGR_MAX_CALLS, 3),

  // limits
  maxBodyBytes: 20 * 1024 * 1024,   // JSON body (crop as base64)
  maxCropBytes: 5 * 1024 * 1024,    // decoded crop image
  maxPdfBytes: num(env.KGR_MAX_PDF_BYTES, 200 * 1024 * 1024),  // checked in the browser before reading
  maxImageBytes: 30 * 1024 * 1024,
  maxPageTextChars: 6000,
  maxOtherTextChars: 3000,
  maxQuestionChars: 2000,
  maxPaperChars: 900000,            // whole-paper text in one question; the browser picks pages before that
  maxPaperImages: 21,               // page pictures in one question
};
