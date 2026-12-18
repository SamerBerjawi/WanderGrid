(function () {
  try {
    var pref = localStorage.getItem('wandergrid_theme_preference');
    var isDark =
      pref === 'dark'
        ? true
        : pref === 'light'
          ? false
          : typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.classList.toggle('dark', isDark);
    var color = isDark ? '#111412' : '#EBE8E1';
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) {
      metas[i].setAttribute('content', color);
    }
  } catch (e) {}
})();
