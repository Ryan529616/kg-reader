// Markdown subset for whole-paper answers: headings, lists, bold, italic, code, tables, quotes, LaTeX and [[page|quote]] citations.
// Text is escaped first; no HTML, link or image from the model ever becomes markup.
import { esc, math } from './render.js';

const CITE = /\[\[\s*(?:p\.?\s*|第\s*)?(\d{1,4})\s*頁?(?:\s*[|｜]\s*((?:[^\]]|\](?!\]))*))?\]\]/g;
const OPEN = '\uE000', END = '\uE001', HOLD = new RegExp(OPEN + '(\\d+)' + END, 'g');

const FILE = /(?<!!)\[([^\]\n]{1,300})\]\(file:\/\/\/([^\s()<>"]{1,1000})\)/g; // a file on this computer: its name, with the place as a tooltip
const LINK = /(?<!!)\[([^\]\n]{1,300})\]\((https?:\/\/[^\s()<>"]{1,1500}(?:\([^\s()<>"]{0,200}\)[^\s()<>"]{0,300})?)\)|(?<![\w/(\["])(https?:\/\/[^\s<>"'`|、。，；）」\]]{3,1500})/g;
/** A web address as a link that always shows which site it leads to. */
function link(all, text, a, b) {
  let u, tail = ''; const raw = (a || b).replace(/[.,;:!?)]+$/, x => { if (b) tail = x; return b ? '' : x; }); try { u = new URL(raw); } catch { return null; }
  return `<a class="web" href="${esc(u.href)}" target="_blank" rel="noopener noreferrer" title="${esc(u.href)}">${esc(text || (u.host + u.pathname).slice(0, 80))}${text ? `<small>${esc(u.host)}</small>` : ''}</a>${esc(tail)}`;
}
/**
 * @param {(page:number, quote:string)=>string} cite HTML for one citation
 * @param {boolean} [web] make http(s) addresses clickable (only answers that could look at the web need it)
 */
export function md(src, cite, web = false) {
  const kept = [], keep = html => OPEN + (kept.push(html) - 1) + END;
  let s = String(src ?? '').replace(/[\uE000\uE001]/g, '').replace(/\r/g, '');
  s = s.replace(/^[ \t]*```[^\n]*\n([\s\S]*?)(?:^[ \t]*```[ \t]*$|$(?![\s\S]))/gm, (_, c) => `\n${keep(`<pre><code>${esc(c.replace(/\n$/, ''))}</code></pre>`)}\n`);
  s = s.replace(/`([^`\n]+)`/g, (_, c) => keep(`<code>${esc(c)}</code>`));
  s = s.replace(CITE, (_, n, q) => keep(cite(+n, (q || '').trim()))).replace(/\[\[[^\]\n]*$/, ''); // the last one may still be arriving
  s = s.replace(FILE, (_, t, f) => { try { f = decodeURIComponent(f); } catch { } return keep(`<span title="${esc(f)}">${esc(t)}</span>`); });
  if (web) s = s.replace(LINK, (all, ...m) => { const h = link(all, ...m); return h ? keep(h) : all; });
  s = s.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g, (_, a, b) => `\n${keep(`<div class="tex">${math((a ?? b).trim(), true)}</div>`)}\n`);
  s = s.replace(/\\\((.+?)\\\)|\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_, a, b) => keep(math(a ?? b)));
  const inline = t => esc(t).replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![*\w])/g, '$1<i>$2</i>');

  const lines = s.split('\n'), out = []; let i = 0;
  const ITEM = /^(\s*)([-*+•]|\d{1,3}[.)、])\s+(.*)$/, cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
  const list = indent => {
    const mark = lines[i].match(ITEM)[2], ordered = /\d/.test(mark), start = parseInt(mark, 10), items = [];
    while (i < lines.length) {
      const m = lines[i].match(ITEM);
      if (m && m[1].length >= indent + 2 && items.length) items[items.length - 1] += list(m[1].length);
      else if (m && m[1].length >= indent - 1 && /\d/.test(m[2]) === ordered) { items.push(inline(m[3])); i++; }
      else if (!m && lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) { items[items.length - 1] += ' ' + inline(lines[i].trim()); i++; }
      else if (!lines[i].trim() && lines[i + 1]?.match(ITEM)) i++;
      else break;
    }
    return `<${ordered ? `ol${start > 1 ? ` start="${start}"` : ''}` : 'ul'}>${items.map(x => `<li>${x}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`;
  };
  while (i < lines.length) {
    const l = lines[i], h = l.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/);
    if (!l.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) i++;
    else if (h) { const n = h[1].length < 3 ? 4 : 5; out.push(`<h${n}>${inline(h[2])}</h${n}>`); i++; }
    else if (new RegExp(`^${OPEN}\\d+${END}$`).test(l.trim()) && /^<(pre|div)/.test(kept[l.trim().slice(1, -1)])) { out.push(l.trim()); i++; }
    else if (ITEM.test(l)) out.push(list(l.match(ITEM)[1].length));
    else if (l.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] || '')) {
      const head = cells(l), rows = []; i += 2;
      while (i < lines.length && lines[i].includes('|')) rows.push(cells(lines[i++]));
      out.push(`<div class="tw"><table><tr>${head.map(c => `<th>${c}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>`);
    } else if (/^\s*>/.test(l)) { const q = []; while (/^\s*>/.test(lines[i] || '')) q.push(inline(lines[i++].replace(/^\s*>\s?/, ''))); out.push(`<blockquote>${q.join('<br>')}</blockquote>`); }
    else { const p = []; while (i < lines.length && lines[i].trim() && !ITEM.test(lines[i]) && !/^\s{0,3}#{1,6}\s/.test(lines[i]) && !/^\s*>/.test(lines[i])) p.push(inline(lines[i++].trim())); out.push(`<p>${p.join('<br>')}</p>`); }
  }
  let html = out.join(''); for (let n = 0; n < 3 && html.includes(OPEN); n++) html = html.replace(HOLD, (_, k) => kept[k] ?? '');
  return html;
}

/** Same answer as plain Markdown for the clipboard: citations become (p. 3). */
export const plain = s => String(s).replace(CITE, (_, n) => `(p. ${n})`);
