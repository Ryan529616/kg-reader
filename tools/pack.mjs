// Makes the download for Windows: one folder that needs no Node.js and no .NET on the computer it is opened on, and the zip of it.
//   node tools/pack.mjs [folder for the result] [--offline]     default: tmp/pack
// The Node.js that runs this script is the one that goes into the folder. --offline: only .NET packages that are already on this computer.
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2), offline = args.includes('--offline'), out = path.resolve(args.find(a => !a.startsWith('--')) || path.join(ROOT, 'tmp/pack'));
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')), NAME = 'KG Reader', dir = path.join(out, NAME), zip = path.join(out, `KG-Reader-${version}-windows-x64.zip`), sums = path.join(out, 'SHA256SUMS.txt');
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('This has to run on 64-bit Windows, with a 64-bit Node.js.');
const run = (cmd, a, opt) => { const r = spawnSync(cmd, a, { stdio: 'inherit', windowsHide: true, ...opt }); if (r.status !== 0) throw new Error(`${path.basename(cmd)} ended with ${r.status ?? r.error?.message}`); };
const copy = (from, to, skip) => fs.cpSync(from, path.join(dir, to), { recursive: true, filter: f => !skip?.test(path.basename(f)) });

/* ---------- the program ---------- */
for (const f of [dir, zip, sums]) fs.rmSync(f, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'app/build.ps1'), '-Alone', '-Destination', dir, ...(offline ? ['-Offline'] : [])]);
fs.mkdirSync(path.join(dir, 'runtime')); fs.copyFileSync(process.execPath, path.join(dir, 'runtime/node.exe'));
for (const d of ['server', 'web']) copy(path.join(ROOT, d), d); for (const f of ['package.json', 'LICENSE']) copy(path.join(ROOT, f), f);

/* ---------- of the libraries, what the reader loads ---------- */
const PARTS = { 'pdfjs-dist': ['package.json', 'LICENSE', 'legacy/build/pdf.min.mjs', 'legacy/build/pdf.worker.min.mjs', 'cmaps', 'standard_fonts', 'wasm', 'iccs'], katex: ['package.json', 'LICENSE', 'dist/katex.mjs', 'dist/katex.min.css', 'dist/fonts'], acorn: ['package.json', 'LICENSE', 'dist/acorn.mjs'] };
const SKIP = /^LiberationSans|^LICENSE_LIBERATION$|quickjs|\.(ttf|woff)$/i; // pdf.js takes these letters from Windows and runs no scripts here; browsers take the woff2 of a font
for (const [m, l] of Object.entries(PARTS)) for (const f of l) copy(path.join(ROOT, 'node_modules', m, f), `node_modules/${m}/${f}`, SKIP);

/* ---------- licences: those of pdf.js, KaTeX and acorn stand next to them ---------- */
copy(path.join(ROOT, 'licenses'), 'licenses'); if (!process.version.startsWith('v24.')) console.warn(`licenses/Node.js.txt is the one of Node.js 24, and this is ${process.version}: take the LICENSE of that version.`);
const nuget = process.env.NUGET_PACKAGES || path.join(os.homedir(), '.nuget/packages'), assets = JSON.parse(fs.readFileSync(path.join(ROOT, 'tmp/app-build-alone/obj/KGReader/project.assets.json'), 'utf8'));
const packs = Object.values(assets.project.frameworks).flatMap(f => f.downloadDependencies || []), of = n => path.join(nuget, n.toLowerCase(), packs.find(p => p.name === n).version.match(/[\d.]+/)[0]);
const web = path.join(nuget, Object.keys(assets.libraries).find(l => l.startsWith('Microsoft.Web.WebView2/')).toLowerCase());
for (const [from, to] of [[path.join(of('Microsoft.NETCore.App.Runtime.win-x64'), 'LICENSE.TXT'), 'dotnet.txt'], [path.join(of('Microsoft.NETCore.App.Runtime.win-x64'), 'THIRD-PARTY-NOTICES.TXT'), 'dotnet-third-party.txt'], [path.join(of('Microsoft.WindowsDesktop.App.Runtime.win-x64'), 'LICENSE'), 'dotnet-windows-desktop.txt'], [path.join(web, 'LICENSE.txt'), 'WebView2.txt'], [path.join(web, 'NOTICE.txt'), 'WebView2-notice.txt']]) copy(from, 'licenses/' + to);

/* ---------- does it start, with nothing but what is in the folder? ---------- */
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'kgr-pack-')), clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(SystemRoot|windir|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA)$/i.test(k)));
const p = spawn(path.join(dir, 'runtime/node.exe'), ['server/server.mjs'], { cwd: dir, windowsHide: true, env: { ...clean, PATH: `${process.env.SystemRoot}\\System32`, KGR_NO_OPEN: '1', KGR_DATA_DIR: data, KGR_PORT: '8990' } });
try {
  const url = await new Promise((ok, no) => { let s = ''; for (const o of [p.stdout, p.stderr]) o.on('data', d => { s += d; const m = s.match(/http:\/\/127\.0\.0\.1:\d+\//); if (m) ok(m[0]); }); p.on('exit', c => no(new Error(`The server ended with ${c}: ${s}`))); });
  const get = u => new Promise((ok, no) => http.get(url + u, r => { let s = ''; r.on('data', d => { s += d; }).on('end', () => (r.statusCode === 200 ? ok(s) : no(new Error(`${r.statusCode} ${u}`)))); }).on('error', no));
  const page = await get(''), next = ['app.js', ...[...page.matchAll(/(?:src|href)="([\w./-]+\.(?:js|css|svg))"/g)].map(m => m[1])], seen = new Set(); // everything the page loads, one import after another
  while (next.length) { const u = next.pop(); if (seen.has(u)) continue; seen.add(u); const s = await get(u); if (u.endsWith('js')) for (const m of s.matchAll(/(?:from|import)\s*\(?\s*['"]((?:\.{1,2}|\/vendor)\/[^'"]+)['"]/g)) next.push(new URL(m[1], url + u).pathname.slice(1)); }
  if (!seen.has('vendor/pdfjs/legacy/build/pdf.min.mjs') || !seen.has('vendor/katex/katex.mjs')) throw new Error('The page did not ask for its libraries: ' + [...seen].join(' ')); console.log(`Started, ${seen.size} files of the page are there.`);
} finally { p.kill(); await new Promise(ok => (p.exitCode === null && p.signalCode === null ? p.on('exit', ok) : ok())); fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }

/* ---------- the zip ---------- */
run(path.join(process.env.SystemRoot, 'System32/tar.exe'), ['-a', '-c', '-f', zip, '-C', out, NAME]);
fs.writeFileSync(sums, `${crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex')}  ${path.basename(zip)}\n`);
const size = f => { const s = fs.statSync(f); return s.isDirectory() ? fs.readdirSync(f).reduce((n, x) => n + size(path.join(f, x)), 0) : s.size; }, mb = n => (n / 1048576).toFixed(1) + ' MB';
console.log(`${zip}\n${mb(size(zip))}, unpacked ${mb(size(dir))}; Node.js ${process.versions.node}, .NET ${packs[0].version.match(/[\d.]+/)[0]}`);
