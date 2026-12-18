import { search, type Place, type Species } from './api';
import { el } from './dom';
import { USE } from './guide';

const KIND: Record<string, string> = { park: 'Park or preserve', trail: 'Trail', town: 'Town', neighborhood: 'Neighborhood', sight: 'Sight' };

/** Towns and parks from the national list carry their state. The rest are in the route area, which is all in Nebraska. */
const placeKind = (p: Place) => `${KIND[p.kind] ?? ''}${/, [A-Z]{2}$/.test(p.name ?? '') ? '' : ', NE'}`;

interface Guided { find(text: string): { species: Species; sure: boolean }[]; pick(s: Species): void }
type Match = { place: Place } | { species: Species };
const MOST = 8, MOST_SPECIES = 4;

/** Turn an input and a list into a place search: a standard combobox, used for the top bar and for the start. The top bar also finds guide entries. */
export function placeSearch(input: HTMLInputElement, list: HTMLElement, options: { pick(p: Place): void; local(): boolean; restore?(): string; guide?: Guided }) {
  let found: Match[] = [], active = -1, running: AbortController | null = null, timer = 0;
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
    const m = found[i];
    if (!m) return;
    input.value = ('place' in m ? m.place.name : m.species.name) ?? '';
    close();
    input.blur();
    if ('place' in m) options.pick(m.place); else options.guide?.pick(m.species);
  };

  async function lookUp(text: string) {
    const mine = (running = new AbortController());
    const species = (options.guide?.find(text) ?? []).slice(0, MOST_SPECIES);
    let places: Place[] = [];
    try { places = await search(text, options.local(), mine.signal); } catch { if (!species.length) return; }
    if (mine.signal.aborted) return;
    // A guide entry named in full comes before places. A half-typed word might be a town, so places come first.
    const sure = species.filter((s) => s.sure), maybe = species.filter((s) => !s.sure);
    found = [...sure, ...places.slice(0, MOST - species.length).map((place) => ({ place })), ...maybe];
    active = found.length ? 0 : -1;
    list.replaceChildren(...(found.length
      ? found.map((m, i) => el('li', { role: 'option', id: `${prefix}-${i}`, pointerdown: (e) => { e.preventDefault(); choose(i); } },
        ...('place' in m ? [el('span', {}, m.place.name ?? ''), el('small', {}, placeKind(m.place))]
          : [el('img', { src: `/map/photos/${m.species.id}-small.webp`, alt: '', width: '30', height: '30' }), el('span', {}, m.species.name),
            el('small', { class: `use ${m.species.use}` }, USE[m.species.use])])))
      : [el('li', { class: 'none' }, `No match. Foray knows parks, trails, towns and sights${options.guide ? ', and what\'s in its field guide' : ''}, but not street addresses.`)]));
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
