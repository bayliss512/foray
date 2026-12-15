import { addProtocol, AttributionControl, GeoJSONSource, LngLatBounds, Map as GlMap, Marker, NavigationControl, ScaleControl, setWorkerUrl } from 'maplibre-gl';
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { Protocol } from 'pmtiles';
import type { Mode, Plan, Point } from './api';

setWorkerUrl(workerUrl);
addProtocol('pmtiles', new Protocol().tile);

export type Theme = 'light' | 'dark';

const PALETTE = {
  light: {
    land: '#f3eddd', forest: '#c9d5ac', shrub: '#e0e2c2', grass: '#e0e2c2', crop: '#f0e7cb', urban: '#ece5d6', wetland: '#c5d8cb',
    park: '#b7cb98', protected: '#a9c28c', golf: '#d5ddb8', school: '#e9dfcd', cemetery: '#dcdcc4',
    water: '#a5c6cc', waterLine: '#86b0b8', building: '#ddd3be', road: '#fffdf6', roadEdge: '#d6cab0', rail: '#c2b69d',
    path: '#8a6f45', text: '#3b3a2c', textSoft: '#6a654f', waterText: '#2f6470', parkText: '#3f5a2e', halo: '#f7f2e5',
  },
  dark: {
    land: '#1d221c', forest: '#263524', shrub: '#252d21', grass: '#252d21', crop: '#23271e', urban: '#20241f', wetland: '#21342f',
    park: '#2b4029', protected: '#2f472c', golf: '#2a3825', school: '#262720', cemetery: '#282b24',
    water: '#1c3a42', waterLine: '#2c535d', building: '#2b2f28', road: '#3a3f36', roadEdge: '#191d18', rail: '#45483d',
    path: '#a08a5f', text: '#e4dfcd', textSoft: '#aba78f', waterText: '#8fc0ca', parkText: '#a9c592', halo: '#171b16',
  },
} as const;

export const MODE_COLOR: Record<Theme, Record<Mode, string>> = {
  light: { mushrooms: '#a1431c', berries: '#7c2457', scenic: '#17597a' },
  dark: { mushrooms: '#f0935f', berries: '#e58cc0', scenic: '#74c3e6' },
};

type Stops = [zoom: number, width: number][];
const wide = (stops: Stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops.flat()] as unknown as ExpressionSpecification;
const is = (...kinds: string[]) => ['in', ['get', 'kind'], ['literal', kinds]] as ExpressionSpecification;
const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;

