// Runs before the first paint, so the page never flashes in the wrong colours or type size.
(() => {
  const root = document.documentElement, dark = matchMedia('(prefers-color-scheme:dark)');
  let s = JSON.parse(document.querySelector('meta[name=kgr-settings]').content).settings;
  window.kgrLook = (now = s) => {
    s = now;
    root.dataset.t = s.theme === 'auto' ? (dark.matches ? 'night' : 'white') : s.theme;
    Object.assign(root.dataset, { page: s.nightPage, size: s.size, font: s.font, panel: s.panel });
  };
  window.kgrLook(); dark.addEventListener('change', () => window.kgrLook());
})();
