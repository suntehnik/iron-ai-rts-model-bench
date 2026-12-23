export const ICON = {
  metal: '<svg viewBox="0 0 24 24"><path d="M3 14l4-6h13l-3 6z" fill="#aab6c2" stroke="#e8f0f6" stroke-width="1"/><path d="M3 14h14v4H3z" fill="#6f7c89" stroke="#e8f0f6" stroke-width="1"/><path d="M17 14l3-6v4l-3 6z" fill="#8995a1" stroke="#e8f0f6" stroke-width="1"/></svg>',
  comp: '<svg viewBox="0 0 24 24" fill="none" stroke="#8fd2e6" stroke-width="2"><circle cx="12" cy="12" r="4" fill="#1a5470"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/></svg>',
  power: '<svg viewBox="0 0 24 24"><path d="M13 2L5 14h6l-1 8 9-13h-6z" fill="#ffd23a" stroke="#fff3b0" stroke-width="1"/></svg>',
  pop: '<svg viewBox="0 0 24 24" fill="#9fc4da"><circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9" r="2.6"/><path d="M3 20c0-4 3-6 6-6s6 2 6 6zM15 20c0-2 1-4 3-4.4 2 0 3.5 1.4 3.5 4.4z"/></svg>',
  crystal: '<svg viewBox="0 0 24 24"><path d="M12 2l6 7-6 13L6 9z" fill="#5ec8ff" stroke="#d8f4ff" stroke-width="1"/><path d="M12 2l6 7h-12z" fill="#a8e4ff"/></svg>',
  mic: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v4" stroke="currentColor" stroke-width="2" fill="none"/></svg>',
  armor: '<svg viewBox="0 0 24 16"><path d="M3 12l3-8h14l-2 8z" fill="#b6c2ce" stroke="#e8f0f6"/><path d="M3 12h14v3H3z" fill="#7b8793"/></svg>',
  weapon: '<svg viewBox="0 0 24 16"><rect x="2" y="6" width="14" height="4" rx="1" fill="#b6c2ce"/><rect x="14" y="7" width="8" height="2" fill="#e8f0f6"/><rect x="3" y="9" width="5" height="5" fill="#7b8793"/></svg>',
  drive: '<svg viewBox="0 0 24 16"><circle cx="8" cy="8" r="6" fill="#7b8793" stroke="#e8f0f6"/><circle cx="8" cy="8" r="2" fill="#e8f0f6"/><rect x="14" y="5" width="8" height="6" rx="1" fill="#b6c2ce"/></svg>',
  chassis: '<svg viewBox="0 0 24 16"><path d="M3 5l9-3 9 3v8l-9 2-9-2z" fill="#b6c2ce" stroke="#e8f0f6"/><path d="M12 2v13" stroke="#7b8793"/></svg>',
  module: '<svg viewBox="0 0 24 16"><rect x="5" y="3" width="14" height="10" rx="2" fill="#b6c2ce" stroke="#e8f0f6"/><circle cx="12" cy="8" r="3" fill="#4fe0f0"/></svg>',
};

/** Портрет агента-конструктора (мультяшный робот с наушниками). */
export const PORTRAIT = `<svg viewBox="0 0 100 100" width="86" height="86">
  <defs><radialGradient id="pg" cx=".4" cy=".35"><stop offset="0" stop-color="#fdfdfd"/><stop offset="1" stop-color="#c6d4de"/></radialGradient></defs>
  <ellipse cx="50" cy="92" rx="28" ry="6" fill="rgba(0,0,0,.3)"/>
  <path d="M26 96c0-18 10-26 24-26s24 8 24 26z" fill="#e8eef3" stroke="#9fb3c2"/>
  <rect x="42" y="74" width="16" height="8" rx="2" fill="#1fb0ae"/>
  <rect x="24" y="24" width="52" height="46" rx="18" fill="url(#pg)" stroke="#8fa6b6" stroke-width="2"/>
  <rect x="32" y="36" width="36" height="24" rx="11" fill="#0d2230"/>
  <circle cx="43" cy="48" r="5" fill="#5ee8ff"/><circle cx="57" cy="48" r="5" fill="#5ee8ff"/>
  <circle cx="44.5" cy="46.5" r="1.6" fill="#fff"/><circle cx="58.5" cy="46.5" r="1.6" fill="#fff"/>
  <path d="M44 56q6 4 12 0" stroke="#5ee8ff" stroke-width="2" fill="none" stroke-linecap="round"/>
  <path d="M20 46a30 30 0 0160 0" stroke="#f3b52f" stroke-width="5" fill="none" stroke-linecap="round"/>
  <rect x="14" y="42" width="10" height="18" rx="5" fill="#f3b52f" stroke="#a87a12"/><rect x="76" y="42" width="10" height="18" rx="5" fill="#f3b52f" stroke="#a87a12"/>
  <path d="M20 58q0 14 22 16" stroke="#f3b52f" stroke-width="2.5" fill="none"/><circle cx="43" cy="74" r="3" fill="#f3b52f"/>
  <line x1="50" y1="24" x2="50" y2="14" stroke="#8fa6b6" stroke-width="2"/><circle cx="50" cy="12" r="3.5" fill="#ff6b5a"/>
</svg>`;
