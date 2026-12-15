import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/instrument-sans';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import * as api from './api';
import { calm, MapView, type Theme } from './map';
import { el, showPlan, showProblem, showWaiting, type Actions } from './results';
import { fromQuery, toQuery, type State } from './state';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const results = $('results'), place = $<HTMLInputElement>('place'), matches = $('matches'), slider = $<HTMLInputElement>('miles');
const sheet = $('sheet'), handle = $<HTMLButtonElement>('handle');

// Douglas and Sarpy counties. The server makes the final call on what's inside.
const BOUNDS: [number, number, number, number] = [-96.471, 40.987, -95.852, 41.394];
const UNNAMED = 'Chosen spot on the map';

const state: State = fromQuery(location.search);
let plan: api.Plan | null = null;
let pending: AbortController | null = null;
let timer = 0;

// Theme ---------------------------------------------------------------------------------------------
const stored = localStorage.getItem('theme');
let theme: Theme = stored === 'light' || stored === 'dark' ? stored : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
const themeButton = $<HTMLButtonElement>('theme');
const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.500M12 19.500V22M2 12h2.500M19.500 12H22M5 5l1.800 1.800M17.200 17.200 19 19M19 5l-1.800 1.800M6.800 17.200 5 19"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z"/></svg>';

function applyTheme() {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.mode = state.mode;
  themeButton.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`);
  themeButton.innerHTML = theme === 'dark' ? SUN : MOON;
  $('legend').hidden = state.mode === 'scenic';
  $('legend').textContent = state.mode === 'mushrooms' ? 'Damp woods in mapped parks and preserves' : 'Woodland edge in mapped parks and preserves';
}
applyTheme();
themeButton.addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('theme', theme);
  applyTheme();
  map.restyle(theme, state.mode);
});

// Map -----------------------------------------------------------------------------------------------
const map = new MapView($('map'), theme, state.mode, BOUNDS, state);
map.onTap = (p) => moveTo(p, null);
map.onSpot = (i) => {
  setSheet(true);
  actions.pickSpot(i);
  $(`spot-${i}`)?.focus({ preventScroll: true });
};

// Planning ------------------------------------------------------------------------------------------
const actions: Actions = {
  pickRoute(index) {
    state.route = index;
    render();
    results.querySelector<HTMLButtonElement>('.choices [aria-pressed="true"]')?.focus();
  },
  pickSpot(index) {
    spotItems().forEach((li, i) => li.classList.toggle('active', i === index));
    $(`spot-${index}`)?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
    map.highlight(index, true);
  },
  hoverSpot: (index) => map.highlight(index ?? spotItems().findIndex((li) => li.classList.contains('active'))),
  pickPlace: (p) => moveTo(p, p.name),
  async download(button) {
    button.disabled = true;
    try {
      const url = URL.createObjectURL(await api.gpx(state, state.route));
      el('a', { href: url, download: `foray-${state.mode}-${state.miles}mi.gpx` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      flash(button, 'Downloaded');
    } catch {
      flash(button, 'Download failed');
    }
    button.disabled = false;
  },
  async share(button) {
    try {
      await navigator.clipboard.writeText(location.href);
      flash(button, 'Copied with start point');
    } catch {
      flash(button, 'Copy the address bar');
    }
  },
  retry: () => void find(),
};
const spotItems = () => [...results.querySelectorAll('.spots li')];

function flash(button: HTMLButtonElement, text: string) {
  const label = (button.dataset.label ??= button.textContent!);
  button.textContent = text;
  setTimeout(() => { button.textContent = label; }, 2500);
}

function render() {
  if (!plan) return;
  state.route = Math.min(state.route, plan.routes.length - 1);
  showPlan(results, plan, state.route, actions);
  map.show(plan, state.route);
  history.replaceState(null, '', toQuery(state));
}

async function find() {
  pending?.abort();
  const mine = (pending = new AbortController());
  results.setAttribute('aria-busy', 'true');
  showWaiting(results);
  try {
    const answer = await api.plan(state, mine.signal);
    if (mine.signal.aborted) return;
    plan = answer;
    render();
  } catch (error) {
    if (mine.signal.aborted) return;
    plan = null;
    map.show(null);
    showProblem(results, error instanceof api.Problem ? error : new api.Problem('server', 'Something went wrong while planning that loop.'), actions);
  }
  results.setAttribute('aria-busy', 'false');
}

function replan(delay = 0) {
  state.route = 0;
  clearTimeout(timer);
  timer = window.setTimeout(() => void find(), delay);
}

function moveTo(p: api.Point, label: string | null) {
  [state.lat, state.lon, state.label] = [p.lat, p.lon, label];
  place.value = label ?? UNNAMED;
  map.setStart(p);
  closeMatches();
  replan();
}

// Controls ------------------------------------------------------------------------------------------
for (const radio of document.querySelectorAll<HTMLInputElement>('input[name=mode]')) {
  radio.checked = radio.value === state.mode;
  radio.addEventListener('change', () => {
    state.mode = radio.value as api.Mode;
    applyTheme();
    map.restyle(theme, state.mode);
    replan();
  });
}

function showMiles() {
  const text = `${slider.value} ${slider.value === '1' ? 'mile' : 'miles'}`;
  $('miles-out').textContent = text;
  slider.setAttribute('aria-valuetext', text);
  slider.style.setProperty('--fill', `${((Number(slider.value) - 1) / 9) * 100}%`);
}
slider.value = String(state.miles);
showMiles();
slider.addEventListener('input', () => {
  state.miles = Number(slider.value);
  showMiles();
  replan(300);
});
$('plan').addEventListener('submit', (e) => e.preventDefault());

$('locate').addEventListener('click', () => {
  const fail = (text: string) => {
    place.value = state.label ?? UNNAMED;
    say(`${text} Search or tap the map instead.`);
  };
  if (!navigator.geolocation) return fail("This browser can't share your location.");
  place.value = 'Finding you…';
  navigator.geolocation.getCurrentPosition(
    (at) => moveTo({ lat: at.coords.latitude, lon: at.coords.longitude }, 'My location'),
    (error) => fail(error.code === error.PERMISSION_DENIED ? 'Location is turned off for this site.' : "Couldn't find your location."),
    { timeout: 10_000, maximumAge: 60_000 });
});

function say(text: string) {
  document.querySelector('.start-message')?.remove();
  const message = el('p', { class: 'start-message small', role: 'status' }, text);
  place.closest('.field')!.append(message);
  setTimeout(() => message.remove(), 8000);
}

// Place search: a standard combobox -------------------------------------------------------------------
const KIND: Record<string, string> = { park: 'Park or preserve', trail: 'Trail', town: 'Town', neighborhood: 'Neighborhood', sight: 'Sight' };
let options: api.Place[] = [], active = -1, searching: AbortController | null = null, searchTimer = 0;

place.value = state.label ?? UNNAMED;
place.addEventListener('focus', () => place.select());
place.addEventListener('blur', cancelSearch);
place.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searching?.abort();
  if (place.value.trim().length < 2) return closeMatches();
  searchTimer = window.setTimeout(() => void lookUp(place.value), 120);
});
place.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return cancelSearch();
  if (matches.hidden || !options.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
    markActive();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    choose(active);
  }
});

async function lookUp(text: string) {
  const mine = (searching = new AbortController());
  try { options = await api.search(text, mine.signal); } catch { return; }
  active = options.length ? 0 : -1;
  matches.replaceChildren(...(options.length
    ? options.map((p, i) => el('li', { role: 'option', id: `match-${i}`, pointerdown: (e) => { e.preventDefault(); choose(i); } },
      el('span', {}, p.name ?? ''), el('small', {}, KIND[p.kind] ?? '')))
    : [el('li', { class: 'none' }, 'No match. Foray knows parks, trails, towns and sights, not street addresses.')]));
  matches.hidden = false;
  place.setAttribute('aria-expanded', 'true');
  markActive();
}

function markActive() {
  [...matches.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
  if (active >= 0) place.setAttribute('aria-activedescendant', `match-${active}`);
}

function choose(i: number) {
  const p = options[i];
  if (!p) return;
  moveTo(p, p.name);
  place.blur();
}

function cancelSearch() {
  closeMatches();
  place.value = state.label ?? UNNAMED;
}

function closeMatches() {
  clearTimeout(searchTimer);
  searching?.abort();
  matches.hidden = true;
  options = [];
  place.setAttribute('aria-expanded', 'false');
  place.removeAttribute('aria-activedescendant');
}

// On phones the panel slides down to show more map ------------------------------------------------------
function setSheet(open: boolean) {
  sheet.classList.toggle('low', !open);
  handle.setAttribute('aria-expanded', String(open));
  handle.firstElementChild!.textContent = open ? 'Show more map' : 'Show the plan';
}
let dragFrom = 0, dragged = false;
handle.addEventListener('pointerdown', (e) => {
  dragFrom = e.clientY;
  dragged = false;
  handle.setPointerCapture(e.pointerId);
});
handle.addEventListener('pointerup', (e) => {
  const moved = e.clientY - dragFrom;
  dragged = Math.abs(moved) > 24;
  if (dragged) setSheet(moved < 0);
});
handle.addEventListener('click', () => {
  if (!dragged) setSheet(sheet.classList.contains('low'));
  dragged = false;
});
new ResizeObserver(() => map.resize()).observe($('map'));

fetch('/api/meta').then((r) => r.json()).then((m) => {
  $('how').textContent = `Foray covers ${m.area}, with ${Math.round(m.kilometers / 1.609).toLocaleString()} miles of walkable ways and ${m.sights} sights from Overture's ${m.release.slice(0, 10)} release.`;
}).catch(() => {});
void find();
