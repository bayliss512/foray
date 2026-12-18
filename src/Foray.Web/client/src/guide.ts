import type { Geography, Guide, Region, Species } from './api';
import { el } from './dom';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const USE: Record<Species['use'], string> = { eaten: 'Often eaten', caution: 'Eaten with care', inedible: 'Not eaten', poisonous: 'Poisonous', deadly: 'Can be deadly' };
const GROUP: Record<Species['group'], [tab: string, counted: string]> = { mushrooms: ['Mushrooms', 'mushrooms'], berries: ['Berries', 'berries and fruits'], plants: ['Nuts and greens', 'nuts and greens'] };
const COLOR: Record<string, string> = {
  northeast: '#4f86c6', southeast: '#d98032', midwest: '#5fa55a', plains: '#d9b53a', texoma: '#8f9a3a', rockies: '#9a6fb8', southwest: '#cf5f4b', northwest: '#2f9c95', california: '#c9699a', alaska: '#7a8fa6', hawaii: '#b8862f',
};
/** Where each region's name sits on the zoomed-out map. */
const LABEL_AT: Record<string, [number, number]> = {
  northeast: [-74.6, 43.1], southeast: [-84.6, 33.6], midwest: [-89.4, 41.9], plains: [-99.5, 41.6], texoma: [-98.6, 31.6], rockies: [-111.8, 42.4], southwest: [-110.6, 34.4], northwest: [-120.6, 45.4], california: [-119.6, 36.6], alaska: [-152.5, 64.4], hawaii: [-157.2, 21.6],
};

const sought = (s: Species) => s.use === 'eaten' || s.use === 'caution';
const inSeason = (s: Species, region: string, month: number) => !!s.regions[region]?.months.includes(month);

/** Words with accents, punctuation and plural endings evened out, so "lions mane" finds "Lion's mane". */
const words = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f'’ʻ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  .map((w) => w.replace(/(?<=..)s$/, '').replace(/(?<=...)(ie?|y)$/, ''));

/** Guide entries whose common or scientific name has these words. "Sure" ones match whole words, not just the start of one. */
export function findSpecies(guide: Guide, query: string): { species: Species; sure: boolean }[] {
  let asked = words(query);
  if (asked.length > 1 && asked.at(-1) === 'mushroom') asked = asked.slice(0, -1);
  if (!asked.length) return [];
  const part = ` ${asked.join(' ')}`, whole = `${part} `;
  return guide.species.flatMap((species) => {
    const text = [species.name, species.latin, species.photo.shows].map((n) => ` ${words(n).join(' ')} `);
    if (!text.some((t) => t.includes(part))) return [];
    const rank = text[0].startsWith(whole) ? 0 : text.some((t) => t.includes(whole)) ? 1 : 2;
    return [{ species, sure: rank < 2, rank }];
  }).sort((a, b) => a.rank - b.rank).map(({ species, sure }) => ({ species, sure }));
}

/** A few things worth looking for this month, or when the next one starts. Poisonous species are never put forward. */
export function seasonPicks(guide: Guide, region: string, month: number, group: Species['group'] | null = null): { now: Species[]; next: { species: Species; month: number } | null } {
  const harmless = guide.species.filter((s) => s.regions[region] && (!group || s.group === group) && s.use !== 'poisonous' && s.use !== 'deadly')
    .sort((a, b) => b.regions[region].seen - a.regions[region].seen);
  const here = harmless.filter((s) => inSeason(s, region, month)), wanted = here.filter(sought);
  // One of each kind comes before a second of any, and something people eat before something they only admire.
  const varied = (['mushrooms', 'berries', 'plants'] as const).flatMap((g) => wanted.filter((s) => s.group === g).map((species, rank) => ({ species, rank })))
    .sort((a, b) => a.rank - b.rank).map((x) => x.species);
  const now = [...varied, ...here.filter((s) => !sought(s))].slice(0, 3);
  if (now.length) return { now, next: null };
  for (let ahead = 1; ahead < 12; ahead++) {
    const then = ((month - 1 + ahead) % 12) + 1, species = harmless.find((s) => sought(s) && inSeason(s, region, then));
    if (species) return { now, next: { species, month: then } };
  }
  return { now, next: null };
}

