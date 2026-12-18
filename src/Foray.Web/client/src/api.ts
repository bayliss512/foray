export type Mode = 'mushrooms' | 'berries' | 'scenic';
export interface Point { lat: number; lon: number }
/** Contact details and notes, where the data has them: address, phone, website, category, access, fee, note. */
export type Details = Record<string, string>;
export interface Place extends Point { name: string | null; kind: string; details?: Details | null }
export interface Stop extends Place { at: number; off: number }
export interface Parking extends Place { name: string; distance: number }
export interface PinFields extends Point { name: string; note: string; kind: string }
export interface Pin extends PinFields { id: number }
export interface Me { user: string | null; pins: Pin[] }
export interface Meta { area: string; bounds: [number, number, number, number]; kilometers: number; sights: number; release: string; tiles: string }
export interface Geography { states: GeoJSON.FeatureCollection<GeoJSON.Geometry, { code: string; name: string }>; towns: [name: string, lon: number, lat: number, zoom: number][] }
export interface Sighting { seen: number; months: number[] }
/** A public domain photo, and exactly which species it shows. Unconfirmed means only the photographer has identified it. */
export interface Photo { shows: string; by: string; width: number; height: number; source: string; unconfirmed?: boolean }
export interface Species {
  id: string; group: 'mushrooms' | 'berries' | 'plants'; name: string; latin: string; use: 'eaten' | 'caution' | 'inedible' | 'poisonous' | 'deadly';
  habitat: string; look: string; confused: string; cooking: string | null; introduced: boolean; photos: string; photo: Photo; regions: Record<string, Sighting>;
}
export interface Region { id: string; name: string; states: string[] }
export interface Guide { regions: Region[]; species: Species[] }
export interface Spot extends Point {
  title: string; reason: string; kind: string; at: number; length: number; park: string | null; website: string | null;
}
export interface Route {
  length: number; trailShare: number; sidewalkShare: number; streetShare: number; bareLength: number;
  repeatedShare: number; habitatLength: number; isLoop: boolean; shape: 'loop' | 'out-and-back' | 'one-way';
  spots: Spot[]; stops: Stop[]; legs: { name: string; length: number }[]; parks: string[]; line: Point[];
}
export interface Plan { mode: Mode; miles: number; start: Point; routes: Route[]; note: string | null; suggestions: Place[] }
export interface Request extends Point { miles: number; mode: Mode; through: Point[]; end: Point | null; avoid: Point[]; avoidBare: boolean }

/** A failure with words worth showing. */
export class Problem extends Error {
  constructor(readonly code: string, message: string, readonly suggestions: Place[] = []) { super(message); }
}

async function send(url: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new Problem('offline', "Foray can't reach its server. Check your connection, then try again.");
  }
  if (response.ok) return response;
  const body = await response.json().catch(() => ({}));
  if (response.status === 422 || response.status === 429) throw new Problem(body.code, body.detail, body.suggestions);
  throw new Problem('server', 'Something went wrong on the server. Try again in a moment.');
}

const post = (url: string, body: unknown, signal?: AbortSignal) =>
  send(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });

const json = <T>(r: Response): Promise<T> => r.json();
const only = ({ lat, lon, miles, mode, through, end, avoid, avoidBare }: Request): Request => ({ lat, lon, miles, mode, through, end, avoid, avoidBare });

export const plan = async (request: Request, signal: AbortSignal) => json<Plan>(await post('/api/loops', only(request), signal));
/** Local puts places where routes work first. */
export const search = async (q: string, local: boolean, signal: AbortSignal) => json<Place[]>(await send(`/api/search?q=${encodeURIComponent(q)}&local=${local}`, { signal }));
export const gpx = async (request: Request, route: number) => (await post(`/api/gpx?route=${route}`, only(request))).blob();
export const parking = async ({ lat, lon }: Point) => json<Parking[]>(await post('/api/parking', { lat, lon }));
export const meta = async () => json<Meta>(await send('/api/meta'));
export const geography = async () => json<Geography>(await send('/api/states'));
/** Roughly where this visitor is, going by their internet address. */
export const here = async () => (await json<{ at: Point | null }>(await send('/api/here'))).at;
export const guide = async () => json<Guide>(await send('/api/guide'));

export const me = async () => json<Me>(await send('/api/me'));
export const signIn = async (username: string, password: string, isNew: boolean) =>
  json<Me>(await post(`/api/account/${isNew ? 'register' : 'login'}`, { username, password }));
export const signOut = () => post('/api/account/logout', {});
export const deleteAccount = (password: string) => post('/api/account/delete', { password });
export const addPin = async (pin: PinFields) => json<Pin>(await post('/api/pins', pin));
export const changePin = async (id: number, pin: PinFields) =>
  json<Pin>(await send(`/api/pins/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pin) }));
export const removePin = (id: number) => send(`/api/pins/${id}`, { method: 'DELETE' });
