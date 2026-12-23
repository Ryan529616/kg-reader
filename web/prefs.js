// The preferences the server put into the page, and saving them. They live on the server side (data/settings.json), not in the browser.
import { api } from './api.js';
const first = JSON.parse(document.querySelector('meta[name=kgr-settings]').content);
export const prefs = first.settings, defaults = first.defaults;
/** What this copy of the reader has: {version, notes, lessons, answers, languages}, the last two as code → name. */
export const has = first.has || {};
const heard = [];
/** `fn(keys)` runs after every change with the names of the changed settings. */
export const onPrefs = fn => { heard.push(fn); };
let queue = Promise.resolve();
/** Takes effect at once; the returned promise fails when it could not be saved. */
export function setPrefs(patch) {
  Object.assign(prefs, structuredClone(patch)); window.kgrLook(prefs);
  for (const fn of heard) fn(Object.keys(patch));
  const save = queue.then(() => api('settings', patch)); queue = save.catch(() => { }); // one at a time, in the order they were made
  return save;
}
export async function resetPrefs() {
  const { settings } = await api('settings', { reset: true, model: prefs.model });
  Object.assign(prefs, settings); window.kgrLook(prefs); for (const fn of heard) fn(Object.keys(settings));
}
