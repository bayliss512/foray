import type { ExpressionSpecification, FilterSpecification, LayerSpecification, RasterSourceSpecification, StyleSpecification, VectorSourceSpecification } from 'maplibre-gl';
import type { Mode } from './api';
import { HABITAT_ZOOMS, type Ground } from './national';

export type Theme = 'light' | 'dark';
export type LayerKey = 'mushrooms' | 'berries' | 'forest' | 'camp' | 'parking' | 'food' | 'restrooms' | 'trails';

/** Everything that decides how the map looks. The style is always built from this, never patched by hand. */
export interface View {
  theme: Theme;
  mode: Mode;
  on: Record<LayerKey, boolean>;
  /** How promising ground is marked. */
  fill: 'shade' | 'hatch';
  strength: number;
  bestOnly: boolean;
}

export interface Overlays { route: GeoJSON.FeatureCollection; others: GeoJSON.FeatureCollection; avoid: GeoJSON.FeatureCollection; finds: GeoJSON.FeatureCollection;
  states: GeoJSON.FeatureCollection; towns: GeoJSON.FeatureCollection; regions: GeoJSON.FeatureCollection; home: GeoJSON.Feature }

const PALETTE = {
  light: {
    land: '#f1f0df', forest: '#a9cf90', shrub: '#cfdfac', grass: '#dde8c0', crop: '#f3eeda', urban: '#e7e1d3', wetland: '#a9d8c4', snow: '#fbfcfa',
    park: '#93c877', protected: '#86be70', golf: '#c2dd94', school: '#ece0ca', cemetery: '#d3dcbb',
    water: '#86c8de', waterLine: '#5cadc9', building: '#d9cfbb', road: '#fffdf6', roadEdge: '#cbbfa6', highway: '#fbd27a', highwayEdge: '#d9a03f', rail: '#b8ac98',
    path: '#8a5228', text: '#26352c', textSoft: '#58655a', waterText: '#175a75', parkText: '#23592b', halo: '#fffdf5', border: '#85897a',
  },
  dark: {
    land: '#13201a', forest: '#1c3a29', shrub: '#203426', grass: '#223829', crop: '#212a1d', urban: '#1b2823', wetland: '#173a36', snow: '#33453c',
    park: '#23492f', protected: '#255234', golf: '#2a4b2f', school: '#262c24', cemetery: '#243128',
    water: '#123c50', waterLine: '#266079', building: '#293831', road: '#3c4c43', roadEdge: '#0e1813', highway: '#7a612c', highwayEdge: '#0e1813', rail: '#46564c',
    path: '#d0a36c', text: '#e9f1e6', textSoft: '#a8baac', waterText: '#8ccbe2', parkText: '#a3d695', halo: '#0e1813', border: '#6b7d71',
  },
} as const;

/** Ground is marked in chanterelle gold and berry pink. Darker shades went brown over the green of the woods. */
export const MODE_COLOR: Record<Theme, Record<Mode, string>> = {
  light: { mushrooms: '#ffb000', berries: '#c2259b', scenic: '#0f6f8c' },
  dark: { mushrooms: '#ffbe4d', berries: '#f078cc', scenic: '#7cc8ee' },
};
const EDGE: Record<Theme, Record<Ground, string>> = { light: { mushrooms: '#c96a00', berries: '#8f1b72' }, dark: { mushrooms: '#ffbe4d', berries: '#f078cc' } };
export const halo = (theme: Theme) => PALETTE[theme].halo;

type Stops = [zoom: number, width: number][];
const wide = (stops: Stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops.flat()] as unknown as ExpressionSpecification;
const fade = (...stops: number[]) => ['interpolate', ['linear'], ['zoom'], ...stops] as unknown as ExpressionSpecification;
/** Full strength from afar, lighter close up where one patch can fill the screen and hide what's under it. */
const lighter = (opacity: number) => fade(11, opacity, 15, opacity * 0.7);
const among = (key: string, ...kinds: string[]) => ['in', ['get', key], ['literal', kinds]] as ExpressionSpecification;
const all = (...tests: unknown[]) => ['all', ...tests] as unknown as FilterSpecification;
const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;
const FILLED = ['==', ['geometry-type'], 'Polygon'], LINEAR = ['==', ['geometry-type'], 'LineString'];
/** Marine sanctuaries and reserves are named protected areas, but they're open water, not land to walk. */
const ASHORE = ['!', ['in', 'marine', ['downcase', ['coalesce', ['get', 'name'], ['get', '@name'], '']]]];