function style(theme: Theme, mode: Mode): StyleSpecification {
  const c = PALETTE[theme], ink = MODE_COLOR[theme][mode];
  const base = { source: 'omaha' };
  const road = (id: string, kinds: string[], stops: Stops): LayerSpecification[] => [
    { ...base, id: `${id}-edge`, type: 'line', 'source-layer': 'roads', filter: is(...kinds), layout: ROUND,
      paint: { 'line-color': c.roadEdge, 'line-width': wide(stops.map(([z, w]) => [z, w * 1.15 + 1])) } },
    { ...base, id, type: 'line', 'source-layer': 'roads', filter: is(...kinds), layout: ROUND, paint: { 'line-color': c.road, 'line-width': wide(stops) } },
  ];
  const label = (id: string, kinds: string[], color: string, font: string, size: Stops, minzoom = 8): LayerSpecification => ({
    ...base, id, type: 'symbol', 'source-layer': 'labels', filter: is(...kinds), minzoom,
    layout: { 'text-field': ['get', 'name'], 'text-font': [font], 'text-size': wide(size), 'text-max-width': 8, 'text-padding': 6 },
    paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.4 },
  });
  return {
    version: 8,
    glyphs: `${location.origin}/glyphs/{fontstack}/{range}.pbf`,
    sources: {
      omaha: { type: 'vector', url: `pmtiles://${location.origin}/map/omaha.pmtiles` },
      others: { type: 'geojson', data: empty() },
      route: { type: 'geojson', data: empty() },
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      { ...base, id: 'cover', type: 'fill', 'source-layer': 'cover', paint: { 'fill-antialias': false, 'fill-color':
        ['match', ['get', 'kind'], 'forest', c.forest, 'shrub', c.shrub, 'grass', c.grass, 'crop', c.crop, 'urban', c.urban, 'wetland', c.wetland, c.land] } },
      { ...base, id: 'landuse', type: 'fill', 'source-layer': 'landuse', paint: { 'fill-opacity': 0.6, 'fill-antialias': false, 'fill-color':
        ['match', ['get', 'kind'], 'park', c.park, 'protected', c.protected, 'golf', c.golf, 'school', c.school, c.cemetery] } },
      { ...base, id: 'habitat', type: 'fill', 'source-layer': 'habitat', filter: is(mode), paint: { 'fill-pattern': 'hatch', 'fill-opacity': 0.75 } },
      { ...base, id: 'water-line', type: 'line', 'source-layer': 'water', filter: is('stream', 'river', 'canal', 'drain', 'ditch'),
        paint: { 'line-color': c.waterLine, 'line-width': wide([[9, 0.5], [14, 1.6], [17, 4]]) } },
      { ...base, id: 'water', type: 'fill', 'source-layer': 'water', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': c.water } },
      { ...base, id: 'buildings', type: 'fill', 'source-layer': 'buildings', minzoom: 14,
        paint: { 'fill-color': c.building, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 0.9] } },
      { ...base, id: 'rail', type: 'line', 'source-layer': 'rail', paint: { 'line-color': c.rail, 'line-width': 1, 'line-dasharray': [4, 2] } },
      ...road('lanes', ['service'], [[14, 0.6], [17, 6]]),
      ...road('streets', ['residential', 'unclassified', 'living_street'], [[12, 0.5], [14, 2.4], [17, 12]]),
      ...road('connectors', ['tertiary', 'secondary'], [[10, 0.6], [14, 4], [17, 16]]),
      ...road('highways', ['primary', 'trunk', 'motorway'], [[8, 0.8], [14, 5.5], [17, 20]]),
      { ...base, id: 'sidewalks', type: 'line', 'source-layer': 'paths', filter: is('sidewalk'), minzoom: 15, paint: { 'line-color': c.roadEdge, 'line-width': 1 } },
      { ...base, id: 'paths', type: 'line', 'source-layer': 'paths', filter: ['!', is('sidewalk')],
        paint: { 'line-color': c.path, 'line-width': wide([[10, 0.5], [14, 1.2], [17, 2.4]]), 'line-dasharray': [3, 1.6], 'line-opacity': 0.8 } },
      { id: 'others', type: 'line', source: 'others', layout: ROUND, paint: { 'line-color': ink, 'line-width': 3, 'line-opacity': 0.35 } },
      { id: 'route-halo', type: 'line', source: 'route', layout: ROUND, paint: { 'line-color': c.halo, 'line-width': wide([[10, 6], [15, 10]]) } },
      { id: 'route', type: 'line', source: 'route', layout: ROUND, paint: { 'line-color': ink, 'line-width': wide([[10, 3], [15, 5.5]]) } },
      { id: 'route-arrows', type: 'symbol', source: 'route', minzoom: 11.5,
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 110, 'icon-image': 'arrow', 'icon-size': 0.62, 'icon-allow-overlap': true } },
      { ...base, id: 'street-names', type: 'symbol', 'source-layer': 'roads', minzoom: 14,
        layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11 },
        paint: { 'text-color': c.textSoft, 'text-halo-color': c.halo, 'text-halo-width': 1.3 } },
      { ...base, id: 'path-names', type: 'symbol', 'source-layer': 'paths', minzoom: 13, filter: ['!', is('sidewalk')],
        layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Italic'], 'text-size': 11 },
        paint: { 'text-color': c.path, 'text-halo-color': c.halo, 'text-halo-width': 1.4 } },
      label('neighborhoods', ['neighborhood'], c.textSoft, 'Noto Sans Regular', [[12, 11], [15, 14]], 12),
      label('parks', ['park'], c.parkText, 'Noto Sans Italic', [[10, 10.5], [15, 14]], 10.5),
      label('waters', ['water'], c.waterText, 'Noto Sans Italic', [[11, 10.5], [15, 14]], 11.5),
      label('towns', ['town'], c.text, 'Noto Sans Medium', [[8, 12], [13, 18]]),
    ],
  };
}

function empty(): GeoJSON.FeatureCollection { return { type: 'FeatureCollection', features: [] }; }
const lineOf = (points: Point[]): GeoJSON.Feature =>
  ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points.map((p) => [p.lon, p.lat]) } });

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The map: draws whatever it's told, and reports taps. */
export class MapView {
  private map: GlMap;
  private start: Marker;
  private spots: Marker[] = [];
  private shown: { plan: Plan; route: number } | null = null;
  private theme: Theme;
  private mode: Mode;
  onTap: (p: Point) => void = () => {};
  onSpot: (index: number) => void = () => {};

