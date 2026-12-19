import { AttributionControl, GeolocateControl, LngLatBounds, Map as GlMap, Marker, NavigationControl, Popup, ScaleControl, setWorkerUrl } from 'maplibre-gl';
import type { MapGeoJSONFeature, MapMouseEvent } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { Details, Meta, Pin, Plan, Point } from './api';
import { icon, type IconName } from './icons';
import { FIND_ZOOMS, findsAt, HABITAT_ZOOMS } from './national';
import type { Trip } from './state';
import { buildStyle, CLICKABLE, halo, MODE_COLOR, type Overlays, type View } from './style';

setWorkerUrl(workerUrl);

/** Something on the map that was clicked. */
export interface Thing extends Point { kind: string; name: string | null; details: Details }
export type Role = 'start' | 'through' | 'end' | 'avoid';

const nothing = (): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const lineOf = (points: Point[]): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points.map((p) => [p.lon, p.lat]) } });
const point = (p: Point, properties: object): GeoJSON.Feature => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
const together = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const AVOID_RADIUS = 200;  // meters, matching Planner.AvoidRadius

function circle({ lat, lon }: Point): GeoJSON.Feature {
  const ring = Array.from({ length: 49 }, (_, i) => {
    const a = (i / 48) * 2 * Math.PI;
    return [lon + (AVOID_RADIUS * Math.cos(a)) / (111_320 * Math.cos((lat * Math.PI) / 180)), lat + (AVOID_RADIUS * Math.sin(a)) / 111_320];
  });
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}

/** What people see when Foray doesn't know where they are: the lower 48. */
const COUNTRY: [[number, number], [number, number]] = [[-124.8, 24.4], [-66.9, 49.4]];

/** The map: draws whatever it's told, and reports what people do to it. */
export class MapView {
  private map: GlMap;
  private start: Marker | null = null;
  private spots: Marker[] = [];
  private points: Marker[] = [];
  private pins: Marker[] = [];
  private popup: Popup | null = null;
  private line: Point[] = [];
  private data: Overlays;
  private refresh = 0;
  onClick: (p: Point, thing: Thing | null, region: string | null) => void = () => {};
  onMenu: (p: Point, at: { x: number; y: number }) => void = () => {};
  onSpot: (index: number) => void = () => {};
  onPoint: (role: Role, index: number) => void = () => {};
  onDrag: (role: Role, index: number, p: Point) => void = () => {};
  onPin: (pin: Pin) => void = () => {};
  onMove: () => void = () => {};
  /** Showing the visitor's own position failed: they said no, or the device couldn't tell. */
  onLocateFail: (denied: boolean) => void = () => {};
  /** How many times the person has moved the map themselves. */
  moved = 0;
  /** Room taken up by panels, so that nothing important ends up underneath them. */
  insets: () => { top: number; right: number; bottom: number; left: number } = () => ({ top: 70, right: 60, bottom: 50, left: 50 });

