// The reader's preferences. One small file next to the question records, so they survive another port, another browser and cleared site data.
import fs from 'fs';
import path from 'path';
import { config } from './config.mjs';
import { language, say, LANGUAGES } from './locale.mjs';
import { PARTS } from '../web/lesson-core.js';

const DEFAULTS = {
  ui: 'auto',                             // language of the interface: 'auto' is the one of the system, see locale.mjs
  // models
  model: '',                              // the one last picked in the menu
  defaultModel: '',                       // used when the reader opens; '' = the last one
  translateModel: '',                     // for 翻譯 on selected text; '' = the one in the menu
  shown: {},                              // model id → true or false, only where it differs from the normal list
  effort: { claude: '', codex: 'medium', gemini: '' }, // '' = whatever the CLI does by itself
  // 一般: the user's own agent with tools and memory. 匿名 (private): no tools, reads only `reader` below
  // when it asks before doing something: 'ask' every time, 'auto' as the program itself judges, 'same' as the user's Codex is set up, 'all' never
  mode: 'normal', workdir: '', claudeAsk: 'ask', codexAsk: 'ask', geminiAsk: 'ask', keepPrivate: false,
  // answers. language: '' is the one of the interface; reader: what a private question may know about the user
  length: 'normal', language: '', reader: '',
  ask: {
    paper: ['這篇的重點是什麼？', '方法怎麼運作？一步一步講', '把主要結果和數字整理成表', '有哪些限制和沒回答的問題？', '解釋這一頁'],
    box: ['解釋這個', '符號各是什麼', '為什麼這樣設計'],
    quote: ['解釋這段', '翻譯成中文，術語保留英文', '這段在整篇裡的作用是什麼？'],
  },
  notes: '',                              // folder of the user's own notes, see notes.mjs; '' = the one in config.mjs, or none
  pagePicture: true, kg: true, kgPaper: true, enter: 'send',
  // reading
  // selTool: the little toolbar after selecting text comes up every time (true) or only with S held or pressed (false)
  // spread: one page or two side by side; cover: the first page then stands alone; flow: the pages follow each other downwards or sideways
  spread: 'one', cover: false, flow: 'down',
  openTab: 'auto', nightPage: 'dim', askMarks: true, pen: 'yellow', selTool: false, askSave: true, resume: true, peek: true,
  lessonOff: [],                          // kinds of content the reader does not want in lessons, see PARTS
  // looks
  theme: 'auto', size: 'normal', font: 'sans', panel: 'right',
};
/** The preferences of somebody who changed nothing. The questions on offer are in the language of the interface. */
export const defaults = () => ({ ...structuredClone(DEFAULTS), ask: Object.fromEntries(Object.entries(DEFAULTS.ask).map(([k, l]) => [k, l.map(q => say(q))])) });
/** Languages an answer can be written in, by their own names. */
export const ANSWERS = { zh: '繁體中文', 'zh-CN': '简体中文', en: 'English', ja: '日本語', ko: '한국어', de: 'Deutsch', fr: 'Français', es: 'Español', it: 'Italiano', pt: 'Português', vi: 'Tiếng Việt', id: 'Bahasa Indonesia' };
/** The one answers are written in now. */
export const answersIn = (p = settings()) => p.language || language();
/** Highlighter colours: the five of the Pentel Handy-line, and its violet. */
export const PENS = { yellow: '黃', pink: '粉紅', orange: '橘', green: '淺綠', blue: '天藍', violet: '紫' };
const ONE_OF = {
  ui: ['auto', ...Object.keys(LANGUAGES)],
  mode: ['normal', 'private'], claudeAsk: ['ask', 'auto', 'all'], codexAsk: ['ask', 'same', 'all'], geminiAsk: ['ask', 'auto', 'all'],
  length: ['short', 'normal', 'long'], language: ['', ...Object.keys(ANSWERS)], enter: ['send', 'newline'],
  openTab: ['auto', 'paper', 'ask', 'log', 'closed'], pen: Object.keys(PENS), nightPage: ['keep', 'dim', 'invert'], spread: ['one', 'two'], flow: ['down', 'across'],
  theme: ['auto', 'white', 'sepia', 'night'], size: ['small', 'normal', 'large', 'xlarge'], font: ['sans', 'serif'], panel: ['right', 'left'],
};
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MODEL = /^(claude|codex|gemini):[\w.-]{1,60}$/, obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** Known keys with allowed values only; anything else falls back to `base`. */
export function clean(input, base = defaults()) {
  const x = obj(input), out = structuredClone(base);
  for (const [k, list] of Object.entries(ONE_OF)) if (list.includes(x[k])) out[k] = x[k];
  for (const k of ['pagePicture', 'kg', 'kgPaper', 'keepPrivate', 'selTool', 'askSave', 'resume', 'peek', 'cover', 'askMarks']) if (typeof x[k] === 'boolean') out[k] = x[k];
  for (const k of ['model', 'defaultModel', 'translateModel']) if (x[k] === '' || MODEL.test(x[k])) out[k] = x[k];
  if (typeof x.reader === 'string') out.reader = x.reader.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);
  for (const k of ['workdir', 'notes']) if (typeof x[k] === 'string') out[k] = x[k].replace(/[\r\n"]/g, '').trim().slice(0, 260);
  if (Array.isArray(x.lessonOff)) out.lessonOff = Object.keys(PARTS).filter(k => x.lessonOff.includes(k));
  if (x.shown) out.shown = Object.fromEntries(Object.entries(obj(x.shown)).filter(([k, v]) => MODEL.test(k) && typeof v === 'boolean').slice(0, 200));
  for (const v of ['claude', 'codex', 'gemini']) { const e = obj(x.effort)[v]; if (e === '' || EFFORTS.includes(e)) out.effort[v] = e; }
  for (const k of ['paper', 'box', 'quote']) { const l = obj(x.ask)[k]; if (Array.isArray(l)) out.ask[k] = l.map(s => String(s).replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, 8); }
  return out;
}

const file = () => path.join(config.dataDir, 'settings.json');
let now = null, lang = '';
/** The current preferences. A damaged file counts as "no preferences yet"; it is kept under another name when the next change is saved. */
export function settings() {
  if (now && lang === language()) return now;
  let raw = {}; try { raw = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { }
  lang = language(); return (now = clean(raw));
}
/** Save the given keys; `reset: true` starts from the defaults. Only what differs from them is written, so the rest follows the language. */
export function change(patch) {
  const plain = defaults(), next = clean(patch, patch?.reset === true ? { ...plain, ui: settings().ui } : settings()), f = file(), tmp = `${f}.${process.pid}.tmp`;
  const own = (a, b) => Object.fromEntries(Object.entries(a).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(b[k])).map(([k, v]) => [k, k === 'ask' ? own(v, b[k]) : v]));
  fs.mkdirSync(config.dataDir, { recursive: true });
  try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') try { fs.renameSync(f, f.replace('.json', '.damaged.json')); } catch { } }
  fs.writeFileSync(tmp, JSON.stringify(own(next, plain), null, 1)); fs.renameSync(tmp, f);
  lang = language(); return (now = next);
}
