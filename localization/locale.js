for (const link of document.querySelectorAll('a[data-language-link]')) {
  function syncAnchor() {
    const target = new URL(link.href);
    target.hash = window.location.hash;
    link.href = target.href;
  }
  syncAnchor();
  window.addEventListener('hashchange', syncAnchor);
}