const WATER = ['stream', 'river', 'canal', 'drain', 'ditch'];
/** Overture's business categories, as the kinds Foray uses. Matches pipeline/places.py. */
const BUSINESS: [string, string[]][] = [
  ['coffee', ['coffee_shop', 'cafe']], ['groceries', ['convenience_store', 'food_and_beverage_store', 'grocery_store']],
  ['food', ['restaurant', 'casual_eatery', 'fast_food_restaurant', 'brewery', 'food_court']],
];
const businessKind = ['match', ['get', 'basic_category'], ...BUSINESS.flatMap(([kind, from]) => [from, kind]), ''] as unknown as ExpressionSpecification;

/** Zoom from which detail streams from Overture outside Foray's own area. */
export const DETAIL_ZOOM = 9;
/** Below this, Overture's tiles drop most roads and most of what they know about land, so us-detail.pmtiles and us-lands.pmtiles stand in. */
const FULL_ZOOM = 14, FULL_LAND_ZOOM = 13;

/** Layers that answer a click, most specific first. */
export const CLICKABLE = ['near-icons', 'near-finds', 'far-finds', 'far-business', 'far-facilities', 'far-camps', 'far-woods'];

export function buildStyle(view: View, data: Overlays): StyleSpecification {
  const { theme, on } = view, c = PALETTE[theme];
  const shown = (key: LayerKey) => ({ visibility: on[key] ? 'visible' : 'none' } as const);
  const near = { source: 'omaha', minzoom: DETAIL_ZOOM }, over = { source: 'overview' };
  const base = { source: 'us-base', minzoom: DETAIL_ZOOM }, ways = { source: 'us-transportation', minzoom: FULL_ZOOM };
  const detail = { source: 'us-detail' };
  // Land cover from Foray's sharp file when the server has it, otherwise Overture's: see national.ts.
  const cover = { source: 'us-cover', minzoom: DETAIL_ZOOM };

  const coverColor = (key: string) => ['match', ['get', key], 'forest', c.forest, 'shrub', c.shrub, 'grass', c.grass, 'crop', c.crop, 'urban', c.urban,
    'wetland', c.wetland, 'mangrove', c.forest, 'moss', c.grass, 'snow', c.snow, 'glacier', c.snow, c.land] as unknown as ExpressionSpecification;

  // Overture's tiles overlap Foray's own area at its edges, and names there would show twice.
  const away = ['!', ['within', data.home]], apart = ['>', ['distance', data.home], 0];

  const roads = (id: string, from: object, layer: string, key: string, kinds: string[], stops: Stops, main = false): LayerSpecification[] => {
    const shared = { ...from, type: 'line', 'source-layer': layer, filter: among(key, ...kinds), layout: ROUND } as const;
    return [
      { ...shared, id: `${id}-edge`, paint: { 'line-color': main ? c.highwayEdge : c.roadEdge, 'line-width': wide(stops.map(([z, w]) => [z, w * 1.15 + 1])) } },
      { ...shared, id, paint: { 'line-color': main ? c.highway : c.road, 'line-width': wide(stops) } },
    ] as LayerSpecification[];
  };
  const roadSet = (prefix: string, from: object, layer: string, key: string) => [
    ...roads(`${prefix}-lanes`, from, layer, key, ['service'], [[14, 0.5], [17, 5]]),
    ...roads(`${prefix}-streets`, from, layer, key, ['residential', 'unclassified', 'living_street'], [[12, 0.4], [14, 2.4], [17, 12]]),
    ...roads(`${prefix}-connectors`, from, layer, key, ['tertiary', 'secondary'], [[10, 0.6], [14, 4], [17, 16]]),
    ...roads(`${prefix}-highways`, from, layer, key, ['primary', 'trunk', 'motorway'], [[8, 0.8], [14, 5.500], [17, 20]], true),
  ];
  const detailRoads = (kind: string, stops: Stops, minzoom: number, main = true) =>
    roads(`us-${kind}`, { ...detail, minzoom, maxzoom: FULL_ZOOM }, 'roads', 'kind', [kind], stops, main).map((l) => (l.id.endsWith('-edge') ? { ...l, minzoom: Math.max(minzoom, 7) } : l) as LayerSpecification);
  const label = (id: string, from: object, layer: string | null, field: string, filter: unknown, color: string, font: string, size: Stops, minzoom: number): LayerSpecification => ({
    ...from, id, type: 'symbol', ...(layer && { 'source-layer': layer }), filter, minzoom,
    layout: { 'text-field': ['get', field], 'text-font': [font], 'text-size': wide(size), 'text-max-width': 8, 'text-padding': 6 },
    paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.4 },
  } as unknown as LayerSpecification);
  const along = (id: string, from: object, layer: string, field: string, color: string, font: string, filter: unknown, minzoom: number): LayerSpecification => ({
    ...from, id, type: 'symbol', 'source-layer': layer, minzoom, filter,
    layout: { 'symbol-placement': 'line', 'text-field': ['get', field], 'text-font': [font], 'text-size': 11 },
    paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.4 },
  } as unknown as LayerSpecification);
  /** A drawing, with its name beside it once there's room. */
  const badges = (id: string, from: object, layer: string | null, filter: unknown, options: { image?: unknown; name?: string; minzoom: number; names?: number; layout?: object }): LayerSpecification => ({
    ...from, id, type: 'symbol', ...(layer && { 'source-layer': layer }), filter, minzoom: options.minzoom,
    layout: {
      'icon-image': options.image ?? ['get', 'kind'], 'icon-size': fade(9, 0.64, 14, 1), 'icon-padding': 1,
      'text-field': ['step', ['zoom'], '', options.names ?? 14, ['coalesce', ['get', options.name ?? 'name'], '']], 'text-font': ['Noto Sans Medium'], 'text-size': 11.500,
      'text-anchor': 'top', 'text-offset': [0, 1.900], 'text-optional': true, 'text-max-width': 9, ...options.layout,
    },
    paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.500 },
  } as unknown as LayerSpecification);

  // Promising ground. In Foray's own area it comes ready-made; elsewhere national.ts works it out.
  const habitat = (ground: Ground): LayerSpecification[] => {
    const color = MODE_COLOR[theme][ground], how = shown(ground), hatched = view.fill === 'hatch';
    const patch = (kind: string, share: number): LayerSpecification => ({
      ...near, id: `near-${kind}`, type: 'fill', 'source-layer': 'habitat', filter: ['==', ['get', 'kind'], kind],
      layout: kind.endsWith('fair') && view.bestOnly ? { visibility: 'none' } : how,
      paint: hatched ? { 'fill-pattern': `hatch-${ground}-${theme}`, 'fill-opacity': Math.min(1, view.strength * share * 1.500) }
        : { 'fill-color': color, 'fill-opacity': lighter(view.strength * share) },
    });
    return [
      patch(`${ground}-fair`, 0.5), patch(ground, 1),
      { ...near, id: `near-${ground}-line`, type: 'line', 'source-layer': 'habitat', minzoom: 12, filter: ['==', ['get', 'kind'], ground], layout: how,
        paint: { 'line-color': EDGE[theme][ground], 'line-width': 1.200, 'line-opacity': Math.min(1, view.strength + 0.15) } },
    ];
  };
  const farHabitat = (ground: Ground): LayerSpecification => ({
    id: `far-${ground}`, type: 'raster', source: `habitat-${ground}`, minzoom: HABITAT_ZOOMS[0], layout: shown(ground),
    paint: { 'raster-opacity': view.fill === 'hatch' ? Math.min(1, view.strength * 1.500) : lighter(view.strength), 'raster-fade-duration': 150 },
  });
  // The outline of the best ground is its own layer, so it can be stronger than the shading, as the lines are in Foray's own area.
  const farHabitatEdge = (ground: Ground): LayerSpecification => ({
    id: `far-${ground}-line`, type: 'raster', source: `habitat-${ground}-line`, minzoom: 12, layout: shown(ground),
    paint: { 'raster-opacity': Math.min(1, view.strength + 0.15), 'raster-fade-duration': 150 },
  });
  const farHabitatSource = (ground: Ground, line = false) => ({
    type: 'raster', tileSize: 512, minzoom: line ? 12 : HABITAT_ZOOMS[0], maxzoom: HABITAT_ZOOMS[1],
    tiles: [`habitat://${ground}/{z}/{x}/{y}?color=${MODE_COLOR[theme][ground].slice(1)}&fill=${view.fill}&best=${view.bestOnly ? 1 : 0}&edge=${EDGE[theme][ground].slice(1)}${line ? '&part=edge' : ''}`],
  } as RasterSourceSpecification);

  const kinds = [...(on.forest ? ['forest'] : []), ...(on.camp ? ['camp'] : []), ...(on.parking ? ['parking'] : []),
    ...(on.food ? ['coffee', 'food', 'treats', 'groceries'] : []), ...(on.restrooms ? ['toilets', 'drinking_water'] : [])];
  const grounds = [...(on.mushrooms ? ['mushrooms'] : []), ...(on.berries ? ['berries'] : [])];
  const facilities = [...(on.parking ? ['parking'] : []), ...(on.restrooms ? ['toilets', 'drinking_water'] : [])];
  const us = (theme: string, maxzoom: number, minzoom = DETAIL_ZOOM) => ({ type: 'vector', tiles: [`us://${theme}/{z}/{x}/{y}`], minzoom, maxzoom } as VectorSourceSpecification);
  const geo = (d: GeoJSON.FeatureCollection | GeoJSON.Feature) => ({ type: 'geojson', data: d } as const);
  const trail = among('class', 'path', 'track', 'bridleway', 'cycleway');
  const dashes = { 'line-color': c.path, 'line-width': wide([[10, 0.8], [14, 1.500], [17, 3]]), 'line-dasharray': [3, 1.600] };

  return {
    version: 8,
    glyphs: `${location.origin}/glyphs/{fontstack}/{range}.pbf`,
    sources: {
      overview: { type: 'vector', url: `pmtiles://${location.origin}/map/us.pmtiles` },
      'us-detail': { type: 'vector', url: `pmtiles://${location.origin}/map/us-detail.pmtiles` },
      'us-lands': { type: 'vector', url: `pmtiles://${location.origin}/map/us-lands.pmtiles` },
      omaha: { type: 'vector', url: `pmtiles://${location.origin}/map/omaha.pmtiles` },
      'us-base': us('base', 13), 'us-cover': { type: 'vector', tiles: ['cover://{z}/{x}/{y}'], minzoom: DETAIL_ZOOM, maxzoom: 13 }, 'us-transportation': us('transportation', FULL_ZOOM, FULL_ZOOM), 'us-divisions': us('divisions', 12),
      'us-buildings': us('buildings', 14, 14), 'us-places': us('places', 14, 14),
      'habitat-mushrooms': farHabitatSource('mushrooms'), 'habitat-berries': farHabitatSource('berries'),
      'habitat-mushrooms-line': farHabitatSource('mushrooms', true), 'habitat-berries-line': farHabitatSource('berries', true),
      home: geo(data.home), states: geo(data.states), towns: geo(data.towns), regions: geo(data.regions),
      route: geo(data.route), others: geo(data.others), avoid: geo(data.avoid), finds: geo(data.finds),
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },

      // Zoomed out, anywhere. It stays underneath as a stand-in while closer detail loads.
      { ...over, id: 'over-cover', type: 'fill', 'source-layer': 'cover', paint: { 'fill-antialias': false, 'fill-color': coverColor('kind') } },
      { ...over, id: 'over-lands', type: 'fill', 'source-layer': 'landuse', paint: { 'fill-color': c.protected, 'fill-opacity': 0.5, 'fill-antialias': false } },
      { ...over, id: 'over-water', type: 'fill', 'source-layer': 'water', filter: FILLED as FilterSpecification, paint: { 'fill-color': c.water } },
      { ...over, id: 'over-rivers', type: 'line', 'source-layer': 'water', minzoom: 5.500, filter: LINEAR as FilterSpecification, paint: { 'line-color': c.waterLine, 'line-width': 0.8 } },
      { id: 'region-fill', type: 'fill', source: 'states', maxzoom: 7, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': fade(3, 0.3, 5.500, 0.18, 7, 0) } },

      // Close up, outside Foray's own area
      { ...cover, id: 'far-cover', type: 'fill', 'source-layer': 'land_cover', paint: { 'fill-antialias': false, 'fill-color': coverColor('subtype') } },
      { ...cover, id: 'far-cover-sharp', type: 'fill', 'source-layer': 'cover', paint: { 'fill-antialias': false, 'fill-color': coverColor('kind') } },
      { ...base, id: 'far-land', type: 'fill', 'source-layer': 'land', filter: all(FILLED, among('subtype', 'forest', 'shrub', 'wetland', 'glacier')), paint: { 'fill-antialias': false, 'fill-color': coverColor('subtype') } },
      { source: 'us-lands', id: 'us-lands', type: 'fill', 'source-layer': 'lands', minzoom: 8, maxzoom: FULL_LAND_ZOOM, filter: all(['==', ['get', 'kind'], 'open'], ASHORE),
        paint: { 'fill-color': c.park, 'fill-opacity': 0.55, 'fill-antialias': false } },
      { ...base, minzoom: FULL_LAND_ZOOM, id: 'far-landuse', type: 'fill', 'source-layer': 'land_use', filter: all(FILLED, ASHORE, ['any', among('subtype', 'park', 'protected'), among('class', 'recreation_ground', 'golf_course', 'cemetery', 'school', 'university')]),
        paint: { 'fill-opacity': 0.55, 'fill-antialias': false, 'fill-color': ['match', ['get', 'class'], 'golf_course', c.golf, 'cemetery', c.cemetery, ['school', 'university'], c.school,
          ['match', ['get', 'subtype'], 'protected', c.protected, c.park]] } },
      farHabitat('mushrooms'), farHabitat('berries'), farHabitatEdge('mushrooms'), farHabitatEdge('berries'),
      { ...base, id: 'far-rivers', type: 'line', 'source-layer': 'water', filter: all(LINEAR, among('class', ...WATER)), paint: { 'line-color': c.waterLine, 'line-width': wide([[9, 0.5], [14, 1.600], [17, 4]]) } },
      { ...base, id: 'far-water', type: 'fill', 'source-layer': 'water', filter: all(FILLED, ['!', among('subtype', 'physical', 'human_made')]), paint: { 'fill-color': c.water } },
      { id: 'far-buildings', type: 'fill', source: 'us-buildings', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': c.building, 'fill-opacity': fade(14, 0, 15, 0.9) } },
      ...detailRoads('secondary', [[9, 0.500], [14, 4]], 9, false),
      ...detailRoads('primary', [[7, 0.500], [10, 1.200], [14, 5.500]], 7), ...detailRoads('trunk', [[5, 0.400], [9, 1.300], [14, 5.500]], 5), ...detailRoads('motorway', [[3, 0.400], [7, 1.200], [10, 2], [14, 5.500]], 3),
      ...roadSet('far', ways, 'segment', 'class'),
      { ...ways, id: 'far-trails', type: 'line', 'source-layer': 'segment', filter: trail, layout: shown('trails'), paint: dashes },

      // Foray's own area, covering whatever was drawn beneath it
      { id: 'home', type: 'fill', source: 'home', minzoom: DETAIL_ZOOM, paint: { 'fill-color': c.land, 'fill-antialias': false } },
      { ...near, id: 'cover', type: 'fill', 'source-layer': 'cover', paint: { 'fill-antialias': false, 'fill-color': coverColor('kind') } },
      { ...near, id: 'landuse', type: 'fill', 'source-layer': 'landuse', paint: { 'fill-opacity': 0.55, 'fill-antialias': false, 'fill-color':
        ['match', ['get', 'kind'], 'park', c.park, 'protected', c.protected, 'golf', c.golf, 'school', c.school, c.cemetery] } },
      ...habitat('mushrooms'), ...habitat('berries'),
      { ...near, id: 'water-line', type: 'line', 'source-layer': 'water', filter: all(LINEAR, among('kind', ...WATER)), paint: { 'line-color': c.waterLine, 'line-width': wide([[9, 0.5], [14, 1.600], [17, 4]]) } },
      { ...near, id: 'water', type: 'fill', 'source-layer': 'water', filter: FILLED as FilterSpecification, paint: { 'fill-color': c.water } },
      { ...near, id: 'buildings', type: 'fill', 'source-layer': 'buildings', minzoom: 14, paint: { 'fill-color': c.building, 'fill-opacity': fade(14, 0, 15, 0.9) } },
      { ...near, id: 'rail', type: 'line', 'source-layer': 'rail', paint: { 'line-color': c.rail, 'line-width': 1, 'line-dasharray': [4, 2] } },
      ...roadSet('near', near, 'roads', 'kind'),
      { ...near, id: 'trails', type: 'line', 'source-layer': 'paths', layout: shown('trails'), paint: dashes },

      { ...over, id: 'borders', type: 'line', 'source-layer': 'borders', maxzoom: 11, paint: { 'line-color': c.border, 'line-width': ['match', ['get', 'kind'], 'country', 1.600, 0.9], 'line-dasharray': [4, 2] } },

      // The route
      { id: 'avoid', type: 'fill', source: 'avoid', paint: { 'fill-color': '#c22f2f', 'fill-opacity': 0.18, 'fill-outline-color': '#c22f2f' } },
      { id: 'others', type: 'line', source: 'others', layout: ROUND, paint: { 'line-color': c.textSoft, 'line-width': 3.500, 'line-opacity': 0.5 } },
      { id: 'route-halo', type: 'line', source: 'route', layout: ROUND, paint: { 'line-color': c.halo, 'line-width': wide([[10, 6], [15, 11]]) } },
      { id: 'route', type: 'line', source: 'route', layout: ROUND, paint: { 'line-color': '#1257d6', 'line-width': wide([[10, 3.500], [15, 6.500]]), ...(theme === 'dark' && { 'line-color': '#6fa8ff' }) } },
      { id: 'route-arrows', type: 'symbol', source: 'route', minzoom: 11.500,
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 110, 'icon-image': `arrow-${theme}`, 'icon-size': 0.62, 'icon-allow-overlap': true } },

      // Names
      along('far-street-names', ways, 'segment', '@name', c.textSoft, 'Noto Sans Regular', all(away, ['==', ['get', 'subtype'], 'road'], ['!', trail]), 14),
      along('street-names', near, 'roads', 'name', c.textSoft, 'Noto Sans Regular', ['has', 'name'], 14),
      along('trail-names', near, 'paths', 'name', c.path, 'Noto Sans Italic', ['has', 'name'], 13),
      label('far-waters', base, 'water', '@name', all(FILLED, ['has', '@name'], ['!', among('subtype', 'human_made', 'physical')], apart), c.waterText, 'Noto Sans Italic', [[11, 10.500], [15, 14]], 12),
      label('waters', near, 'labels', 'name', among('kind', 'water'), c.waterText, 'Noto Sans Italic', [[11, 10.500], [15, 14]], 11.500),
      // Town parks only. A big forest spans many tiles and would be named in each, and it has a badge already.
      label('far-parks', base, 'land_use', '@name', all(FILLED, ['==', ['get', 'class'], 'park'], apart), c.parkText, 'Noto Sans Italic', [[10, 10.500], [15, 14]], FULL_LAND_ZOOM),
      label('parks', near, 'labels', 'name', among('kind', 'park'), c.parkText, 'Noto Sans Italic', [[10, 10.500], [15, 14]], 10.500),
      label('neighborhoods', near, 'labels', 'name', among('kind', 'neighborhood'), c.textSoft, 'Noto Sans Regular', [[12, 11], [15, 14]], 12),
      label('far-towns', { source: 'us-divisions' }, 'division', '@name', all(away, ['any', among('class', 'megacity', 'city', 'town', 'village'), ['all', ['>=', ['zoom'], 12], among('class', 'hamlet')]]), c.text, 'Noto Sans Medium', [[9, 11.500], [13, 15]], DETAIL_ZOOM),
      label('towns', near, 'labels', 'name', among('kind', 'town'), c.text, 'Noto Sans Medium', [[8, 12], [13, 18]], DETAIL_ZOOM),

      // Things to click
      badges('far-woods', detail, 'woods', all(away, ['any', ['>=', ['zoom'], 11], ['all', ['>=', ['zoom'], 9.500], ['>', ['get', 'size'], 20]], ['>', ['get', 'size'], 200]]), { image: 'forest', minzoom: 8, names: 10, layout: { ...shown('forest'), 'symbol-sort-key': ['-', 0, ['get', 'size']], 'icon-padding': 12 } }),
      badges('far-camps', base, 'infrastructure', all(away, among('class', 'camp_site')), { image: 'camp', name: '@name', minzoom: 12, names: 13, layout: shown('camp') }),
      badges('far-facilities', base, 'infrastructure', all(away, among('class', ...facilities), ['!', ['in', '"access":"private"', ['coalesce', ['get', 'source_tags'], '']]]), { image: ['get', 'class'], name: '@name', minzoom: 13, names: 15 }),
      badges('far-business', { source: 'us-places' }, 'place', all(away, ['!=', businessKind, ''], ['>=', ['get', 'confidence'], 0.8]), { image: businessKind, name: '@name', minzoom: 14, names: 15, layout: shown('food') }),
      badges('near-icons', near, 'points', among('kind', ...kinds), { minzoom: DETAIL_ZOOM, names: 13.500 }),
      badges('near-finds', near, 'points', among('kind', ...grounds), { minzoom: DETAIL_ZOOM, names: 24 }),
      badges('far-finds', { source: 'finds' }, null, among('kind', ...grounds), { minzoom: HABITAT_ZOOMS[0], names: 24 }),

      { id: 'town-names', type: 'symbol', source: 'towns', minzoom: 3.500, maxzoom: DETAIL_ZOOM, filter: ['<=', ['get', 'zoom'], ['zoom']] as unknown as FilterSpecification,
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Medium'], 'text-size': fade(4, 11, 9, 14), 'text-padding': 8, 'symbol-sort-key': ['get', 'zoom'] },
        paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.500 } },
      { id: 'region-names', type: 'symbol', source: 'regions', maxzoom: 6,
        // A phone showing the whole country only has room for short names.
        layout: { 'text-field': ['step', ['zoom'], ['format', ['get', 'name'], {}], 2.8, ['format', ['get', 'name'], { 'font-scale': 1 }, '\n', {}, ['get', 'note'], { 'font-scale': 0.72, 'text-font': ['literal', ['Noto Sans Regular']] }]] as unknown as ExpressionSpecification,
          'text-font': ['Noto Sans Medium'], 'text-size': fade(2, 10.5, 3, 13, 6, 18), 'text-max-width': ['step', ['zoom'], 5.5, 2.8, 9], 'text-allow-overlap': true },
        paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 2 } },
    ],
  };
}
