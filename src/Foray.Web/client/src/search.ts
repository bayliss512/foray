import { search, type Place } from './api';
import { el } from './dom';

const KIND: Record<string, string> = { park: 'Park or preserve', trail: 'Trail', town: 'Town', neighborhood: 'Neighborhood', sight: 'Sight' };

/** Turn an input and a list into a place search: a standard combobox, used for the top bar and for the start. */
export function placeSearch(input: HTMLInputElement, list: HTMLElement, options: { pick(p: Place): void; restore?(): string }) {
  let found: Place[] = [], active = -1, running: AbortController | null = null, timer = 0;
  const prefix = list.id;

  const close = () => {
    clearTimeout(timer);
    running?.abort();
    list.hidden = true;
    found = [];
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const cancel = () => { close(); if (options.restore) input.value = options.restore(); };
  const mark = () => {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
    if (active >= 0) input.setAttribute('aria-activedescendant', `${prefix}-${active}`);
  };
  const choose = (i: number) => {
    const p = found[i];
    if (!p) return;
    input.value = p.name ?? '';
    close();
    options.pick(p);
    input.blur();
  };

  async function lookUp(text: string) {
    const mine = (running = new AbortController());
    try { found = await search(text, mine.signal); } catch { return; }
    if (mine.signal.aborted) return;
    active = found.length ? 0 : -1;
    list.replaceChildren(...(found.length
      ? found.map((p, i) => el('li', { role: 'option', id: `${prefix}-${i}`, pointerdown: (e) => { e.preventDefault(); choose(i); } },
        el('span', {}, p.name ?? ''), el('small', {}, KIND[p.kind] ?? '')))
      : [el('li', { class: 'none' }, 'No match. Foray knows parks, trails, towns and sights, but not street addresses.')]));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    mark();
  }

  input.addEventListener('focus', () => input.select());
  input.addEventListener('blur', cancel);
  input.addEventListener('input', () => {
    clearTimeout(timer);
    running?.abort();
    if (input.value.trim().length < 2) return close();
    timer = window.setTimeout(() => void lookUp(input.value), 120);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { cancel(); e.stopPropagation(); return; }
    if (e.key === 'Enter') { e.preventDefault(); choose(active); return; }
    if (list.hidden || !found.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
    mark();
  });
}