  constructor(container: HTMLElement, private view: View, badges: Map<string, ImageData>, bounds: Meta['bounds'],
    geography: Pick<Overlays, 'states' | 'towns' | 'regions'>, at: (Point & { zoom: number }) | null, padding: { top: number; right: number; bottom: number; left: number }) {
    const [w, s, e, n] = bounds;
    this.data = { ...geography, route: nothing(), others: nothing(), avoid: nothing(), finds: nothing(),
      home: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } } };
    this.map = new GlMap({
      container, style: buildStyle(view, this.data), minZoom: 1.8, maxZoom: 18.5, dragRotate: false, pitchWithRotate: false, attributionControl: false,
      maxBounds: [[-179.9, 1], [-30, 82]], renderWorldCopies: false,
      ...(at ? { center: [at.lon, at.lat], zoom: at.zoom } : { bounds: COUNTRY, fitBoundsOptions: { padding } }),
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new AttributionControl({ compact: true, customAttribution:
      '<a href="https://overturemaps.org/" target="_blank" rel="noopener">Overture Maps</a> | ' +
      '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a> | ' +
      '<a href="https://esa-worldcover.org/" target="_blank" rel="noopener">© ESA WorldCover</a>' }), 'bottom-right');
    this.map.addControl(new ScaleControl({ unit: 'imperial' }), 'bottom-right');
    this.map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right');
    // Where the visitor is, as a dot that follows them on a walk. The browser asks only when they press it, and the
    // position stays on the device: it's drawn here and never sent anywhere.
    const me = new GeolocateControl({ positionOptions: { enableHighAccuracy: true, timeout: 15_000 }, trackUserLocation: true, showAccuracyCircle: true, fitBoundsOptions: { maxZoom: 15 } });
    me.on('error', (e) => this.onLocateFail(e.code === 1));  // 1: PERMISSION_DENIED
    this.map.addControl(me, 'bottom-right');
    // When location is blocked, MapLibre greys the button out, and a button that can't be pressed can't say why.
    // Keep it pressable, and have a press explain instead of looking for the visitor.
    const locate = container.querySelector<HTMLButtonElement>('.maplibregl-ctrl-geolocate');
    if (locate) {
      new MutationObserver(() => { if (locate.disabled) { locate.disabled = false; locate.dataset.blocked = ''; } })
        .observe(locate, { attributes: true, attributeFilter: ['disabled'] });
      locate.parentElement!.addEventListener('click', (e) => {
        if (e.target instanceof Node && locate.contains(e.target) && 'blocked' in locate.dataset) { e.stopPropagation(); this.onLocateFail(true); }
      }, true);
    }
    // On a phone the open credits would cover the map. The (i) button still opens them.
    if (matchMedia('(max-width: 800px)').matches) container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    const canvas = this.map.getCanvas();
    canvas.setAttribute('aria-label', 'Map. Routes and places are also described in text. Press Shift+F10 for options at the center of the map.');

    this.map.on('style.load', () => {
      for (const [kind, image] of badges) if (!this.map.hasImage(kind)) this.map.addImage(kind, image, { pixelRatio: 2 });
      this.addPatterns();
    });
    // A lost tile isn't worth an error: the zoomed-out map stays underneath, and national.ts says what happened.
    this.map.on('error', (e) => console.warn('Map:', e.error?.message ?? e));
    this.map.on('click', (e) => this.clicked(e));
    this.map.on('mousemove', (e) => {
      const hit = this.map.queryRenderedFeatures(e.point, { layers: this.clickable() }).length > 0;
      canvas.style.cursor = hit || (this.map.getZoom() < 7 && this.regionAt(e)) ? 'pointer' : '';
    });
    this.map.on('zoom', () => this.placeLabel());
    this.map.on('movestart', (e) => { if (e.originalEvent) this.moved++; });
    this.map.on('moveend', () => { this.showFinds(); this.onMove(); });
    this.listenForMenu(canvas);
  }

  // What's drawn -------------------------------------------------------------------------------------

  /** Rebuild the style from the current settings. MapLibre works out the differences. */
  private redraw() {
    cancelAnimationFrame(this.refresh);
    this.refresh = requestAnimationFrame(() => this.map.setStyle(buildStyle(this.view, this.data), { diff: true }));
  }

  look(view: View) {
    this.view = view;
    this.addPatterns();
    this.redraw();
  }

  showTrip(trip: Trip, plan: Plan | null, options: { hidden?: boolean; fit?: boolean } = {}) {
    for (const m of [...this.spots, ...this.points]) m.remove();
    this.spots = [];
    const route = options.hidden ? null : plan?.routes[trip.route] ?? null;
    this.line = route?.line ?? [];

    const at = options.hidden ? null : plan ? plan.start : trip.start;
    if (!at) { this.start?.remove(); this.start = null; }
    else if (this.start) this.start.setLngLat([at.lon, at.lat]);
    else {
      const label = document.createElement('div');
      label.className = 'start-pin';
      label.innerHTML = '<span>Start</span>';
      this.start = this.draggable(new Marker({ element: label, anchor: 'bottom', draggable: true }).setLngLat([at.lon, at.lat]).addTo(this.map), 'start', 0);
    }
    const marked = (role: Role, name: IconName, text: string) => (p: Point, i: number) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `trip-point ${role}`;
      button.append(icon(name));
      button.setAttribute('aria-label', `${text}${role === 'end' ? '' : ` ${i + 1}`}. Open to remove it, or drag to move it.`);
      button.addEventListener('click', (e) => { e.stopPropagation(); this.onPoint(role, i); });
      return this.draggable(new Marker({ element: button, draggable: true }).setLngLat([p.lon, p.lat]).addTo(this.map), role, i);
    };
    this.points = options.hidden ? [] : [...trip.through.map(marked('through', 'through', 'Pass-through point')), ...trip.avoid.map(marked('avoid', 'avoid', 'Area to avoid')),
      ...(trip.end ? [trip.end].map(marked('end', 'flag', 'End point')) : [])];
    this.spots = (route?.spots ?? []).map((spot, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'spot-pin';
      button.textContent = String(i + 1);
      button.setAttribute('aria-label', `${i + 1}: ${spot.title}. ${spot.reason}`);
      button.addEventListener('click', (e) => { e.stopPropagation(); this.onSpot(i); });
      return new Marker({ element: button }).setLngLat([spot.lon, spot.lat]).addTo(this.map);
    });
    this.data = { ...this.data, route: together(route ? [lineOf(route.line)] : []),
      others: together(route ? plan!.routes.filter((r) => r !== route).map((r) => lineOf(r.line)) : []), avoid: together(options.hidden ? [] : trip.avoid.map(circle)) };
    this.placeLabel();
    this.redraw();
    if (route && options.fit) this.fit();
  }

  showPins(pins: Pin[]) {
    for (const m of this.pins) m.remove();
    this.pins = pins.map((pin) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'my-pin';
      const drop = document.createElement('span');
      drop.append(icon(PIN_ICON[pin.kind] ?? 'spot'));
      button.append(drop);
      button.setAttribute('aria-label', `Your pin: ${pin.name}`);
      button.title = pin.name;
      button.addEventListener('click', (e) => { e.stopPropagation(); this.onPin(pin); });
      return new Marker({ element: button, anchor: 'bottom' }).setLngLat([pin.lon, pin.lat]).addTo(this.map);
    });
  }

  /** Markers for promising ground outside Omaha, found while its tiles were drawn. */
  showFinds() {
    const z = Math.max(FIND_ZOOMS[0], Math.min(FIND_ZOOMS[1], Math.round(this.map.getZoom())));
    const now = this.map.getZoom() < HABITAT_ZOOMS[0] ? [] : findsAt(z).map((f) => point(f, { kind: f.kind, name: f.name }));
    if (!now.length && !this.data.finds.features.length) return;
    this.data = { ...this.data, finds: together(now) };
    this.redraw();
  }

  highlight(index: number | null, move = false) {
    this.spots.forEach((m, i) => m.getElement().classList.toggle('active', i === index));
    const marker = index === null ? undefined : this.spots[index];
    if (marker && move) this.map.easeTo({ center: marker.getLngLat(), zoom: Math.max(this.map.getZoom(), 14.5), padding: this.insets(), duration: calm() ? 0 : 500 });
  }

  // Where it looks ------------------------------------------------------------------------------------

  private around() {
    const bounds = new LngLatBounds();
    for (const p of this.line) bounds.extend([p.lon, p.lat]);
    return bounds;
  }
  fit() { if (this.line.length) this.fitTo(this.around(), 16); }
  /** Whether any of the route is on screen, big enough to make out. */
  get showsRoute() {
    if (!this.line.length) return false;
    const view = this.map.getBounds(), route = this.around();
    return this.map.getZoom() >= 8 && view.getWest() < route.getEast() && view.getEast() > route.getWest() && view.getSouth() < route.getNorth() && view.getNorth() > route.getSouth();
  }

  fitTo(bounds: LngLatBounds | [[number, number], [number, number]], maxZoom = 12) {
    // Padding adds up across calls, so clear what an earlier move left behind.
    this.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
    this.map.fitBounds(bounds, { padding: this.insets(), maxZoom, duration: calm() ? 0 : 800 });
  }

  goTo(p: Point, zoom: number) {
    this.map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(zoom, Math.min(this.map.getZoom(), zoom + 2)), padding: this.insets(), duration: calm() ? 0 : 1200 });
  }

  get center(): Point { const c = this.map.getCenter(); return { lat: c.lat, lon: c.lng }; }
  get zoom() { return this.map.getZoom(); }
  resize() { this.map.resize(); }

  /** A card on the map, anchored to the place it describes. Returns a function that closes it. */
  card(p: Point, content: HTMLElement, lift = 16): () => void {
    this.closeCard();
    const popup = this.popup = new Popup({ maxWidth: '320px', offset: lift, className: 'card', closeOnClick: false }).setLngLat([p.lon, p.lat]).setDOMContent(content).addTo(this.map);
    return () => popup.remove();
  }
  closeCard() { this.popup?.remove(); this.popup = null; }

  // What people do ------------------------------------------------------------------------------------

  private clickable = () => CLICKABLE.filter((id) => this.map.getLayer(id));
  private regionAt = (e: MapMouseEvent): string | null => this.map.getLayer('region-fill')
    ? (this.map.queryRenderedFeatures(e.point, { layers: ['region-fill'] })[0]?.properties.region as string) ?? null : null;

  private clicked(e: MapMouseEvent) {
    const r = 5, { x, y } = e.point;
    const feature = this.map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: this.clickable() })[0];
    const p = { lat: e.lngLat.lat, lon: e.lngLat.lng };
    this.onClick(p, feature ? thingOf(feature, p) : null, this.map.getZoom() < 7 ? this.regionAt(e) : null);
  }

  private draggable(marker: Marker, role: Role, index: number): Marker {
    marker.on('dragend', () => { const { lat, lng } = marker.getLngLat(); this.onDrag(role, index, { lat, lon: lng }); });
    return marker;
  }

  /** Right-click, a long press on touch screens, or the keyboard's menu key. */
  private listenForMenu(canvas: HTMLCanvasElement) {
    let pressed = 0, timer = 0;
    const open = (x: number, y: number) => {
      const { lat, lng } = this.map.unproject([x, y]), box = canvas.getBoundingClientRect();
      this.onMenu({ lat, lon: lng }, { x: box.left + x, y: box.top + y });
    };
    // On the container, so that it also works over route markers and pins.
    this.map.getCanvasContainer().addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const box = canvas.getBoundingClientRect();
      if (Date.now() - pressed > 700) open(e.clientX - box.left, e.clientY - box.top);  // some phones report a long press as a right-click too
    });
    const cancel = () => clearTimeout(timer);
    this.map.on('touchstart', (e) => {
      cancel();
      if (e.points.length === 1) timer = window.setTimeout(() => { pressed = Date.now(); open(e.point.x, e.point.y); }, 550);
    });
    for (const end of ['touchmove', 'touchend', 'touchcancel', 'movestart'] as const) this.map.on(end, cancel);
    canvas.addEventListener('keydown', (e) => {
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
      e.preventDefault();
      open(canvas.clientWidth / 2, canvas.clientHeight / 2);
    });
  }

  /** Put the Start label above its point, or below it when that covers less of the numbered spots. */
  private placeLabel() {
    if (!this.start) return;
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

  // Patterns -----------------------------------------------------------------------------------------

  /** Drawn here rather than shipped as a sprite, one per theme, so they always match the colors in use. */
  private addPatterns() {
    const { theme } = this.view;
    const draw = (id: string, size: number, pixelRatio: number, paint: (g: CanvasRenderingContext2D) => void) => {
      if (this.map.hasImage(id)) return;
      const g = Object.assign(document.createElement('canvas'), { width: size, height: size }).getContext('2d')!;
      g.lineCap = g.lineJoin = 'round';
      g.beginPath();
      paint(g);
      g.stroke();
      this.map.addImage(id, g.getImageData(0, 0, size, size), { pixelRatio });
    };
    draw(`arrow-${theme}`, 32, 1, (g) => {
      g.strokeStyle = halo(theme);
      g.lineWidth = 5;
      g.moveTo(12, 8); g.lineTo(20, 16); g.lineTo(12, 24);
    });
    for (const ground of ['mushrooms', 'berries'] as const)
      draw(`hatch-${ground}-${theme}`, 16, 2, (g) => {
        g.strokeStyle = MODE_COLOR[theme][ground];
        g.lineWidth = 3;
        g.lineCap = 'butt';
        for (const shift of [-16, 0, 16]) { g.moveTo(shift - 2, 18); g.lineTo(shift + 18, -2); }  // the neighbors keep lines joined at the edges
      });
  }
}

