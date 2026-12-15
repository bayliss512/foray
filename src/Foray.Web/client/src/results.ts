import type { Mode, Place, Plan, Problem, Route } from './api';
import { duration, miles, percentages } from './state';

type Child = Node | string | null | false | undefined;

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

export interface Actions {
  pickRoute(index: number): void;
  pickSpot(index: number): void;
  hoverSpot(index: number | null): void;
  pickPlace(place: Place): void;
  download(button: HTMLButtonElement): void;
  share(button: HTMLButtonElement): void;
  retry(): void;
}

const NOUN: Record<Mode, string> = { mushrooms: 'mushroom', berries: 'berry', scenic: 'scenic' };
const HABITAT: Record<Mode, string> = { mushrooms: 'through damp woods', berries: 'along woodland edge', scenic: '' };
const STOP: Record<string, [string, string]> = {
  toilets: ['toilet', 'toilets'], drinking_water: ['drinking fountain', 'drinking fountains'], coffee: ['coffee shop', 'coffee shops'],
};

export function showPlan(into: HTMLElement, plan: Plan, index: number, actions: Actions) {
  const route = plan.routes[index];
  into.replaceChildren(
    el('article', { class: 'result' },
      heading(plan.mode, route),
      plan.note && el('p', { class: 'note' }, plan.note),
      plan.suggestions.length > 0 && suggestions(plan.suggestions, 'Better places to start:', actions),
      plan.routes.length > 1 && alternatives(plan, index, actions),
      underfoot(route),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'primary', click: (e) => actions.download(e.currentTarget as HTMLButtonElement) }, 'Download GPX'),
        el('button', { type: 'button', click: (e) => actions.share(e.currentTarget as HTMLButtonElement) }, 'Copy link')),
      spots(plan.mode, route, actions),
      plan.mode !== 'scenic' && cautions(),
      words(route)));
}

function heading(mode: Mode, route: Route) {
  const facts: Child[] = [
    el('li', {}, el('strong', {}, duration(route.length, 20)), ' walking'),
    el('li', {}, el('strong', {}, duration(route.length, 10)), ' running'),
  ];
  if (mode !== 'scenic' && route.habitatLength >= 60)
    facts.unshift(el('li', { class: 'habitat' }, el('strong', {}, miles(route.habitatLength)), ` ${HABITAT[mode]}`));
  return el('header', {},
    el('h2', {}, `${miles(route.length)} ${NOUN[mode]} ${route.isLoop ? 'loop' : 'out-and-back'}`),
    route.parks.length > 0 && el('p', { class: 'through' }, `Through ${list(route.parks.slice(0, 3))}`),
    el('ul', { class: 'facts' }, ...facts));
}

function alternatives(plan: Plan, index: number, actions: Actions) {
  return el('div', { class: 'choices', role: 'group', 'aria-label': 'Other loops from here' },
    ...plan.routes.map((r, i) => el('button', { type: 'button', 'aria-pressed': String(i === index), click: () => actions.pickRoute(i) },
      el('span', {}, i === 0 ? 'Best match' : `Option ${i + 1}`), el('small', {}, miles(r.length)))));
}

function underfoot(route: Route) {
  const parts: [string, string, number][] = [
    ['trail', 'Trails and paths', route.trailShare], ['sidewalk', 'Sidewalks', route.sidewalkShare],
    ['street', 'Quiet streets with a sidewalk', route.streetShare], ['bare', 'Streets with no mapped sidewalk', route.bareLength / route.length],
  ];
  const whole = percentages(parts.map((p) => p[2]));
  const shown = parts.map((p, i) => ({ key: p[0], label: p[1], percent: whole[i] })).filter((p) => p.percent > 0);
  const segment = (p: (typeof shown)[number]) => {
    const span = el('span', { class: p.key });
    span.style.flexGrow = String(p.percent);
    return span;
  };
  return el('section', { class: 'underfoot' },
    el('h3', {}, 'Underfoot'),
    el('div', { class: 'bar', 'aria-hidden': 'true' }, ...shown.map(segment)),
    el('ul', {}, ...shown.map((p) => el('li', { class: p.key }, `${p.label} `, el('strong', {}, `${p.percent}%`)))),
    el('p', { class: 'small' },
      route.bareLength < 30 ? 'No stretch without a mapped sidewalk. ' : `${miles(route.bareLength)} in total has no mapped sidewalk, so watch for cars there. `,
      !route.isLoop ? 'You return the way you came.'
        : route.repeatedShare < 0.02 ? 'No ground repeated.'
        : `About ${Math.round(route.repeatedShare * 100)}% passes close to ground you've already covered.`));
}

