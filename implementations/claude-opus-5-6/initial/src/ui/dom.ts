type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, unknown>;
/** Маленький конструктор DOM: текст всегда вставляется как текст, не как разметка. */
export function h(tag: string, attrs: Attrs | null = null, ...kids: Child[]): HTMLElement {
  const [name, ...cls] = tag.split('.'), e = document.createElement(name || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') { e.className = [...cls, v].join(' ').trim(); continue; }
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style') e.setAttribute('style', String(v));
    else if (k in e && k !== 'list' && typeof v !== 'string') (e as unknown as Attrs)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  add(e, kids); return e;
}
function add(e: HTMLElement, kids: Child[]): void { for (const k of kids) { if (k === null || k === undefined || k === false) continue; if (Array.isArray(k)) add(e, k); else e.append(k instanceof Node ? k : String(k)); } }
export function fill(e: HTMLElement, ...kids: Child[]): void { e.replaceChildren(); add(e, kids); }
export const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const num = (v: number): string => Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009');
