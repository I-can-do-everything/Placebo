/* Sets the colour theme before first paint (loaded synchronously in <head>).
   Preference lives in localStorage under "placebo-theme": "light", "dark" or "system". */
(function () {
  var pref = 'system';
  try {
    pref = localStorage.getItem('placebo-theme') || 'system';
  } catch (e) {}
  var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();