function spots(mode: Mode, route: Route, actions: Actions) {
  if (route.spots.length === 0) return null;
  const linked = new Set<string>();  // one link per park is enough
  const firstLink = (url: string | null) => !!url && /^https?:/.test(url) && !linked.has(url) && !!linked.add(url);
  const item = (s: Route['spots'][number], i: number) => el('li', {},
    el('button', {
      type: 'button', id: `spot-${i}`, click: () => actions.pickSpot(i),
      mouseenter: () => actions.hoverSpot(i), mouseleave: () => actions.hoverSpot(null), focus: () => actions.hoverSpot(i), blur: () => actions.hoverSpot(null),
    },
      el('span', { class: 'number', 'aria-hidden': 'true' }, String(i + 1)),
      el('span', {}, el('strong', {}, s.title), el('span', { class: 'reason' }, s.reason + (s.park ? `. In ${s.park}.` : '.')),
        el('small', {}, s.at < 80 ? 'Right at the start' : `${miles(s.at)} in`, mode !== 'scenic' && s.length > 0 ? `, for ${miles(s.length)}` : ''))),
    firstLink(s.website) ? el('a', { href: s.website!, target: '_blank', rel: 'noopener noreferrer' }, `${s.park ?? s.title} website`) : null);
  return el('section', { class: 'spots' },
    el('h3', {}, mode === 'scenic' ? "What you'll pass" : 'Where to look'),
    el('ol', {}, ...route.spots.map(item)),
    route.stops.length > 0 && el('p', { class: 'small' }, `Also near the route: ${stops(route.stops)}.`));
}

function cautions() {
  return el('section', { class: 'cautions', 'aria-label': 'Before you pick anything' },
    el('h3', {}, 'Before you pick anything'),
    el('ul', {},
      el('li', {}, el('strong', {}, 'This is promising habitat, not a confirmed find. '), 'The map knows where the woods are, not what grows in them.'),
      el('li', {}, el('strong', {}, "Check the land manager's rules. "), 'Being in a mapped park or preserve does not mean foraging, or entry, is allowed.'),
      el('li', {}, el('strong', {}, "Never eat anything you can't identify with certainty."))));
}

function words(route: Route) {
  return el('details', { class: 'words' },
    el('summary', {}, 'The route in words'),
    el('ol', {}, ...route.legs.map((l) => el('li', {}, el('span', {}, l.name), el('small', {}, miles(l.length))))));
}

function suggestions(places: Place[], title: string, actions: Actions) {
  return el('div', { class: 'suggestions' }, el('p', {}, title),
    el('div', {}, ...places.map((p) => el('button', { type: 'button', click: () => actions.pickPlace(p) }, p.name ?? 'Unnamed place'))));
}

const TITLES: Record<string, string> = {
  outside: 'Off the edge of the map', 'no-path': 'No way to walk from there', 'no-route': 'Not enough path for that',
  offline: "Can't connect", busy: 'Slow down a little',
};

export function showProblem(into: HTMLElement, problem: Problem, actions: Actions) {
  into.replaceChildren(el('div', { class: 'problem', role: 'alert' },
    el('h2', {}, TITLES[problem.code] ?? "That didn't work"), el('p', {}, problem.message),
    problem.suggestions.length > 0 ? suggestions(problem.suggestions, 'Try starting from:', actions)
      : el('button', { type: 'button', class: 'primary', click: () => actions.retry() }, 'Try again')));
}

export function showWaiting(into: HTMLElement) {
  if (into.childElementCount === 0) into.replaceChildren(el('p', { class: 'waiting' }, 'Finding a loop…'));
}

function stops(places: Place[]): string {
  const counts = new Map<string, number>();
  for (const p of places) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
  return list([...counts].map(([kind, n]) => `${n} ${STOP[kind]?.[n === 1 ? 0 : 1] ?? kind}`));
}

export function list(items: string[]): string {
  return items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
