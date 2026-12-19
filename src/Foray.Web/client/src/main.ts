import '@fontsource-variable/nunito';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import * as api from './api';
import { art, scene, type ArtName } from './art';
import { $, action, el, toast } from './dom';
import { findSpecies, GuidePanel, regionLayers, regionOf, seasonStrip } from './guide';
import { drawBadges, icon, type IconName } from './icons';
import { calm, MapView, type Role, type Thing } from './map';
import { closeMenu, openMenu } from './menu';
import { startNational } from './national';
import { pinForm, Pins } from './pins';
import { contact, KIND_NAME, openSection, routeTitle, showParking, showPlan, showProblem, showWaiting, showWelcome, type Actions } from './results';
import { placeSearch } from './search';
import { fromQuery, MOST_POINTS, newTrip, toQuery, type Trip } from './state';
import type { LayerKey, View } from './style';

for (const slot of document.querySelectorAll<HTMLElement>('[data-icon]')) slot.append(icon(slot.dataset.icon as IconName));
for (const slot of document.querySelectorAll<HTMLElement>('[data-art]')) slot.append(art(slot.dataset.art as ArtName));
const results = $('results'), panel = $('panel'), place = $<HTMLInputElement>('place'), slider = $<HTMLInputElement>('miles');
const phone = matchMedia('(max-width: 800px)');

/** The drawing for each layer, the same one the map uses. */
const LAYER_ART: Record<LayerKey, ArtName> = { mushrooms: 'mushroom', berries: 'berry', forest: 'forest', camp: 'camp', parking: 'parking', food: 'coffee', restrooms: 'toilets', trails: 'scenic' };

// Settings -------------------------------------------------------------------------------------------

const LAYERS: Record<LayerKey, string> = {
  mushrooms: 'Mushrooms', berries: 'Berries', forest: 'Woods', camp: 'Camps', parking: 'Parking', food: 'Food', restrooms: 'Restrooms', trails: 'Trails',
};
const STANDARD: View = {
  theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light', mode: 'mushrooms', fill: 'shade', strength: 0.5, bestOnly: false,
  on: { mushrooms: true, berries: false, forest: true, camp: true, parking: false, food: false, restrooms: false, trails: true },
};
let trip: Trip = fromQuery(location.search);
const view: View = remembered();
view.mode = trip.mode;
if (trip.start) showGroundFor(trip.mode);

/** Show the ground a route is looking for, in place of the other kind. */
function showGroundFor(mode: api.Mode) {
  if (mode !== 'scenic') { view.on.mushrooms = mode === 'mushrooms'; view.on.berries = mode === 'berries'; }
}
function remembered(): View {
  try {
    const saved = JSON.parse(localStorage.getItem('view') ?? '{}') as Partial<View>;
    return { ...STANDARD, ...saved, on: { ...STANDARD.on, ...saved.on } };
  } catch { return { ...STANDARD, on: { ...STANDARD.on } }; }
}
function applyView() {
  localStorage.setItem('view', JSON.stringify(view));
  document.documentElement.dataset.theme = view.theme;
  document.documentElement.dataset.mode = view.mode;
  map?.look({ ...view, on: { ...view.on } });
  drawChips();
  drawLayers();
}

// Start-up -------------------------------------------------------------------------------------------

let map: MapView | null = null, meta: api.Meta, guide: GuidePanel, book: api.Guide, states: GeoJSON.FeatureCollection;
let plan: api.Plan | null = null, pending: AbortController | null = null, timer = 0, hidden = false;
const month = new Date().getMonth() + 1;
/** Where the visitor seems to be, and its guide region. Both are null when that isn't known or isn't in the US. */
let here: (api.Point & { zoom: number }) | null = null, home: string | null = null;
applyView();

/** This device's position, but only if they've already allowed it: a first visit shouldn't open with a question. */
async function device(): Promise<typeof here> {
  const allowed = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null);
  if (allowed?.state !== 'granted') return null;
  return new Promise((done) => navigator.geolocation.getCurrentPosition(
    (at) => done({ lat: at.coords.latitude, lon: at.coords.longitude, zoom: 12 }), () => done(null), { timeout: 2500, maximumAge: 600_000 }));
}
async function locate(): Promise<typeof here> {
  const [exact, rough] = await Promise.all([device().catch(() => null), api.here().catch(() => null)]);
  return exact ?? (rough && { ...rough, zoom: 10 });
}

