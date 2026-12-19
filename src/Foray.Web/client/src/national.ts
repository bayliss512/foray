import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { addProtocol } from 'maplibre-gl';
import { FetchSource, PMTiles, Protocol } from 'pmtiles';

/**
 * The map outside Omaha. Foray hosts its own zoomed-out map; from zoom 9 the detail streams from Overture's
 * ready-made tiles. Habitat is worked out here in the browser, by the same rules as data/weights.json.
 */

type Box = [west: number, south: number, east: number, north: number];
export type Ground = 'mushrooms' | 'berries';
export interface Find { kind: Ground; lon: number; lat: number; z: number; name: string | null }

const protocol = new Protocol();
const themes = new Map<string, PMTiles>();
let home: Box = [0, 0, 0, 0], address = '';
const finds = new Map<string, Find[]>();
let onFinds = () => {}, onTrouble = () => {};

/** Foray's own tiles of public land, used where Overture's leave out what the land is. They start at zoom 8, and the last zoom is enlarged. */
const lands = new PMTiles('/map/us-lands.pmtiles'), LANDS_FROM = 8, FULL_LAND_ZOOM = 13;
// The server has a sharper copy with more zooms when there's room for it, so the file says how far it goes.
const landsTop = lands.getHeader().then((h) => h.maxZoom, () => 11);
/**
 * Foray's own land cover at full detail, as sharp as Omaha's, where the server has the file. Overture's ready-made
 * tiles squeeze fields into soft blobs, so they only stand in where it doesn't reach: zoom 9, and everywhere if the file is missing.
 */
const cover = new PMTiles('/map/us-cover.pmtiles');
// The zoom it starts at, or never when it's missing.
const coverFrom = cover.getHeader().then((h) => h.minZoom, () => Infinity);
/** Overture's base tiles stop at zoom 13. Closer habitat tiles draw a part of one, enlarged. */
const BASE_ZOOM = 13;
/**
 * From this zoom, habitat is drawn from the four base tiles one zoom deeper, because Overture's zoomed-out tiles merge
 * and drop small woods and streams. Zoom 12 gets the full detail of zoom 13. Going deeper still, or starting farther
 * out, took about 100 tile downloads per pan.
 */
const DETAILED_FROM = 11;

const TILE = 512;
/** Habitat is drawn from zoom 10, and closer than Overture's land data goes, so edges stay crisp when zoomed in. */
export const HABITAT_ZOOMS = [10, 15] as const;
/** Markers for the best spots are worked out at these zooms only; closer ones would only repeat them. */
export const FIND_ZOOMS = [10, 13] as const;

export function startNational(options: { tiles: string; home: Box; onFinds(): void; onTrouble(): void }) {
  ({ home, tiles: address, onFinds, onTrouble } = options);
  addProtocol('pmtiles', protocol.tile);
  addProtocol('us', async ({ url }) => {
    const [theme, z, x, y] = url.slice('us://'.length).split('/');
    // A copy, because the map hands its tiles over to a worker and the shared one would be emptied.
    return { data: (await tile(theme, +z, +x, +y))?.slice(0) ?? new ArrayBuffer(0) };
  });
  // Land cover: layer 'cover' from Foray's own file, or layer 'land_cover' from Overture's where the file doesn't reach.
  addProtocol('cover', async ({ url }) => {
    const [z, x, y] = url.slice('cover://'.length).split('/').map(Number);
    if (atHome(z, x, y)) return { data: new ArrayBuffer(0) };
    if (z >= await coverFrom) return { data: (await cover.getZxy(z, x, y))?.data.slice(0) ?? new ArrayBuffer(0) };
    return { data: (await tile('base', z, x, y))?.slice(0) ?? new ArrayBuffer(0) };
  });
  addProtocol('habitat', async ({ url }) => {
    const { hostname, pathname, searchParams } = new URL(url.replace('habitat://', 'https://'));
    const [z, x, y] = pathname.slice(1).split('/').map(Number);
    return { data: await habitat(hostname as Ground, z, x, y, searchParams) };
  });
}