/** The same guide with one region, the whole country: a month counts when at least half the regions have it then. */
export function nationwide(guide: Guide): Guide {
  const species = guide.species.map((s) => {
    const all = Object.values(s.regions);
    const months = MONTHS.map((_, i) => i + 1).filter((m) => all.filter((r) => r.months.includes(m)).length * 2 >= guide.regions.length);
    return { ...s, regions: { us: { seen: all.reduce((sum, r) => sum + r.seen, 0), months } } };
  });
  return { regions: [{ id: 'us', name: 'United States', states: [] }], species };
}

/** The picks with a photo each. Choosing one opens its guide entry, warnings included. No region means the whole country. */
export function seasonStrip(full: Guide, at: string | null, month: number, group: Species['group'] | null, pick: (s: Species) => void): HTMLElement | null {
  const guide = at ? full : nationwide(full), region = at ?? 'us', original = (s: Species) => full.species.find((o) => o.id === s.id)!;
  const { now, next } = seasonPicks(guide, region, month, group), place = guide.regions.find((r) => r.id === region)!.name, what = group ? GROUP[group][1] : 'finds';
  if (!now.length) return next && el('p', { class: 'season quiet' }, `Few ${what} are in season in the ${place} in ${MONTHS[month - 1]}. Next up: ${next.species.name.toLowerCase()}, from ${MONTHS[next.month - 1]}.`);
  return el('div', { class: 'season' }, el('h3', {}, `In season now, in ${MONTHS[month - 1]}`),
    el('div', {}, ...now.map((s) => el('button', { type: 'button', click: () => pick(original(s)) },
      el('img', { src: `/map/photos/${s.id}-small.webp`, alt: '', width: '48', height: '48', decoding: 'async' }), el('span', {}, el('strong', {}, s.name), el('small', { class: `use ${s.use}` }, USE[s.use]))))),
    el('p', { class: 'hint' }, `Across the ${place}. Never eat anything you can't identify with certainty.`));
}

/** State outlines and region names for the map, colored and captioned from the guide. */
export function regionLayers(geo: Geography, guide: Guide, month: number) {
  const of = new Map(guide.regions.flatMap((r) => r.states.map((s) => [s, r.id])));
  const states = { ...geo.states, features: geo.states.features.map((f) => ({ ...f, properties: { ...f.properties, region: of.get(f.properties.code) ?? '', color: COLOR[of.get(f.properties.code) ?? ''] ?? '#999999' } })) };
  const at = (lon: number, lat: number, properties: object): GeoJSON.Feature => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [lon, lat] } });
  const regions = guide.regions.map((r) => {
    const count = guide.species.filter((s) => s.group === 'mushrooms' && inSeason(s, r.id, month)).length;
    return at(...LABEL_AT[r.id], { name: r.name.replace('ʻ', ''), note: `${count || 'No'} ${count === 1 ? 'mushroom' : 'mushrooms'} in season` });
  });
  return {
    states: states as GeoJSON.FeatureCollection, regions: { type: 'FeatureCollection', features: regions } as GeoJSON.FeatureCollection,
    towns: { type: 'FeatureCollection', features: geo.towns.map(([name, lon, lat, zoom]) => at(lon, lat, { name, zoom })) } as GeoJSON.FeatureCollection,
  };
}

