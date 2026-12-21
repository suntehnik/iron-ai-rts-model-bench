const paths = {
  brand:
    '<path d="M12 2 22 7.7v8.6L12 22 2 16.3V7.7Z"/><path d="m6 15 2-6 4 3 4-3 2 6M12 12v5"/>',
  metal:
    '<path d="m12 2 9 5v10l-9 5-9-5V7Z"/><path d="m3 7 9 5 9-5m-9 5v10m-5-7 2 1"/>',
  gear: '<circle cx="12" cy="12" r="3.1"/><path d="m9 3-.8 2.4L6 6.7l-2.5-.3-1.6 2.9L3.5 11v2l-1.6 1.7 1.6 2.9 2.5-.3 2.2 1.3L9 21h6l.8-2.4 2.2-1.3 2.5.3 1.6-2.9-1.6-1.7v-2l1.6-1.7-1.6-2.9-2.5.3-2.2-1.3L15 3Z"/>',
  bolt: '<path fill="currentColor" d="m14 2-9 12h6l-1 8 9-12h-6Z"/>',
  crystal: '<path d="m12 2 6 6v8l-6 6-6-6V8Zm0 0v20M6 8l6 3 6-3"/>',
  units:
    '<path d="M8 3h8v9H8zm-1 11h10l3 7H4Zm-5-3v5m20-5v5M10 7h.01M14 7h.01"/>',
  pause: '<path d="M9 5v14m6-14v14" stroke-width="2.7"/>',
  play: '<path fill="currentColor" d="m8 5 11 7-11 7Z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  target:
    '<circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="1"/>',
  sensor:
    '<path d="M4 5a12 12 0 0 1 16 0M7 8a7 7 0 0 1 10 0m-8 3a4 4 0 0 1 6 0"/><circle cx="12" cy="14" r="1.5"/><path d="M12 16v5m-4 0h8"/>',
  radar:
    '<path d="M20 6a9 9 0 1 1-13-2m4 0v8l7-6M5 10a6 6 0 0 0 6 8"/><circle cx="11" cy="12" r="1.5"/>',
  focus:
    '<path d="M9 4H4v5m11-5h5v5m0 6v5h-5m-6 0H4v-5"/><path d="M12 9v6m-3-3h6"/>',
  terminal:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 8 4 4-4 4m7 0h3"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M6 10v2a6 6 0 0 0 12 0v-2m-6 8v3m-3 0h6"/>',
  send: '<path d="m3 11 17-7-6 16-3-7Zm8 2 9-9"/>',
  factory: '<path d="M3 21V10l5 3V9l6 4V3h4l2 18ZM7 17h1m3 0h1m3 0h1"/>',
  armor: '<path d="M12 2 4 6v6c0 5 4 8 8 10 4-2 8-5 8-10V6Zm0 5v10m-4-6h8"/>',
  weapon: '<path d="m3 16 4 4 5-5-4-4Zm6-4 8-8 3 3-8 8m5-11 2-2 3 3-2 2"/>',
  chassis:
    '<rect x="2" y="9" width="20" height="10" rx="5"/><path d="M7 9V5h10v4m-9 5h.01M12 14h.01M16 14h.01"/>',
  drive:
    '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="m12 10 4-5m-6 7-6-1m9 3 2 6"/>',
  close: '<path d="m5 5 14 14m0-14L5 19"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
};

export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? ''}</svg>`;
}

export function paintIcons(root = document) {
  for (const element of root.querySelectorAll('[data-icon]'))
    element.innerHTML = icon(element.dataset.icon);
}
