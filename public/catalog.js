for (const row of document.querySelectorAll('tr[data-game], tr[data-details]')) {
  row.addEventListener('click', (event) => {
    if (event.target.closest('a, button') || window.getSelection()?.toString()) return;
    const url = row.dataset.game || row.dataset.details;
    if (event.ctrlKey || event.metaKey) {
      window.open(url, '_blank', 'noopener');
    } else {
      window.location.assign(url);
    }
  });
}

function openLinkedDetails() {
  const section = document.getElementById(location.hash.slice(1));
  if (section instanceof HTMLDetailsElement) section.open = true;
}

openLinkedDetails();
window.addEventListener('hashchange', openLinkedDetails);