/** Which region a point is in, from the state outlines. */
export function regionOf(states: GeoJSON.FeatureCollection, lon: number, lat: number): string | null {
  const within = (ring: number[][]) => ring.reduce((inside, [x, y], i) => {
    const [px, py] = ring[(i || ring.length) - 1];
    return (y > lat) !== (py > lat) && lon < ((px - x) * (lat - y)) / (py - y) + x ? !inside : inside;
  }, false);
  for (const f of states.features) {
    const g = f.geometry, shapes = g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : [];
    if (shapes.some((rings) => rings.reduce((inside, ring) => (within(ring) ? !inside : inside), false))) return f.properties?.region || null;
  }
  return null;
}

/** The regional guide. A row says what and when; opening it says where, how to recognize it, what it's mistaken for and how it's cooked. */
export class GuidePanel {
  private region: string;
  private group: Species['group'] = 'mushrooms';
  private now = false;
  private open = '';
  readonly month = new Date().getMonth() + 1;

  constructor(private into: HTMLElement, private guide: Guide, private options: { region: string; see(region: Region): void }) {
    this.region = options.region;
    this.draw();
  }

  show(region: string | null, group?: Species['group']) {
    if (region) this.region = region;
    if (group) this.group = group;
    this.draw();
  }

  /** Open one entry. If it isn't listed in this region, go to where it's seen most and return that region. */
  reveal(s: Species): Region | null {
    const moved = !s.regions[this.region];
    if (moved) this.region = Object.entries(s.regions).sort(([, a], [, b]) => b.seen - a.seen)[0][0];
    this.group = s.group;
    this.now = false;
    this.open = s.id;
    this.draw();
    const entry = this.into.querySelector<HTMLElement>('.species details[open]')!;
    entry.scrollIntoView({ block: 'start' });
    entry.querySelector('summary')!.focus({ preventScroll: true });
    return moved ? this.guide.regions.find((r) => r.id === this.region)! : null;
  }

  private draw() {
    const { region, group, month } = this, name = this.guide.regions.find((r) => r.id === region)!;
    const here = this.guide.species.filter((s) => s.group === group && s.regions[region]);
    const listed = here.filter((s) => !this.now || inSeason(s, region, month))
      .sort((a, b) => Number(inSeason(b, region, month)) - Number(inSeason(a, region, month)) || Number(sought(b)) - Number(sought(a)) || b.regions[region].seen - a.regions[region].seen);
    const choose = el('select', { id: 'region', change: () => this.show(choose.value) }, ...this.guide.regions.map((r) => el('option', { value: r.id, ...(r.id === region && { selected: '' }) }, r.name)));
    const tab = (g: Species['group']) => el('button', { type: 'button', 'aria-pressed': String(g === group), click: () => { this.show(null, g); this.into.querySelector<HTMLElement>(`[data-tab=${g}]`)?.focus(); }, 'data-tab': g }, GROUP[g][0]);
    const only = el('input', { type: 'checkbox', change: () => { this.now = only.checked; this.draw(); this.into.querySelector<HTMLElement>('#in-season')?.focus(); }, id: 'in-season', ...(this.now && { checked: '' }) });
    this.into.replaceChildren(
      el('div', { class: 'guide-head' },
        el('div', { class: 'region-row' }, el('label', { for: 'region', class: 'sr' }, 'Region'), choose, el('button', { type: 'button', class: 'small-button', click: () => this.options.see(name) }, 'Show on map')),
        el('p', { class: 'hint' }, name.states.join(', ')),
        el('div', { class: 'tabs', role: 'group', 'aria-label': 'Kind' }, tab('mushrooms'), tab('berries'), tab('plants')),
        el('label', { class: 'check' }, only, `Only what's in season in ${MONTHS[month - 1]}`)),
      el('p', { class: 'warning' }, el('strong', {}, 'This guide is not enough to identify anything. '), "It tells you what to learn. Confirm every find with a regional field guide or an expert, and never eat anything you can't identify with certainty."),
      listed.length ? el('ol', { class: 'species' }, ...listed.map((s) => this.row(s)))
        : el('p', { class: 'empty' }, `Nothing in this guide is usually found here in ${MONTHS[month - 1]}. Clear the box above to see the whole year.`),
      el('p', { class: 'hint' }, `${here.length} common ${GROUP[group][1]} here, with the poisonous ones people confuse them with. Those in season and worth looking for come first, then the most often seen. Seasons are the months with the most iNaturalist sightings, so people's habits shape them too.${group === 'plants' ? ' Greens are often seen for longer than they are good to pick. The map marks ground for mushrooms and berries only.' : ''}`),
      el('p', { class: 'hint' }, "This guide isn't from Overture Maps, which has no species. Regions and months come from iNaturalist, and the descriptions were written with AI help."));
  }