export const PIN_ICON: Record<string, IconName> = { spot: 'spot', mushroom: 'mushroom', berry: 'berry', view: 'view', parking: 'parking', camp: 'camp' };

const BUSINESS_KIND: Record<string, string> = { coffee_shop: 'coffee', cafe: 'coffee', convenience_store: 'groceries', food_and_beverage_store: 'groceries', grocery_store: 'groceries' };
const FAR_WOODS: Record<string, string> = { forest: 'National or state forest', national_park: 'National park', state_park: 'State park', wilderness_area: 'Wilderness area' };

/** Foray's own tiles and Overture's describe the same things differently. This gives both one shape. */
export function thingOf(f: Pick<MapGeoJSONFeature, 'properties' | 'geometry' | 'layer'>, clicked: Point): Thing {
  const p = f.properties, at = f.geometry.type === 'Point' ? { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] } : clicked;
  const parse = <T>(text: unknown, fallback: T): T => { try { return typeof text === 'string' ? JSON.parse(text) : fallback; } catch { return fallback; } };
  const known = (d: Record<string, string | null | undefined>): Details => Object.fromEntries(Object.entries(d).filter((e): e is [string, string] => !!e[1]));
  if (f.layer.id === 'far-business') {
    const address = parse<{ freeform?: string; locality?: string }[]>(p.addresses, [])[0] ?? {};
    return { ...at, kind: BUSINESS_KIND[p.basic_category] ?? 'food', name: p['@name'] ?? null, details: known({
      category: parse<{ primary?: string }>(p.taxonomy, {}).primary?.replaceAll('_', ' '), address: [address.freeform, address.locality].filter(Boolean).join(', '),
      phone: parse<string[]>(p.phones, [])[0], website: parse<string[]>(p.websites, [])[0] }) };
  }
  if (f.layer.id === 'far-facilities' || f.layer.id === 'far-camps') {
    const tags = parse<Record<string, string>>(p.source_tags, {}), kind = p.class === 'camp_site' ? 'camp' : p.class;
    return { ...at, kind, name: p['@name'] ?? null, details: known({ phone: tags.phone, website: tags.website,
      fee: tags.fee && (tags.fee === 'no' ? 'Free' : 'Paid'),
      access: kind !== 'parking' ? null : ['yes', 'permissive', 'public'].includes(tags.access) ? 'Open to the public'
        : tags.access === 'customers' ? 'For customers' : "Access isn't tagged. Check for signs." }) };
  }
  if (f.layer.id === 'far-woods') return { ...at, kind: 'forest', name: p['@name'] ?? null, details: { note: FAR_WOODS[p.class] ?? 'Protected land' } };
  return { ...at, kind: p.kind, name: p.name ?? null, details: parse<Details>(p.details, {}) };
}
