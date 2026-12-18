import type { Details, Mode, Parking, Place, Plan, Problem, Route, Stop } from './api';
import { el, webLink, type Child } from './dom';
import { art, type ArtName } from './art';
import { icon } from './icons';
import { duration, miles, percentages } from './state';

export interface Actions {
  pickRoute(index: number): void;
  pickSpot(index: number): void;
  hoverSpot(index: number | null): void;
  pickStop(stop: Stop): void;
  pickPlace(place: Place): void;
  download(button: HTMLButtonElement): void;
  share(button: HTMLButtonElement): void;
  clear(): void;
  locate(): void;
  retry(): void;
}

const NOUN: Record<Mode, string> = { mushrooms: 'mushroom', berries: 'berry', scenic: 'scenic' };
const GROUND: Record<Mode, string> = { mushrooms: 'good mushroom ground', berries: 'good berry ground', scenic: '' };
const HABITAT: Record<Mode, string> = { mushrooms: 'Damp woods', berries: 'Woodland edge', scenic: '' };
const SHAPE = { loop: 'loop', 'out-and-back': 'out-and-back', 'one-way': 'one-way walk' } as const;
export const KIND_NAME: Record<string, string> = {
  mushrooms: 'Promising mushroom ground', berries: 'Promising berry ground', forest: 'Woods', camp: 'Campsite', parking: 'Parking',
  coffee: 'Coffee', treats: 'Bakery or ice cream', food: 'Food', groceries: 'Groceries', toilets: 'Restroom', drinking_water: 'Drinking water',
};

export const routeTitle = (mode: Mode, route: Route) => `${miles(route.length)} ${NOUN[mode]} ${SHAPE[route.shape]}`;

// Sections people opened stay open as the route changes under them.
const opened = new Set<string>();
function section(id: string, title: string, count: string, ...content: Child[]) {
  const details = el('details', { class: `more ${id}`, ...(opened.has(id) && { open: '' }), toggle: () => { if (details.open) opened.add(id); else opened.delete(id); } },
    el('summary', {}, title, el('small', {}, count)), el('div', { class: 'body' }, ...content));
  return details;
}
export const openSection = (id: string) => {
  opened.add(id);
  const details = document.querySelector<HTMLDetailsElement>(`#results .more.${id}`);
  if (details) details.open = true;
};

/** The route in a sentence or two, so nobody has to read a table to decide. */
function gist(mode: Mode, r: Route) {
  const share = r.habitatLength / r.length, amount = share > 0.95 ? 'Nearly all' : share > 0.5 ? 'Most' : share > 0.2 ? 'Some' : 'A little';
  return el('p', { class: 'gist' }, 'About ', el('strong', {}, duration(r.length, 20)), ' on foot',
    r.trailShare > 0.85 ? ', nearly all on trails' : r.trailShare > 0.5 ? ', mostly on trails' : '', '.',
    GROUND[mode] && r.habitatLength >= 60 ? ` ${amount} of it is ${GROUND[mode]}.` : '');
}