/** Tiles wholly inside Foray's own detailed area aren't fetched: its own map covers them. */
function atHome(z: number, x: number, y: number): boolean {
  const n = 2 ** z, lon = (i: number) => (i / n) * 360 - 180;
  const lat = (j: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  return lon(x) >= home[0] && lon(x + 1) <= home[2] && lat(y + 1) >= home[1] && lat(y) <= home[3];
}

// The map and the habitat layer want the same tiles at the same time, so recent ones are kept.
const recent = new Map<string, Promise<ArrayBuffer | null>>();

function tile(theme: string, z: number, x: number, y: number): Promise<ArrayBuffer | null> {
  if (atHome(z, x, y)) return Promise.resolve(null);
  const key = `${theme}/${z}/${x}/${y}`;
  let found = recent.get(key);
  if (!found) {
    let file = themes.get(theme);
    if (!file) themes.set(theme, file = new PMTiles(new FetchSource(`${address}/${theme}.pmtiles`)));
    found = file.getZxy(z, x, y).then((t) => t?.data ?? null, (error) => {
      recent.delete(key);
      onTrouble();
      throw error;
    });
    recent.set(key, found);
    if (recent.size > 96) recent.delete(recent.keys().next().value!);
  }
  return found;
}

// Habitat --------------------------------------------------------------------------------------------

const NEVER_CLASSES = new Set(['farmland', 'farmyard', 'orchard', 'vineyard', 'cemetery', 'grave_yard', 'industrial', 'commercial',
  'retail', 'construction', 'aboriginal_land', 'landfill', 'quarry', 'religious']);
const NEVER_SUBTYPES = new Set(['golf', 'military', 'education', 'medical']);
type Test = (p: Record<string, unknown>) => boolean;

/** Marine sanctuaries and reserves are named protected areas, but they're open water, not land to walk. */
const marine: Test = (p) => /marine/i.test(String(p.name ?? p['@name'] ?? ''));
/** Where foraging points may count: mapped parks, recreation grounds and named protected areas on land. */
export const eligible: Test = (p) => !marine(p) && (p.kind === 'open' || (p.subtype === 'park' && p.class === 'park') || p.class === 'recreation_ground'
  || (p.subtype === 'protected' && p.class !== 'aboriginal_land' && !!p['@name']));
export const never: Test = (p) => p.kind === 'never' || NEVER_CLASSES.has(String(p.class)) || NEVER_SUBTYPES.has(String(p.subtype));

function canvas() {
  const c = new OffscreenCanvas(TILE, TILE), g = c.getContext('2d', { willReadFrequently: true })!;
  g.lineJoin = g.lineCap = 'round';
  return g;
}

/** Where another tile sits relative to this one: times > 1 when it's larger and this is a part of it, < 1 when it's a part of this. */
interface Within { times: number; x: number; y: number }
const WHOLE: Within = { times: 1, x: 0, y: 0 };

function trace(g: OffscreenCanvasRenderingContext2D, feature: VectorTileFeature, at = WHOLE) {
  const s = (TILE / feature.extent) * at.times;
  for (const ring of feature.loadGeometry()) {
    ring.forEach((p, i) => (i ? g.lineTo(p.x * s - at.x * TILE, p.y * s - at.y * TILE) : g.moveTo(p.x * s - at.x * TILE, p.y * s - at.y * TILE)));
    if (feature.type === 3) g.closePath();
  }
}

async function habitat(mode: Ground, z: number, x: number, y: number, options: URLSearchParams): Promise<ArrayBuffer> {
  // The base tiles to draw from: this one, a part of a larger one when zoomed in past them, or the detailed ones inside it.
  const bases: { z: number; x: number; y: number; at: Within }[] = [];
  if (z >= BASE_ZOOM) {
    const times = 2 ** (z - BASE_ZOOM), bx = Math.floor(x / times), by = Math.floor(y / times);
    bases.push({ z: BASE_ZOOM, x: bx, y: by, at: { times, x: x - bx * times, y: y - by * times } });
  } else {
    const n = z >= DETAILED_FROM ? 2 : 1;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++)
      bases.push({ z: z + Math.log2(n), x: x * n + i, y: y * n + j, at: { times: 1 / n, x: -i / n, y: -j / n } });
  }
  const lz = Math.min(Math.max(z, LANDS_FROM), await landsTop), times = 2 ** (z - lz), across = Math.floor(x / times), down = Math.floor(y / times);
  const [coarse, ...found] = await Promise.all([z < FULL_LAND_ZOOM && !atHome(z, x, y) ? lands.getZxy(lz, across, down) : undefined,
    ...bases.map((b) => tile('base', b.z, b.x, b.y))]);
  const parts = bases.flatMap((b, i) => found[i] ? [{ layers: new VectorTile(new PbfReader(new Uint8Array(found[i]!))).layers, at: b.at }] : []);
  const out = canvas(), key = `${mode}/${z}/${x}/${y}`;
  if (parts.length) {
    const inBase = parts[0].at;
    const owned = z >= FULL_LAND_ZOOM ? parts[0].layers.land_use : coarse && new VectorTile(new PbfReader(new Uint8Array(coarse.data))).layers.lands;
    const at: Within = z >= FULL_LAND_ZOOM ? inBase : { times, x: x - across * times, y: y - down * times };
    const latitude = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z)));
    const meters = (40_075_016 * Math.cos(latitude)) / 2 ** z / TILE;
    /** Fill everything that passes, grown outward by some distance on the ground. */
    const paint = (grow: number, ...wanted: [layer: string, test: Test][]) => {
      const g = canvas();
      g.lineWidth = Math.max(0.01, (2 * grow) / meters);
      for (const [name, test] of wanted) {
        const from = name === 'land_use' ? [{ layer: owned, at }] : parts.map((p) => ({ layer: p.layers[name], at: p.at }));
        for (const { layer, at: where } of from) {
          for (let i = 0; i < (layer?.length ?? 0); i++) {
            const f = layer!.feature(i);
            if (f.type === 1 || !test(f.properties)) continue;
            g.beginPath();
            trace(g, f, where);
            if (f.type === 3) g.fill('evenodd');
            if (grow) g.stroke();
          }
        }
      }
      return g.canvas;
    };
    const cut = (g: OffscreenCanvasRenderingContext2D, how: GlobalCompositeOperation, shape: OffscreenCanvas) => {
      g.globalCompositeOperation = how;
      g.drawImage(shape, 0, 0);
    };
    const copy = (from: OffscreenCanvas) => { const g = canvas(); g.drawImage(from, 0, 0); return g; };
    const of = (...kinds: string[]): Test => (p) => kinds.includes(String(p.subtype));
    const water = (...kinds: string[]): Test => (p) => kinds.includes(String(p.class));

    const ground = copy(paint(mode === 'mushrooms' ? 20 : 30, ['land_cover', of('forest')], ['land', of('forest')]));
    if (mode === 'berries') cut(ground, 'destination-in', paint(30, ['land_cover', of('shrub', 'grass')], ['land', of('shrub', 'grass')]));
    cut(ground, 'destination-in', paint(0, ['land_use', eligible]));
    cut(ground, 'destination-out', paint(0, ['land_use', never], ['water', water('lake', 'pond', 'reservoir', 'river', 'oxbow', 'water')]));
    const strong = mode === 'mushrooms'
      ? paint(100, ['water', water('stream', 'river', 'oxbow')], ['land', of('wetland')]) : paint(30, ['land', of('shrub')]);
    const best = copy(ground.canvas);
    cut(best, 'destination-in', strong);

    // Away from water, woods are only fair for mushrooms. For berries, any wooded edge is worth marking.
    if (z <= FIND_ZOOMS[1]) finds.set(key, marks(mode === 'mushrooms' ? best : ground, mode === 'mushrooms' ? ground : null, mode, z, x, y, owned, at));
    const color = `#${options.get('color')}`, hatched = options.get('fill') === 'hatch';
    if (options.get('best') !== '1') { tint(ground, color, hatched); out.globalAlpha = 0.45; out.drawImage(ground.canvas, 0, 0); out.globalAlpha = 1; }
    tint(best, color, hatched);
    out.drawImage(best.canvas, 0, 0);
    if (finds.size > 200) finds.delete(finds.keys().next().value!);
    onFinds();
  }
  return (await out.canvas.convertToBlob()).arrayBuffer();
}

