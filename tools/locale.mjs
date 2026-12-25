// Holds locales/<language>.json against the sources: which texts of the interface have no words in it, which are no longer there, and whether every file still parses with the words in it.
//   node tools/locale.mjs [en] [--all]     --all: also the parts marked as belonging to this computer, which the public copy does not have
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'acorn';
import { inScript, inPage, swap, HAN } from '../server/locale.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let strip = t => t;
/** Not looked through: words for the models have both languages in them, and three files belong to this computer. */
const LEFT = /^(server\/(agent\/words|ris|kg-queue|locale)\.mjs|web\/ris\.js)$/;
const files = [...['web', 'server', 'server/agent'].flatMap(d => (fs.existsSync(path.join(ROOT, d)) ? fs.readdirSync(path.join(ROOT, d)).map(f => `${d}/${f}`) : [])), 'web/index.html'].filter((f, i, l) => /\.(js|mjs|html)$/.test(f) && !LEFT.test(f) && l.indexOf(f) === i);
/** @returns {{missing: {key: string, file: string, slots: string[]}[], unused: string[], wrong: string[]}} */
export function check(lang = 'en', { all = false } = {}) {
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', lang + '.json'), 'utf8')), missing = new Map(), used = new Set(), wrong = [];
  const slots = s => [...new Set([...s.replace(/\{\{|\}\}/g, '').matchAll(/\{(\d+)/g)].map(m => m[1]))].sort().join();
  for (const f of files) {
    const raw = fs.readFileSync(path.join(ROOT, f), 'utf8'), code = all ? raw : strip(raw), list = HAN.test(code) ? (f.endsWith('.html') ? inPage(code) : inScript(code)) : [];
    for (const u of f === 'server/lessons.mjs' ? list.filter(u => u.up?.some(x => x.type === 'NewExpression' && x.callee.name === 'InputError')) : list) { // the rest of that file is for whoever writes a lesson
      const own = `${u.key}@${f}`, k = own in dict ? own : u.key; if (k in dict) used.add(k); else if (!missing.has(u.key)) missing.set(u.key, { key: u.key, file: f, slots: u.args.map(a => code.slice(a.start, a.end).slice(0, 90)) });
    }
    if (f.startsWith('web/') && HAN.test(code)) try { const out = swap(f, code, dict); if (!f.endsWith('.html')) parse(out, { ecmaVersion: 'latest', sourceType: 'module' }); } catch (e) { wrong.push(`${f}: ${e.message}`); }
  }
  for (const [k, v] of Object.entries(dict)) if (typeof v === 'string') { const key = k.replace(/@[\w/-]+\.\w+$/, ''); if (HAN.test(v)) wrong.push(`Chinese is left: ${k}`); if (slots(v).split(',').some(s => s && !slots(key).split(',').includes(s))) wrong.push(`{…} does not fit: ${k}`); }
  return { missing: [...missing.values()], unused: Object.keys(dict).filter(k => !used.has(k)), wrong };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = check(process.argv[2]?.startsWith('--') ? undefined : process.argv[2], { all: process.argv.includes('--all') }); for (const m of r.missing) console.log('missing', m.file, JSON.stringify(m.key), m.slots.length ? m.slots.join(' | ') : ''); for (const k of r.unused) console.log('unused ', JSON.stringify(k)); for (const w of r.wrong) console.log('wrong  ', w);
  console.log(`${r.missing.length} missing, ${r.unused.length} unused, ${r.wrong.length} wrong`); process.exitCode = r.missing.length || r.wrong.length ? 1 : 0;
}
