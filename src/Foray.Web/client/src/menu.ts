import { el } from './dom';
import { icon, type IconName } from './icons';

export interface Item { icon: IconName; text: string; run(): void; off?: boolean }

let close = () => {};
export const closeMenu = () => close();

/** The right-click menu: opens beside the pointer, stays on screen, and works with the arrow keys. */
export function openMenu(at: { x: number; y: number }, title: string, groups: (Item | false)[][], note?: string) {
  close();
  const before = document.activeElement as HTMLElement | null;
  const menu = el('div', { class: 'menu', role: 'menu', 'aria-label': title },
    el('p', { class: 'menu-title' }, title),
    ...groups.map((g) => g.filter((i): i is Item => !!i)).filter((g) => g.length).map((g) => el('div', { role: 'group' }, ...g.map((i) =>
      el('button', { type: 'button', role: 'menuitem', tabindex: '-1', ...(i.off && { disabled: '' }), click: () => { close(); i.run(); } }, icon(i.icon), i.text)))),
    note && el('p', { class: 'menu-note' }, note));
  document.body.append(menu);
  const { offsetWidth: w, offsetHeight: h } = menu;
  menu.style.left = `${Math.max(8, Math.min(at.x + 2, innerWidth - w - 8))}px`;
  menu.style.top = `${Math.max(8, at.y + h + 8 > innerHeight ? Math.min(at.y - h, innerHeight - h - 8) : at.y + 2)}px`;

  const items = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  const outside = (e: Event) => { if (!menu.contains(e.target as Node)) close(); };
  close = () => {
    close = () => {};
    menu.remove();
    removeEventListener('pointerdown', outside, true);
    removeEventListener('resize', outside);
    before?.focus({ preventScroll: true });
  };
  menu.addEventListener('keydown', (e) => {
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: (i + 1) % items.length, ArrowUp: (i - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); items[to].focus(); }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  // A long press opens this while the finger is still down, so wait for that touch to finish.
  setTimeout(() => { if (menu.isConnected) { addEventListener('pointerdown', outside, true); addEventListener('resize', outside); } }, 0);
  items[0]?.focus({ preventScroll: true });
}