function tint(g: OffscreenCanvasRenderingContext2D, color: string, hatched: boolean) {
  g.globalCompositeOperation = 'source-in';
  if (!hatched) g.fillStyle = color;
  else {
    const c = new OffscreenCanvas(8, 8), p = c.getContext('2d')!;
    p.strokeStyle = color;
    p.lineWidth = 1.8;
    for (const shift of [-8, 0, 8]) { p.moveTo(shift - 1, 9); p.lineTo(shift + 9, -1); }
    p.stroke();
    g.fillStyle = g.createPattern(c, 'repeat')!;
  }
  g.fillRect(0, 0, TILE, TILE);
}

/**
 * Where to put markers: one for each well-filled square of the tile on the best ground. A tile with none gets a
 * single marker on its lesser ground, unless that covers nearly everything, when a marker would say nothing.
 */
function marks(best: OffscreenCanvasRenderingContext2D, lesser: OffscreenCanvasRenderingContext2D | null, kind: Ground, z: number, x: number, y: number, parks?: VectorTile['layers'][string], within = WHOLE): Find[] {
  const cells = 4, size = TILE / cells, found: Find[] = [];
  const named: { name: string; shape: VectorTileFeature }[] = [];
  for (let i = 0; i < (parks?.length ?? 0); i++) {
    const shape = parks!.feature(i), name = shape.properties['@name'] ?? shape.properties.name;
    if (shape.type === 3 && eligible(shape.properties) && name) named.push({ name: String(name), shape });
  }
  const add = (at: [number, number]) => {
    const n = 2 ** z, lon = ((x + at[0] / TILE) / n) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + at[1] / TILE)) / n))) * 180) / Math.PI;
    if (lon > home[0] && lon < home[2] && lat > home[1] && lat < home[3]) return;
    const probe = canvas();
    const inside = named.find(({ shape }) => { probe.beginPath(); trace(probe, shape, within); return probe.isPointInPath(at[0], at[1], 'evenodd'); });
    found.push({ kind, lon, lat, z, name: inside?.name ?? null });
  };
  /** The densest spot in a square, always on the ground itself. Closer samples find narrow strips beside streams. */
  const densest = (pixels: Uint8ClampedArray, step: number, column: number, row: number) => {
    let most = 0, filled = 0, spot: [number, number] = [0, 0];
    for (let j = 16; j <= size - 16; j += step)
      for (let i = 16; i <= size - 16; i += step) {
        let sum = 0;
        const cx = column * size + i, cy = row * size + j;
        for (let dy = -12; dy <= 12; dy += 4) for (let dx = -12; dx <= 12; dx += 4) sum += pixels[((cy + dy) * TILE + cx + dx) * 4 + 3] > 100 ? 1 : 0;
        filled += sum;
        if (sum > most && pixels[(cy * TILE + cx) * 4 + 3] > 100) { most = sum; spot = [cx, cy]; }
      }
    return { most, filled, spot };
  };
  const squares = (g: OffscreenCanvasRenderingContext2D, step: number) => {
    const pixels = g.getImageData(0, 0, TILE, TILE).data;
    return Array.from({ length: cells * cells }, (_, i) => densest(pixels, step, i % cells, Math.floor(i / cells)));
  };
  for (const s of squares(best, 8)) if (s.most >= 20) add(s.spot);
  if (!found.length && lesser) {
    const all = squares(lesser, 32), samples = cells * cells * 16 * 49, covered = all.reduce((sum, s) => sum + s.filled, 0) / samples;
    const top = all.reduce((a, b) => (b.filled > a.filled ? b : a));
    if (top.most >= 38 && top.filled >= 420 && covered < 0.8) add(top.spot);
  }
  return found;
}

export const findsAt = (z: number): Find[] => [...finds.values()].flat().filter((f) => f.z === z);
