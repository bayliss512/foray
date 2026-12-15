import { icon, type IconName } from './icons';

export type Child = Node | string | null | false | undefined;

/** A tiny element builder. Text always goes in as text, so map data can never inject markup. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Record<string, string | ((e: Event) => void)> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (typeof value === 'function') node.addEventListener(name, value);
    else node.setAttribute(name, value);
  }
  node.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return node;
}

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** A button with an icon and a label. */
export const action = (name: IconName, text: string, click: (e: Event) => void, attributes: Record<string, string> = {}) =>
  el('button', { type: 'button', ...attributes, click }, icon(name), text);

/** A short message at the bottom of the screen, with an optional way to undo. */
let toastTimer = 0;
export function toast(text: string, undo?: { label: string; run(): void }) {
  const box = $('toast');
  clearTimeout(toastTimer);
  box.replaceChildren(text, ...(undo ? [el('button', { type: 'button', click: () => { box.hidden = true; undo.run(); } }, undo.label)] : []));
  box.hidden = false;
  toastTimer = window.setTimeout(() => { box.hidden = true; }, undo ? 8000 : 4500);
}

/** Only web addresses are ever made into links. */
export const webLink = (url: string | null | undefined): string | null => (url && /^https?:\/\//i.test(url) ? url : null);