async function begin() {
  const [facts, geography, species, badges, near] = await Promise.all([api.meta(), api.geography(), api.guide(), drawBadges(), locate()]);
  meta = facts;
  book = species;
  const regions = regionLayers(geography, species, month);
  states = regions.states;
  home = near && regionOf(states, near.lon, near.lat);
  here = home ? near : null;
  let finds = 0, warned = false;
  startNational({
    tiles: meta.tiles, home: meta.bounds,
    onFinds: () => { clearTimeout(finds); finds = window.setTimeout(() => map?.showFinds(), 250); },
    onTrouble: () => { if (!warned) toast("Close-up map detail isn't loading right now. The zoomed-out map still works."); warned = true; },
  });
  map = new MapView($('map'), { ...view }, badges, meta.bounds, regions, trip.start ? { ...trip.start, zoom: 13 } : here, insets());
  map.insets = insets;
  map.onMove = () => { drawBar(); rewelcome(); };
  map.onClick = clicked;
  map.onMenu = rightClicked;
  map.onSpot = (i) => { openPanel('plan'); actions.pickSpot(i); };
  map.onPoint = tripPointCard;
  map.onDrag = (role, i, p) => {
    if (role === 'start') setStart(p, null);
    else changeTrip(() => { if (role === 'end') trip.end = p; else trip[role][i] = p; });
  };
  map.onPin = pinCard;
  map.onLocateFail = (denied) => toast(denied ? 'Location is turned off for this site. Allow it in your browser, then reload the page to see where you are.' : "Couldn't find your location.");
  guide = new GuidePanel($('guide-panel'), species, { region: home ?? 'midwest', see: (r) => { if (phone.matches) closePanel(); seeRegion(r.id); } });
  $('coverage').textContent = `The map, the guide and route planning cover the whole United States. In ${meta.area}, routes use Foray's own detailed network of ${Math.round(meta.kilometers / 1.609).toLocaleString()} miles of walkable ways. Anywhere else, Foray reads the paths from Overture's map tiles the first time someone plans a walk there, which takes a few seconds.`;
  $('map').dataset.ready = 'true';
  void pins.load();
  if (trip.start) { openPanel('plan', false); void find(true); void loadParking(trip.start); } else { welcome(); greet(); }
}

function showSpecies(s: api.Species) {
  openPanel('guide', false);
  const region = guide.reveal(s);
  if (region) toast(`The guide doesn't list that here. Showing ${region.name}, where it's seen most.`);
}

/** A short hello on someone's first visit. Opening anything, or coming by a shared route, skips it. */
function greet() {
  if (localStorage.getItem('welcomed')) return;
  $('welcome-scene').replaceChildren(scene('welcome'));
  $('welcome-season').replaceChildren(seasonStrip(book, home, month, null, showSpecies) ?? '');
  // Lead with a walk when we know roughly where they are.
  const ready = !!here;
  document.querySelector('[data-welcome=plan]')!.classList.toggle('primary', ready);
  document.querySelector('[data-welcome=guide]')!.classList.toggle('primary', !ready);
  if (!home) document.querySelector('[data-welcome=guide]')!.textContent = 'Open the field guide';
  $('welcome').hidden = false;
}
function greeted() {
  if ($('welcome').hidden) return;
  $('welcome').hidden = true;
  localStorage.setItem('welcomed', '1');
}
// It stays while they look around the map, so a stray tap can't lose it: its close button, Escape,
// or using any of Foray's own controls puts it away. Panning and zooming the map don't.
$('welcome-close').addEventListener('click', greeted);
document.addEventListener('pointerdown', (e) => {
  const t = e.target as Element;
  if (!$('welcome').contains(t) && t.closest('button, a, input, select, summary, label') && !t.closest('.maplibregl-ctrl')) greeted();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') greeted(); });
for (const b of document.querySelectorAll<HTMLElement>('[data-welcome]'))
  b.addEventListener('click', () => { greeted(); if (b.dataset.welcome) openPanel(b.dataset.welcome as PanelName); });

const pins = new Pins({ changed: (all) => map?.showPins(all), go: (pin) => { if (phone.matches) closePanel(); map?.goTo(pin, 15); pinCard(pin); } });

/** Room the interface takes up, for framing things on the map. */
function insets() {
  const box = (id: string) => ($(id).hidden ? null : $(id).getBoundingClientRect()), open = box('panel'), bar = box('trip-bar');
  if (phone.matches) return { top: 130, right: 30, left: 30, bottom: Math.max(70, innerHeight - Math.min(open?.top ?? innerHeight, bar?.top ?? innerHeight)) + 20 };
  return { top: 90, right: 70, bottom: bar ? 90 : 40, left: Math.max(120, (open?.right ?? 72) + 45) };
}
/** Whether a point is in the area with Foray's own prebuilt network and its suggested parks. */
const covered = (p: api.Point) => p.lon > meta.bounds[0] && p.lon < meta.bounds[2] && p.lat > meta.bounds[1] && p.lat < meta.bounds[3];

// Panels: closed until something calls for one -----------------------------------------------------------

type PanelName = 'plan' | 'guide' | 'pins' | 'about';
const TITLE: Record<PanelName, string> = { plan: 'Plan a route', guide: 'Field guide', pins: 'Your pins', about: 'About Foray' };
let showing: PanelName | null = null;

function openPanel(name: PanelName, focus = true) {
  greeted();
  if (showing !== name) {
    showing = name;
    for (const key of Object.keys(TITLE)) $(`${key}-panel`).hidden = key !== name;
    $('panel-title').textContent = TITLE[name];
    $('panel-header').querySelector('.scene')?.remove();
    $('panel-header').prepend(scene(name));
    $('sheet').scrollTop = 0;
  }
  panel.hidden = false;
  greeted();
  if (name === 'plan' && hidden) setHidden(false);
  if (name === 'plan' && map && !trip.start) welcome();  // what it suggests depends on where the map is now
  if (name === 'guide' && map && map.zoom >= 4) guide.show(regionOf(states, map.center.lon, map.center.lat));
  settlePanel();
  if (focus) panel.focus({ preventScroll: true });
}
function closePanel() {
  const was = showing;
  showing = null;
  panel.hidden = true;
  picking(false);
  settlePanel();
  if (was && panel.contains(document.activeElement)) document.querySelector<HTMLElement>(`[data-panel=${was}]`)?.focus();
}
function settlePanel() {
  document.body.classList.toggle('open', !!showing);
  for (const b of document.querySelectorAll<HTMLElement>('[data-panel]')) b.setAttribute('aria-expanded', String(b.dataset.panel === showing));
  drawBar();
}
for (const b of document.querySelectorAll<HTMLElement>('[data-panel]'))
  b.addEventListener('click', () => (b.dataset.panel === showing ? closePanel() : openPanel(b.dataset.panel as PanelName)));
$('panel-close').addEventListener('click', closePanel);
/** Just the map: put the route and every panel away, without moving. */
$('home').addEventListener('click', () => {
  greeted();
  closePanel();
  map?.closeCard();
  if (trip.start && !hidden) hideRoute(); else toast('This is just the map. Search to go somewhere, or drag to look around.');
});
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $<HTMLDialogElement>('account-box').open) return;
  if (!$('layers').hidden) toggleLayers(false);
  else if (document.querySelector('.maplibregl-popup')) map?.closeCard();
  else if (showing) closePanel();
});

