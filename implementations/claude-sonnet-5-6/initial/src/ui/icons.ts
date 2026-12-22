// Hand-drawn inline SVG icons.
const svg = (body: string, extra = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" ${extra}>${body}</svg>`;
const line = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

export const ICONS = {
  metal: svg('<path d="M3 9l5-4h12l-5 4z" fill="#eef2f7"/><path d="M3 9h12v8H3z" fill="#aeb8c6"/><path d="M15 9l5-4v8l-5 4z" fill="#7d8899"/>'),
  comp: svg('<path fill="#b9c6d8" d="M10.3 2h3.4l.5 2.6 1.9.8 2.2-1.5 2.4 2.4-1.5 2.2.8 1.9 2.6.5v3.4l-2.6.5-.8 1.9 1.5 2.2-2.4 2.4-2.2-1.5-1.9.8-.5 2.6h-3.4l-.5-2.6-1.9-.8-2.2 1.5-2.4-2.4 1.5-2.2-.8-1.9L2 14.3v-3.4l2.6-.5.8-1.9-1.5-2.2 2.4-2.4 2.2 1.5 1.9-.8z"/><circle cx="12" cy="12.5" r="3.4" fill="#151d2b"/>'),
  power: svg('<path fill="#ffc533" d="M13 2L4 14h6l-2 8 11-13h-6z"/>'),
  crystal: svg('<path fill="#b98cff" d="M12 2l6 7-6 13-6-13z"/><path fill="#dcc6ff" d="M12 2l-6 7h6z"/>'),
  units: svg('<g fill="#c3cede"><circle cx="9" cy="7" r="3.4"/><path d="M2.5 20c0-4.5 3-8 6.5-8s6.5 3.500 6.500 8z"/><circle cx="17" cy="9" r="2.6"/><path d="M15.5 20c.2-3-1-5.6-.6-6.4 3-1.800 6.600 1.400 6.600 6.400z"/></g>'),
  coin: svg('<circle cx="12" cy="12" r="9.5" fill="#f2b33d" stroke="#8a5d12" stroke-width="1.5"/><path d="M14.800 8.500a4.500 4.500 0 1 0 0 7" fill="none" stroke="#6d4708" stroke-width="2.200" stroke-linecap="round"/>'),
  mic: svg(`<rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.5 11a6.500 6.500 0 0 0 13 0M12 17.500V21" ${line}/>`),
  send: svg('<path fill="currentColor" d="M3 4l19 8-19 8 3-8z"/>'),
  pause: svg('<path fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z"/>'),
  play: svg('<path fill="currentColor" d="M7 4l13 8-13 8z"/>'),
  sound: svg(`<path fill="currentColor" d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.500 8.500a5 5 0 0 1 0 7M19 6a8.500 8.500 0 0 1 0 12" ${line}/>`),
  mute: svg(`<path fill="currentColor" d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9l6 6M22 9l-6 6" ${line}/>`),
  voice: svg(`<path d="M4 5h16v11H10l-5 4v-4H4z" ${line}/><path d="M8 10v2M12 8v6M16 10v2" ${line}/>`),
  help: svg(`<circle cx="12" cy="12" r="9.500" ${line}/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.8.4-1 1-1 1.900M12 17.200v.1" ${line}/>`),
  menu: svg(`<path d="M4 6h16M4 12h16M4 18h16" ${line}/>`),
  armor: svg('<path fill="#c8d4e4" d="M3 16l6-9h12l-6 9z"/><path fill="#8b99ad" d="M3 16h12v4H3z"/><path fill="#66748a" d="M15 16l6-9v4l-6 9z"/>'),
  weapon: svg('<g stroke="#c8d4e4" stroke-linecap="round"><path d="M5 18L17 7" stroke-width="4.5"/><path d="M16 8l4-3.500" stroke-width="6" stroke="#8b99ad"/></g><circle cx="6" cy="17.500" r="3.500" fill="#66748a"/>'),
  drive: svg('<rect x="2" y="8" width="20" height="9" rx="4.500" fill="#66748a"/><g fill="#c8d4e4"><circle cx="7" cy="12.500" r="2.600"/><circle cx="17" cy="12.500" r="2.600"/><circle cx="12" cy="12.500" r="1.800"/></g>'),
  module: svg('<path fill="#c8d4e4" d="M4 9l4-3h8l-4 3z"/><path fill="#8b99ad" d="M4 9h8v10H4z"/><path fill="#66748a" d="M12 9l4-3v10l-4 3z"/><path fill="#8b99ad" d="M17 12h4v7h-4z"/>'),
  check: svg(`<path d="M5 13l4 4L19 7" ${line}/>`),
  close: svg(`<path d="M6 6l12 12M18 6L6 18" ${line}/>`),
  flask: svg(`<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.800 3h10.400a2 2 0 0 0 1.800-3l-5-9V3M7.500 15h9" ${line}/>`),
};