/** The answer first: what, how far, how long. Everything else is one click further in. */
export function showPlan(into: HTMLElement, plan: Plan, index: number, actions: Actions) {
  const route = plan.routes[index], forage = plan.mode !== 'scenic';
  const button = (run: (b: HTMLButtonElement) => void, text: string, attributes = {}) =>
    el('button', { type: 'button', ...attributes, click: (e) => run(e.currentTarget as HTMLButtonElement) }, text);
  into.replaceChildren(el('article', { class: 'result' },
    el('header', {}, art(plan.mode === 'mushrooms' ? 'mushroom' : plan.mode === 'berries' ? 'berry' : 'scenic'), el('div', {}, el('h3', { class: 'title' }, routeTitle(plan.mode, route)),
    route.parks.length > 0 && el('p', { class: 'through' }, `Through ${list(route.parks.slice(0, 3))}`))),
    gist(plan.mode, route),
    plan.note && el('p', { class: 'note' }, plan.note),
    plan.suggestions.length > 0 && suggestions(plan.suggestions, 'Better places to start:', actions),
    el('div', { class: 'actions main' }, button(actions.locate, 'See on map', { class: 'primary' }), button(actions.download, 'Download GPX')),
    plan.routes.length > 1 && alternatives(plan, index, actions),
    forage && el('p', { class: 'warning' }, el('strong', {}, 'Promising ground, not a confirmed find. '), "Check the land manager's rules before picking, and never eat anything you can't identify with certainty."),
    el('div', { class: 'sections' },
      route.spots.length > 0 && section('spots', forage ? 'Where to look' : "What you'll pass", String(route.spots.length), spots(plan.mode, route, actions)),
      route.stops.length > 0 && section('stops', 'Food, water and restrooms', String(route.stops.length), stops(route.stops, actions)),
      section('numbers', 'Time and distance', '', el('table', { class: 'facts' }, el('tbody', {},
        fact('Walking', duration(route.length, 20)), fact('Running', duration(route.length, 10)),
        forage && fact(HABITAT[plan.mode], route.habitatLength >= 60 ? miles(route.habitatLength) : 'None'),
        fact('On trails', `${Math.round(route.trailShare * 100)}%`)))),
      section('underfoot', "What you'll walk on", route.bareLength < 30 ? '' : `${miles(route.bareLength)} without a sidewalk`, ...underfoot(route)),
      section('words', 'The route in words', '', el('ol', {}, ...route.legs.map((l) => el('li', {}, el('span', {}, l.name), el('small', {}, miles(l.length))))))),
    el('div', { class: 'actions quiet' }, button(actions.share, 'Copy link'), button(actions.clear, 'Clear route'))));
}

const fact = (name: string, value: string) => el('tr', {}, el('th', { scope: 'row' }, name), el('td', {}, value));

function alternatives(plan: Plan, index: number, actions: Actions) {
  return el('div', { class: 'tabs', role: 'group', 'aria-label': 'Other routes from here' },
    ...plan.routes.map((r, i) => el('button', { type: 'button', 'aria-pressed': String(i === index), click: () => actions.pickRoute(i) },
      i === 0 ? 'Best match' : `Option ${i + 1}`, el('small', {}, miles(r.length)))));
}

function underfoot(route: Route): Child[] {
  const parts: [string, string, number][] = [
    ['trail', 'Trails and paths', route.trailShare], ['sidewalk', 'Sidewalks', route.sidewalkShare],
    ['street', 'Quiet streets with a sidewalk', route.streetShare], ['bare', 'Streets with no mapped sidewalk', route.bareLength / route.length],
  ];
  const whole = percentages(parts.map((p) => p[2]));
  const shown = parts.map((p, i) => ({ key: p[0], label: p[1], percent: whole[i] })).filter((p) => p.percent > 0);
  const bar = el('div', { class: 'bar', 'aria-hidden': 'true' }, ...shown.map((p) => {
    const span = el('span', { class: p.key });
    span.style.flexGrow = String(p.percent);
    return span;
  }));
  return [bar, el('ul', {}, ...shown.map((p) => el('li', { class: p.key }, `${p.label} `, el('strong', {}, `${p.percent}%`)))),
    el('p', { class: 'hint' },
      route.bareLength >= 30 && 'Watch for cars where there is no mapped sidewalk. ',
      route.shape === 'out-and-back' ? 'You return the way you came.'
        : route.repeatedShare < 0.02 ? 'No ground repeated.' : `About ${Math.round(route.repeatedShare * 100)}% passes close to ground you've already covered.`)];
}