  private row(s: Species) {
    const { seen, months } = s.regions[this.region], current = months.includes(this.month);
    const strip = el('span', { class: 'year', role: 'img', 'aria-label': `In season: ${spans(months)}` },
      ...MONTHS.map((m, i) => el('i', { class: `${months.includes(i + 1) ? 'on' : ''}${i + 1 === this.month ? ' now' : ''}`, title: m }, m[0])));
    // The large photo is fetched only when its entry opens. Browsers load even "lazy" images inside closed entries.
    const photo = el('img', { alt: `${s.photo.shows}, one example`, width: String(s.photo.width), height: String(s.photo.height), decoding: 'async' });
    const details = el('details', { ...(this.open === s.id && { open: '' }), toggle: () => {
      if (!details.isConnected) return;  // the list was redrawn before this event arrived
      if (!details.open) { if (this.open === s.id) this.open = ''; return; }
      this.open = s.id;
      photo.src = `/map/photos/${s.id}.webp`;
      for (const other of this.into.querySelectorAll('details[open]')) if (other !== details) (other as HTMLDetailsElement).open = false;
    } },
      el('summary', {},
        el('img', { class: `thumb ${s.use}`, src: `/map/photos/${s.id}-small.webp`, alt: '', width: '58', height: '58', loading: 'lazy', decoding: 'async' }),
        el('span', { class: 'what' }, el('strong', {}, s.name), el('em', {}, s.latin), strip),
        el('span', { class: `use ${s.use}` }, USE[s.use])),
      el('figure', {},
        photo,
        el('figcaption', {}, el('em', {}, s.photo.shows), s.photo.unconfirmed && ', as identified by its photographer', '. One example: color and shape vary with age and weather, so a photo is not enough to identify a find. ',
          el('a', { href: s.photo.source, target: '_blank', rel: 'noopener noreferrer' }, `Photo: ${s.photo.by}`), ', public domain.')),
      el('dl', {},
        el('dt', {}, 'When'), el('dd', {}, `${spans(months)}${current ? ', so now' : ''}`),
        el('dt', {}, 'Where'), el('dd', {}, s.habitat),
        el('dt', {}, 'Look for'), el('dd', {}, s.look),
        el('dt', {}, 'Confused with'), el('dd', {}, s.confused),
        s.cooking && el('dt', {}, s.group === 'mushrooms' ? 'Cooking' : 'Eating'), s.cooking && el('dd', {}, s.cooking),
        el('dt', {}, 'Origin'), el('dd', {}, s.introduced ? 'Introduced, not native' : 'Native'),
        el('dt', {}, 'Sightings'), el('dd', {}, `${seen.toLocaleString()} in this region. `, el('a', { href: s.photos, target: '_blank', rel: 'noopener noreferrer' }, 'More photos on iNaturalist'))));
    return el('li', {}, details);
  }
}

/** Months as ranges, joining December to January: "October to February". */
export function spans(months: number[]): string {
  if (months.length === 12) return 'All year';
  const on = new Set(months), starts = months.filter((m) => !on.has(m === 1 ? 12 : m - 1));
  return starts.map((m) => {
    let end = m;
    while (on.has((end % 12) + 1)) end = (end % 12) + 1;
    return end === m ? MONTHS[m - 1] : `${MONTHS[m - 1]} to ${MONTHS[end - 1]}`;
  }).join(', ');
}