// Planning -------------------------------------------------------------------------------------------

const spotItems = () => [...results.querySelectorAll('.spots li')];
const actions: Actions = {
  pickRoute(index) {
    trip.route = index;
    render();
    results.querySelector<HTMLButtonElement>('.tabs [aria-pressed="true"]')?.focus();
  },
  pickSpot(index) {
    openSection('spots');
    spotItems().forEach((li, i) => li.classList.toggle('active', i === index));
    $(`spot-${index}`)?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
    map?.highlight(index, true);
  },
  hoverSpot: (index) => map?.highlight(index ?? spotItems().findIndex((li) => li.classList.contains('active'))),
  pickStop(stop) {
    setLayer(['toilets', 'drinking_water'].includes(stop.kind) ? 'restrooms' : 'food', true, true);  // so the place shows among its neighbors
    if (phone.matches) closePanel(); map?.goTo(stop, 16); thingCard({ ...stop, details: stop.details ?? {} });
  },
  pickPlace: (p) => setStart(p, p.name),
  async download(button) {
    button.disabled = true;
    try {
      const url = URL.createObjectURL(await api.gpx(asked(), trip.route));
      el('a', { href: url, download: `foray-${trip.mode}-${trip.miles}mi.gpx` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast('Downloaded. Open the file in your maps or watch app.');
    } catch { toast("The download didn't work. Try again."); }
    button.disabled = false;
  },
  async share() {
    try { await navigator.clipboard.writeText(location.href); toast('Link copied. It includes your start point.'); }
    catch { toast("Couldn't copy. Use the address bar instead."); }
  },
  clear: clearTrip,
  locate() { if (phone.matches) closePanel(); map?.fit(); },
  retry: () => void find(),
};

const asked = (): api.Request => ({ ...trip, lat: trip.start!.lat, lon: trip.start!.lon });

/** Where to send people who haven't chosen a start. The same parks score best in data/places.json. */
const GOOD_STARTS: Record<api.Mode, api.Place[]> = {
  mushrooms: [{ name: 'Fontenelle Forest', kind: 'park', lat: 41.174054, lon: -95.895974 }, { name: 'Glenn Cunningham Lake Park', kind: 'park', lat: 41.349881, lon: -96.05233 }, { name: 'Zorinsky Lake Park', kind: 'park', lat: 41.221622, lon: -96.176933 }],
  berries: [{ name: 'Chalco Hills Recreation Area', kind: 'park', lat: 41.161785, lon: -96.159084 }, { name: 'Zorinsky Lake Park', kind: 'park', lat: 41.221622, lon: -96.176933 }, { name: 'Glenn Cunningham Lake Park', kind: 'park', lat: 41.349881, lon: -96.05233 }],
  scenic: [{ name: 'Glenn Cunningham Lake Park', kind: 'park', lat: 41.349881, lon: -96.05233 }, { name: 'Chalco Hills Recreation Area', kind: 'park', lat: 41.161785, lon: -96.159084 }, { name: 'Fontenelle Forest', kind: 'park', lat: 41.174054, lon: -95.895974 }],
};

/** Whether the welcome last offered the prebuilt area's good starts, which only make sense while the map is there. */
let welcomedNear: boolean | undefined;

function welcome() {
  $<HTMLDetailsElement>('ask').open = true;
  drawTrip();
  welcomedNear = !!map && covered(map.center);
  showWelcome(results, trip.mode, GOOD_STARTS[trip.mode], actions, welcomedNear);
  if (trip.mode !== 'scenic') results.prepend(seasonStrip(book, home, month, trip.mode, showSpecies) ?? '');
}

/** After the map moves into or out of the prebuilt area, the open welcome swaps its suggestions for the hint, or back. */
function rewelcome() {
  if (showing === 'plan' && !panel.hidden && !trip.start && !plan && map && covered(map.center) !== welcomedNear) welcome();
}

function render(fit = true) {
  if (!plan) return;
  trip.route = Math.min(trip.route, plan.routes.length - 1);
  showPlan(results, plan, trip.route, actions);
  drawBar();
  map?.showTrip(trip, plan, { hidden, fit });
  history.replaceState(null, '', location.pathname + toQuery(trip));
}

async function find(fit = true) {
  if (!trip.start) return;
  pending?.abort();
  const mine = (pending = new AbortController()), moved = map?.moved;
  results.setAttribute('aria-busy', 'true');
  showWaiting(results, !covered(trip.start!));
  try {
    const answer = await api.plan(asked(), mine.signal);
    if (mine.signal.aborted) return;
    if (!plan) $<HTMLDetailsElement>('ask').open = false;  // the answer matters more than the question now
    plan = answer;
    render(fit && map?.moved === moved);  // don't pull the map back from someone who has gone to look elsewhere
    // On a phone the form fills the sheet, so bring the answer up into view.
    if (fit && phone.matches && showing === 'plan') results.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth' });
  } catch (error) {
    if (mine.signal.aborted) return;
    plan = null;
    $<HTMLDetailsElement>('ask').open = true;
    map?.showTrip(trip, null, { hidden });
    drawBar();
    showProblem(results, error instanceof api.Problem ? error : new api.Problem('server', 'Something went wrong while planning that route.'), actions);
  }
  results.setAttribute('aria-busy', 'false');
}

/** Change what was asked for, then plan again. */
function changeTrip(change: () => void, options: { delay?: number; fit?: boolean } = {}) {
  change();
  trip.route = 0;
  hidden = false;
  drawTrip();
  clearTimeout(timer);
  if (trip.start) timer = window.setTimeout(() => void find(options.fit ?? false), options.delay ?? 0);
}

function setStart(p: api.Point, label: string | null) {
  picking(false);
  map?.closeCard();
  if (hidden) { trip = { ...newTrip(), mode: trip.mode, miles: trip.miles, avoidBare: trip.avoidBare }; plan = null; hidden = false; }  // a new route, not a change to the one put away
  openPanel('plan', false);
  changeTrip(() => { trip.start = { lat: p.lat, lon: p.lon, label }; }, { fit: true });
  void loadParking(p);
}

function clearTrip() {
  const was = trip, wasPlan = plan;
  pending?.abort();
  clearTimeout(timer);
  trip = { ...newTrip(), mode: trip.mode, miles: trip.miles, avoidBare: trip.avoidBare };
  plan = null;
  hidden = false;
  results.setAttribute('aria-busy', 'false');
  map?.closeCard();
  map?.showTrip(trip, null);
  history.replaceState(null, '', location.pathname);
  welcome();
  drawBar();
  toast('Route cleared.', { label: 'Undo', run: () => { trip = was; plan = wasPlan; drawTrip(); void loadParking(trip.start!); if (plan) render(false); else void find(false); } });
}

function setHidden(value: boolean) {
  hidden = value;
  map?.showTrip(trip, plan, { hidden });
  drawBar();
}
function hideRoute() {
  setHidden(true);
  toast('Route put away. Open Plan to bring it back.', { label: 'Undo', run: () => setHidden(false) });
}

/** A one-line summary of the route, for whenever it's on the map and the panel isn't showing it. */
function drawBar() {
  const bar = $('trip-bar'), route = plan?.routes[trip.route];
  bar.hidden = !route || hidden || showing === 'plan' || !map?.showsRoute;
  document.querySelector('[data-panel=plan]')!.classList.toggle('kept', !!trip.start && bar.hidden && showing !== 'plan');
  if (!route || !plan || bar.hidden) return;
  bar.replaceChildren(
    el('button', { type: 'button', class: 'summary', click: () => openPanel('plan') }, el('strong', {}, routeTitle(plan.mode, route)), el('small', {}, 'Show details')),
    action('hide', 'Hide', hideRoute), action('close', 'Clear', clearTrip));
}

// The form -------------------------------------------------------------------------------------------

const startName = () => trip.start?.label ?? (trip.start ? 'Chosen spot on the map' : '');

/** Make the form match the trip. */
function drawTrip() {
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name=mode]')) radio.checked = radio.value === trip.mode;
  place.value = startName();
  $('place-hint').textContent = trip.start ? 'Drag the Start marker, or right-click the map, to move it.' : 'Search, pick a suggestion below, or press the pin button and click the map.';
  if (!trip.start) $('parking').hidden = true;
  slider.value = String(trip.miles);
  const text = `${slider.value} ${slider.value === '1' ? 'mile' : 'miles'}`;
  $('miles-out').textContent = text;
  slider.setAttribute('aria-valuetext', text);
  $('ask-text').textContent = trip.start ? `${text} from ${startName()}` : 'Your walk';
  slider.style.setProperty('--fill', `${((trip.miles - 1) / 9) * 100}%`);
  $<HTMLInputElement>('avoid-bare').checked = trip.avoidBare;

  const row = (role: Exclude<Role, 'start'>, name: IconName, text: string, i: number) => el('li', {}, icon(name), el('span', {}, text),
    el('button', { type: 'button', class: 'plain', 'aria-label': `Remove: ${text}`, click: () => removePoint(role, i) }, icon('close')));
  const rows = [...trip.through.map((_, i) => row('through', 'through', `Pass through point ${i + 1}`, i)), ...(trip.end ? [row('end', 'flag', 'End somewhere else', 0)] : []),
    ...trip.avoid.map((_, i) => row('avoid', 'avoid', `Avoid area ${i + 1}`, i))];
  $('points').replaceChildren(...rows);
  $('shape-note').textContent = rows.length ? `${rows.length} added` : trip.avoidBare ? 'Sidewalks only' : '';
  $('shape-hint').textContent = rows.length ? 'Drag any marker to move it. Foray picks the shortest order.'
    : 'Right-click the map, or press and hold, to pass through a place, end somewhere else or avoid an area.';
}

function removePoint(role: Role, i: number) {
  map?.closeCard();
  changeTrip(() => { if (role === 'end') trip.end = null; else if (role !== 'start') trip[role].splice(i, 1); });
}

for (const radio of document.querySelectorAll<HTMLInputElement>('input[name=mode]'))
  radio.addEventListener('change', () => {
    trip.mode = view.mode = radio.value as api.Mode;
    showGroundFor(trip.mode);
    applyView();
    if (trip.start) changeTrip(() => {}, { fit: true }); else welcome();
  });
slider.addEventListener('input', () => changeTrip(() => { trip.miles = Number(slider.value); }, { delay: 300, fit: true }));
$('avoid-bare').addEventListener('change', (e) => changeTrip(() => { trip.avoidBare = (e.target as HTMLInputElement).checked; }));
$('plan-form').addEventListener('submit', (e) => e.preventDefault());

function picking(on: boolean) {
  $('pick').setAttribute('aria-pressed', String(on));
  document.body.classList.toggle('picking', on);
  if (on) { toast('Click the map where you want to start.'); if (phone.matches) closePanelForPicking(); }
}
function closePanelForPicking() { closePanel(); $('pick').setAttribute('aria-pressed', 'true'); document.body.classList.add('picking'); }
const isPicking = () => document.body.classList.contains('picking');
$('pick').addEventListener('click', () => picking(!isPicking()));

$('locate').addEventListener('click', () => {
  const fail = (text: string) => { place.value = startName(); toast(`${text} Search or choose a spot on the map instead.`); };
  if (!navigator.geolocation) return fail("This browser can't share your location.");
  place.value = 'Finding you…';
  navigator.geolocation.getCurrentPosition(
    (at) => { place.value = startName(); setStart({ lat: at.coords.latitude, lon: at.coords.longitude }, 'My location'); },
    (error) => fail(error.code === error.PERMISSION_DENIED ? 'Location is turned off for this site.' : "Couldn't find your location."),
    { timeout: 10_000, maximumAge: 60_000 });
});
placeSearch(place, $('matches'), { local: () => true, pick: (p) => setStart(p, p.name), restore: startName });

let parkingFor = 0;
async function loadParking(p: api.Point) {
  const mine = ++parkingFor, box = $('parking');
  try {
    const options = await api.parking(p);
    if (mine !== parkingFor || !trip.start) return;
    showParking($('parking-list'), options, (lot) => setStart(lot, lot.kind === 'street' ? `Near ${lot.name}` : lot.name));
    box.hidden = false;
  } catch { box.hidden = true; }
}

// The search bar, chips and layers --------------------------------------------------------------------------

const searchBox = $<HTMLInputElement>('find');
placeSearch(searchBox, $('find-matches'), { local: () => !!map && covered(map.center), pick: (p) => {
  $('find-clear').hidden = false;
  greeted();
  map?.goTo(p, p.kind === 'town' || /national (park|forest|grassland)|wilderness/i.test(p.name ?? '') ? 11 : 14);
  placeCard(p);
}, guide: { find: (text) => (book ? findSpecies(book, text) : []), pick: (s) => {
  $('find-clear').hidden = false;
  map?.closeCard();
  showSpecies(s);
} } });
searchBox.addEventListener('input', () => { $('find-clear').hidden = !searchBox.value; });
$('find-clear').addEventListener('click', () => { searchBox.value = ''; $('find-clear').hidden = true; map?.closeCard(); searchBox.focus(); });
$('search').addEventListener('submit', (e) => e.preventDefault());

function setLayer(key: LayerKey, on: boolean, quiet = false) {
  view.on[key] = on;
  applyView();
  if (quiet) return;
  const needs: Partial<Record<LayerKey, number>> = { parking: 13, food: 14, restrooms: 13, mushrooms: 9, berries: 9 };
  if (on && map && map.zoom < (needs[key] ?? 0)) toast(`Zoom in to see ${LAYERS[key].toLowerCase()}.`);
}
function drawChips() {
  const focused = (document.activeElement as HTMLElement | null)?.dataset.chip;
  $('chips').replaceChildren(...(Object.keys(LAYERS) as LayerKey[]).filter((k) => k !== 'trails').map((key) =>
    el('button', { type: 'button', 'data-chip': key, 'aria-pressed': String(view.on[key]), click: () => setLayer(key, !view.on[key]) }, art(LAYER_ART[key]), LAYERS[key])));
  if (focused) document.querySelector<HTMLElement>(`[data-chip=${focused}]`)?.focus();
}
function drawLayers() {
  const focused = document.activeElement?.id, dark = view.theme === 'dark';
  const pick = (name: string, value: string, text: string, on: boolean, run: () => void) => el('label', {}, el('input', { type: 'radio', name, value, id: `${name}-${value}`, ...(on && { checked: '' }), change: run }), el('span', {}, text));
  const check = (id: string, text: string, on: boolean, run: (v: boolean) => void) => el('label', { class: 'check' }, el('input', { type: 'checkbox', id, ...(on && { checked: '' }), change: (e) => run((e.target as HTMLInputElement).checked) }), text);
  const strength = el('input', { type: 'range', id: 'strength', min: '0.2', max: '1', step: '0.1', value: String(view.strength), input: () => {
    view.strength = Number(strength.value);
    strength.style.setProperty('--fill', `${((view.strength - 0.2) / 0.8) * 100}%`);
    localStorage.setItem('view', JSON.stringify(view));
    map?.look({ ...view, on: { ...view.on } });
  } });
  strength.style.setProperty('--fill', `${((view.strength - 0.2) / 0.8) * 100}%`);
  const key = (ground: 'mushrooms' | 'berries', best: string, fair: string) => view.on[ground] && el('li', { class: `${ground} ${view.fill}` }, el('b', {}, LAYERS[ground]),
    el('span', {}, el('i'), best), !view.bestOnly && el('span', { class: 'fair' }, el('i'), fair));
  const row = (name: string, ...items: HTMLElement[]) => el('fieldset', {}, el('legend', {}, name), el('div', { class: 'pair' }, ...items));
  $('layers').replaceChildren(
    el('h3', {}, 'On the map'), el('div', { class: 'layer-list' }, ...(Object.keys(LAYERS) as LayerKey[]).map((k) => check(`layer-${k}`, LAYERS[k], view.on[k], (v) => setLayer(k, v)))),
    el('h3', {}, 'Highlighting'),
    row('Style', pick('fill', 'shade', 'Shaded', view.fill === 'shade', () => { view.fill = 'shade'; applyView(); }), pick('fill', 'hatch', 'Hatched', view.fill === 'hatch', () => { view.fill = 'hatch'; applyView(); })),
    el('label', { class: 'strength' }, 'Strength', strength),
    check('best-only', 'Best ground only', view.bestOnly, (v) => { view.bestOnly = v; applyView(); }),
    el('ul', { class: 'key' }, key('mushrooms', 'Woods near water', 'Drier woods'), key('berries', 'Wood edge with shrubs', 'Wood edge with grass')),
    el('h3', {}, 'Appearance'),
    row('Theme', pick('theme', 'light', 'Light', !dark, () => { view.theme = 'light'; applyView(); }), pick('theme', 'dark', 'Dark', dark, () => { view.theme = 'dark'; applyView(); })));
  if (focused && $('layers').querySelector(`#${CSS.escape(focused)}`)) $(focused).focus();
}
function toggleLayers(open = $('layers').hidden) {
  $('layers').hidden = !open;
  $('layers-button').setAttribute('aria-expanded', String(open));
}
$('layers-button').addEventListener('click', () => toggleLayers());
addEventListener('pointerdown', (e) => { if (!$('layers').hidden && !(e.target as HTMLElement).closest('.layers')) toggleLayers(false); });

// Cards ---------------------------------------------------------------------------------------------

/** What can be done with a place, trimmed to what makes sense there. */
function placeActions(p: api.Point, label: string | null, kind = 'spot') {
  const button = (name: IconName, text: string, run: () => void, main = false) => action(name, text, run, main ? { class: 'primary' } : {});
  return el('div', { class: 'actions' },
    button('route', 'Start here', () => setStart(p, label), true),
    trip.start && !hidden && trip.through.length < MOST_POINTS && button('through', 'Pass through', () => addPoint('through', p)),
    button('pin', 'Save pin', () => newPin(p, label ?? '', kind)),
    !trip.start && button('book', 'What grows here', () => whatGrows(p)));
}

function thingCard(t: Thing) {
  const d = t.details, forage = t.kind === 'mushrooms' || t.kind === 'berries', kind = KIND_NAME[t.kind] ?? 'Place';
  map?.card(t, el('div', {},
    el('h3', {}, (forage ? null : t.name) ?? kind),
    el('p', { class: 'kind' }, forage ? (t.name ? `In ${t.name}` : 'Public land') : t.name ? (d.category ?? kind) : ''),
    d.note && el('p', {}, forage ? `${d.note}. Likely ground, not a confirmed find.` : d.note), d.address && el('p', {}, d.address),
    (d.style || d.fee || d.access) && el('p', {}, [d.style, d.fee, d.access].filter(Boolean).join('. ')), contact(d),
    ['coffee', 'food', 'treats', 'groceries'].includes(t.kind) && el('p', { class: 'hint' }, "The data has no opening hours, so check before you go."),
    forage && el('p', {}, el('button', { type: 'button', class: 'link', click: () => whatGrows(t, t.kind as api.Species['group']) }, `See ${t.kind} of this region`)),
    placeActions(t, t.name ?? (forage ? null : kind), { mushrooms: 'mushroom', berries: 'berry', camp: 'camp', parking: 'parking' }[t.kind] ?? 'spot')));
}

function placeCard(p: api.Place) {
  const region = book.regions.find((r) => r.id === regionOf(states, p.lon, p.lat));
  map?.card(p, el('div', {}, el('h3', {}, p.name ?? 'Place'), region && el('p', { class: 'kind' }, region.name),
    placeActions(p, p.name)), 4);
}

function pinCard(pin: api.Pin) {
  map?.card(pin, el('div', {}, el('h3', {}, pin.name), pin.note && el('p', { class: 'pin-note' }, pin.note),
    el('div', { class: 'actions' }, action('route', 'Start here', () => setStart(pin, pin.name), { class: 'primary' }),
      trip.start && !hidden && trip.through.length < MOST_POINTS && action('through', 'Pass through', () => addPoint('through', pin)),
      action('edit', 'Edit', () => { const close = map!.card(pin, pinForm(pin, async (f) => { await pins.change(pin.id, f); close(); }, () => close()), 44); }),
      action('close', 'Remove', () => { map?.closeCard(); void pins.remove(pin); }))), 44);
}

function newPin(p: api.Point, name = '', kind = 'spot') {
  const close = map!.card(p, pinForm({ lat: p.lat, lon: p.lon, name, note: '', kind }, async (f) => { await pins.add(f); close(); }, () => close()), 6);
}

function tripPointCard(role: Role, i: number) {
  const p = role === 'end' ? trip.end! : role === 'start' ? trip.start! : trip[role][i];
  const title = { start: 'Start', through: `Pass-through point ${i + 1}`, end: 'End point', avoid: 'Area to avoid' }[role];
  map?.card(p, el('div', {}, el('h3', {}, title), el('p', { class: 'hint' }, 'Drag it to move it.'), el('div', { class: 'actions' }, action('close', 'Remove', () => removePoint(role, i)))));
}

// Clicks and right-clicks ----------------------------------------------------------------------------------

function clicked(p: api.Point, thing: Thing | null, region: string | null) {
  if (isPicking()) return setStart(p, null);
  if (thing) return thingCard(thing);
  if (region) return showGuide(region);
  map?.closeCard();
}

function addPoint(role: 'through' | 'avoid' | 'end', p: api.Point) {
  const { lat, lon } = p;
  map?.closeCard();
  openPanel('plan', false);
  $<HTMLDetailsElement>('ask').open = true;
  $<HTMLDetailsElement>('shape').open = true;
  changeTrip(() => { if (role === 'end') trip.end = { lat, lon }; else trip[role].push({ lat, lon }); });
}

function rightClicked(p: api.Point, at: { x: number; y: number }) {
  map?.closeCard();
  const full = (points: api.Point[]) => points.length >= MOST_POINTS, active = !!trip.start && !hidden;
  openMenu(at, `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`, [
    [{ icon: 'route', text: active ? 'Move the start here' : 'Start a route here', run: () => setStart(p, null) },
      active && { icon: 'through', text: 'Pass through here', run: () => addPoint('through', p), off: full(trip.through) },
      active && { icon: 'flag', text: 'End here', run: () => addPoint('end', p) },
      active && { icon: 'avoid', text: 'Avoid this area', run: () => addPoint('avoid', p), off: full(trip.avoid) }],
    [{ icon: 'pin', text: 'Save a pin', run: () => newPin(p) },
      { icon: 'parking', text: 'Find parking near here', run: () => void parkingCard(p) },
      { icon: 'book', text: 'What grows here?', run: () => whatGrows(p) }],
    [{ icon: 'copy', text: 'Copy coordinates', run: () => void navigator.clipboard.writeText(`${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`).then(() => toast('Coordinates copied.'), () => toast("Couldn't copy the coordinates.")) },
      active && { icon: 'close', text: 'Clear route', run: clearTrip }],
  ], active ? undefined : 'Start a route to add stops, an end or areas to avoid.');
}

async function parkingCard(p: api.Point) {
  const body = el('div', { class: 'parking-options' }, el('p', { class: 'hint' }, 'Looking…'));
  map?.card(p, el('div', {}, el('h3', {}, 'Parking near here'), el('p', { class: 'hint' }, 'Choose one to start your route there.'), body), 4);
  try { showParking(body, await api.parking(p), (lot) => setStart(lot, lot.kind === 'street' ? `Near ${lot.name}` : lot.name)); }
  catch (error) { body.replaceChildren(el('p', {}, (error as Error).message)); }
}

function showGuide(region: string | null, group?: api.Species['group']) {
  openPanel('guide');
  guide.show(region, group);
}
function whatGrows(p: api.Point, group?: api.Species['group']) {
  const region = regionOf(states, p.lon, p.lat);
  if (!region) return toast("The guide covers the United States, and that spot is outside it.");
  map?.closeCard();
  showGuide(region, group);
}

const VIEWS: Record<string, [[number, number], [number, number]]> = { alaska: [[-168, 54], [-130, 71]], hawaii: [[-160.5, 18.8], [-154.6, 22.4]] };
function seeRegion(id: string) {
  const box: [[number, number], [number, number]] = [[180, 90], [-180, -90]];
  const visit = (c: unknown): void => {
    if (typeof (c as number[])[0] !== 'number') return (c as unknown[]).forEach(visit);
    const [x, y] = c as number[];
    box[0] = [Math.min(box[0][0], x), Math.min(box[0][1], y)];
    box[1] = [Math.max(box[1][0], x), Math.max(box[1][1], y)];
  };
  for (const f of states.features) if (f.properties?.region === id) visit((f.geometry as GeoJSON.Polygon).coordinates);
  map?.fitTo(VIEWS[id] ?? box, 7);
}

new ResizeObserver(() => map?.resize()).observe($('map'));
addEventListener('resize', closeMenu);
drawTrip();
begin().catch((error) => {
  console.warn(error);
  document.body.append(el('div', { class: 'broken', role: 'alert' }, el('h2', {}, "Foray can't load right now"),
    el('p', {}, error instanceof api.Problem ? error.message : "Your browser may not support the map, or the connection dropped."), el('button', { type: 'button', class: 'primary', click: () => location.reload() }, 'Try again')));
});