  constructor(container: HTMLElement, theme: Theme, mode: Mode, bounds: [number, number, number, number], center: Point) {
    [this.theme, this.mode] = [theme, mode];
    this.map = new GlMap({
      container, style: style(theme, mode), center: [center.lon, center.lat], zoom: 13, minZoom: 8.5, maxZoom: 18,
      dragRotate: false, pitchWithRotate: false, attributionControl: false,
      maxBounds: [[bounds[0] - 0.35, bounds[1] - 0.3], [bounds[2] + 0.35, bounds[3] + 0.3]],
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    this.map.addControl(new ScaleControl({ unit: 'imperial' }), 'bottom-right');
    this.map.addControl(new AttributionControl({ compact: true, customAttribution:
      '<a href="https://overturemaps.org/" target="_blank" rel="noopener">Overture Maps</a> | ' +
      '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a> | ' +
      '<a href="https://esa-worldcover.org/" target="_blank" rel="noopener">© ESA WorldCover</a>' }), 'bottom-right');
    // On a phone the open credits would cover the route. The (i) button still opens them.
    if (matchMedia('(max-width: 800px)').matches) container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    this.map.getCanvas().style.cursor = 'crosshair';
    this.map.getCanvas().setAttribute('aria-label', 'Map of Omaha. The route is also described in text in the panel.');
    this.map.on('style.load', () => { this.addImages(); this.draw(); });
    this.map.on('click', (e) => this.onTap({ lat: e.lngLat.lat, lon: e.lngLat.lng }));

    const pin = document.createElement('div');
    pin.className = 'pin';
    pin.innerHTML = '<span>Start</span>';
    this.start = new Marker({ element: pin, anchor: 'bottom' }).setLngLat([center.lon, center.lat]).addTo(this.map);
    this.map.on('zoom', () => this.placeLabel());
  }

  setStart(p: Point) { this.start.setLngLat([p.lon, p.lat]); this.placeLabel(); }

  /** Put the Start label above its point, or below it when that covers less of the numbered spots. */
  private placeLabel() {
    const label = this.start.getElement(), { offsetWidth: w, offsetHeight: h } = label;
    const at = this.map.project(this.start.getLngLat());
    const covered = (top: number) => this.spots.reduce((sum, m) => {
      const p = this.map.project(m.getLngLat()), r = m.getElement().offsetWidth / 2;
      const x = Math.min(at.x + w / 2, p.x + r) - Math.max(at.x - w / 2, p.x - r);
      const y = Math.min(at.y + top + h, p.y + r) - Math.max(at.y + top, p.y - r);
      return sum + Math.max(0, x) * Math.max(0, y);
    }, 0);
    const below = covered(0) < covered(-h);
    label.classList.toggle('below', below);
    this.start.setOffset([0, below ? h : 0]);
  }

  restyle(theme: Theme, mode: Mode) {
    if (theme === this.theme && mode === this.mode) return;
    [this.theme, this.mode] = [theme, mode];
    this.map.setStyle(style(theme, mode), { diff: false });
  }

  show(plan: Plan | null, route = 0, fit = true) {
    this.shown = plan && { plan, route };
    for (const m of this.spots) m.remove();
    this.spots = [];
    if (plan) {
      this.setStart(plan.start);
      this.spots = plan.routes[route].spots.map((spot, i) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'spot-pin';
        button.textContent = String(i + 1);
        button.addEventListener('click', (e) => { e.stopPropagation(); this.onSpot(i); });
        const marker = new Marker({ element: button }).setLngLat([spot.lon, spot.lat]).addTo(this.map);
        button.setAttribute('aria-label', `${i + 1}: ${spot.title}. ${spot.reason}`);
        return marker;
      });
    }
    this.placeLabel();
    this.draw();
    if (plan && fit) this.fit();
  }

  fit() {
    if (!this.shown) return;
    const bounds = new LngLatBounds();
    for (const p of this.shown.plan.routes[this.shown.route].line) bounds.extend([p.lon, p.lat]);
    this.map.fitBounds(bounds, { padding: { top: 64, right: 52, bottom: 44, left: 44 }, maxZoom: 16, duration: calm() ? 0 : 700 });
  }

  highlight(index: number | null, move = false) {
    this.spots.forEach((m, i) => m.getElement().classList.toggle('active', i === index));
    const marker = index === null ? undefined : this.spots[index];
    if (marker && move) this.map.easeTo({ center: marker.getLngLat(), zoom: Math.max(this.map.getZoom(), 14.5), duration: calm() ? 0 : 500 });
  }

  resize() { this.map.resize(); }

  private draw() {
    const set = (id: string, features: GeoJSON.Feature[]) =>
      (this.map.getSource(id) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
    const routes = this.shown?.plan.routes ?? [];
    set('route', routes.filter((_, i) => i === this.shown?.route).map((r) => lineOf(r.line)));
    set('others', routes.filter((_, i) => i !== this.shown?.route).map((r) => lineOf(r.line)));
  }

  /** Drawn here rather than shipped as a sprite, so they follow the theme and mode. */
  private addImages() {
    this.addHatch();
    if (this.map.hasImage('arrow')) return;
    const size = 32, canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d')!;
    g.strokeStyle = PALETTE[this.theme].halo;
    g.lineWidth = 5;
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(12, 8);
    g.lineTo(20, 16);
    g.lineTo(12, 24);
    g.stroke();
    this.map.addImage('arrow', g.getImageData(0, 0, size, size));
  }

  private addHatch() {
    if (this.map.hasImage('hatch')) return;
    const size = 16, canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d')!;
    g.strokeStyle = MODE_COLOR[this.theme][this.mode];
    g.lineWidth = 2.4;
    g.beginPath();
    for (const shift of [-size, 0, size]) {  // the neighbors keep the lines joined across tile edges
      g.moveTo(shift - 2, size + 2);
      g.lineTo(shift + size + 2, -2);
    }
    g.stroke();
    this.map.addImage('hatch', g.getImageData(0, 0, size, size), { pixelRatio: 2 });
  }
}
