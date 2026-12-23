// What the languages of the interface do differently, apart from the words: those are swapped by the server, see server/locale.mjs.
import { prefs, has } from './prefs.js';
const ZH = document.documentElement.lang.startsWith('zh');
/** For dates and sorting: the region of the browser when it speaks the language of the page. */
export const TAG = ZH ? 'zh-TW' : /^en\b/.test(navigator.language) ? navigator.language : 'en';
/** 12/3 or 3 Dec, with the year when `year` is set. */
export const dayOf = (d, year) => d.toLocaleDateString(TAG, { ...(year && { year: 'numeric' }), month: ZH ? 'numeric' : 'short', day: 'numeric' });
/** The language answers are written in. */
export const answers = () => (!prefs.language || prefs.language === 'zh' ? '中文' : has.answers?.[prefs.language] || prefs.language);
export const timeOf = d => d.toLocaleTimeString(TAG, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** How much text: 1.2 萬 or 12K. */
export const amount = n => { const s = new Intl.NumberFormat(TAG, { notation: 'compact', maximumFractionDigits: 1 }).format(n); return ZH ? s.replace(/(\d)([^\d.,]|$)/, '$1 $2') : s; };