function spots(mode: Mode, route: Route, actions: Actions) {
  const linked = new Set<string>();  // one link per park is enough
  return el('ol', {}, ...route.spots.map((s, i) => {
    const link = webLink(s.website), first = link && !linked.has(link) && linked.add(link);
    return el('li', {},
      el('button', { type: 'button', id: `spot-${i}`, click: () => actions.pickSpot(i), mouseenter: () => actions.hoverSpot(i), mouseleave: () => actions.hoverSpot(null), focus: () => actions.hoverSpot(i), blur: () => actions.hoverSpot(null) },
        el('span', { class: 'number', 'aria-hidden': 'true' }, String(i + 1)),
        el('span', {}, el('strong', {}, s.title), el('span', {}, s.reason + (s.park && route.parks.length > 1 ? `. In ${s.park}.` : '.')),
          el('small', {}, s.at < 80 ? 'Right at the start' : `${miles(s.at)} in`, mode !== 'scenic' && s.length > 0 ? `, for ${miles(s.length)}` : ''))),
      first ? el('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, `${s.park ?? s.title} website`) : null);
  }));
}

/** Feet when close enough to picture, miles after that. */
export const off = (meters: number) => (meters < 300 ? `${Math.max(50, Math.round((meters * 3.28084) / 50) * 50)} ft` : miles(meters));

function stops(all: Stop[], actions: Actions) {
  return el('ul', {}, ...all.map((s) => el('li', {},
    el('button', { type: 'button', click: () => actions.pickStop(s) },
      el('strong', {}, s.name ?? KIND_NAME[s.kind]),
      el('span', {}, [s.name && KIND_NAME[s.kind], s.details?.address].filter(Boolean).join(' · ')),
      el('small', {}, `${s.at < 80 ? 'At the start' : `${miles(s.at)} in`}, ${off(s.off)} off the route`)),
    contact(s.details ?? {}))));
}

/** Phone and website, as links. */
export function contact(d: Details): HTMLElement | null {
  const site = webLink(d.website);
  if (!d.phone && !site) return null;
  return el('p', { class: 'contact' },
    d.phone && el('a', { href: `tel:${d.phone.replace(/[^+\d]/g, '')}` }, phone(d.phone)),
    site && el('a', { href: site, target: '_blank', rel: 'noopener noreferrer' }, 'Website'));
}
export const phone = (raw: string) => raw.replace(/^\+?1?[\s-]?\(?(\d{3})\)?[\s-]?(\d{3})[\s-]?(\d{4})$/, '($1) $2-$3');

function suggestions(places: Place[], title: string, actions: Actions, drawing: ArtName = 'forest') {
  return el('div', { class: 'suggestions' }, el('p', {}, title),
    el('div', {}, ...places.map((p) => el('button', { type: 'button', click: () => actions.pickPlace(p) }, art(drawing), p.name ?? 'Unnamed place'))));
}

/** Shown before there's a start, so the empty panel still offers a way in. */
export function showWelcome(into: HTMLElement, mode: Mode, places: Place[], actions: Actions, near: boolean) {
  const what = { mushrooms: 'Good mushroom ground to begin from:', berries: 'Good berry ground to begin from:', scenic: 'Good views to begin from:' }[mode];
  into.replaceChildren(near ? suggestions(places, what, actions, mode === 'scenic' ? 'scenic' : 'forest')
    : el('p', { class: 'hint' }, 'Choose where to start: click the map, search for a park or trail, or use your location.'));
}

const TITLES: Record<string, string> = {
  'no-path': 'No way to walk from there', 'no-route': 'No route for that', 'too-far': 'Too far apart', unavailable: "Map data didn't load", offline: "Can't connect", busy: 'Slow down a little',
};

export function showProblem(into: HTMLElement, problem: Problem, actions: Actions) {
  into.replaceChildren(el('div', { class: 'problem', role: 'alert' },
    el('h3', { class: 'title' }, TITLES[problem.code] ?? "That didn't work"), el('p', {}, problem.message),
    problem.suggestions.length > 0 && suggestions(problem.suggestions, 'Try starting from:', actions),
    el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary', click: () => actions.retry() }, 'Try again'),
      el('button', { type: 'button', click: () => actions.clear() }, 'Clear route'))));
}

export function showWaiting(into: HTMLElement, newArea = false) {
  if (!into.querySelector('.result'))
    into.replaceChildren(el('p', { class: 'hint' }, newArea ? 'Finding a route… The first one in a new area takes a few seconds while Foray reads its paths.' : 'Finding a route…'));
}

/** Where to leave a car. Residential streets are a guess, and say so. */
export function showParking(into: HTMLElement, options: Parking[], start: (p: Parking) => void) {
  into.replaceChildren(options.length === 0 ? el('p', { class: 'hint' }, 'No public parking is mapped near here.')
    : el('ul', {}, ...options.map((p) => el('li', {},
      el('button', { type: 'button', click: () => start(p) }, icon('parking'),
        el('span', {}, el('strong', {}, p.name),
          el('small', {}, `${off(p.distance)} away. `, p.kind === 'street' ? 'Residential street: check the signs before you park.'
            : `${p.details?.style ?? 'Parking lot'}${p.details?.fee ? `, ${p.details.fee.toLowerCase()}` : ''}. ${p.details?.access ?? ''}`)))))));
}

export function list(items: string[]): string {
  return items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
