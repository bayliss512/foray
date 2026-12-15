export type Mode = 'mushrooms' | 'berries' | 'scenic';
export interface Point { lat: number; lon: number }
export interface Place extends Point { name: string | null; kind: string }
export interface Spot extends Point {
  title: string; reason: string; kind: string; at: number; length: number; park: string | null; website: string | null;
}
export interface Route {
  length: number; trailShare: number; sidewalkShare: number; streetShare: number; bareLength: number;
  repeatedShare: number; habitatLength: number; isLoop: boolean;
  spots: Spot[]; stops: Place[]; legs: { name: string; length: number }[]; parks: string[]; line: Point[];
}
export interface Plan { mode: Mode; miles: number; start: Point; routes: Route[]; note: string | null; suggestions: Place[] }
export interface Request extends Point { miles: number; mode: Mode }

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
  throw new Problem('server', 'Something went wrong while planning that loop. Try again in a moment.');
}

const post = (url: string, body: unknown, signal?: AbortSignal) =>
  send(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });

const only = ({ lat, lon, miles, mode }: Request): Request => ({ lat, lon, miles, mode });

export const plan = async (request: Request, signal: AbortSignal): Promise<Plan> => (await post('/api/loops', only(request), signal)).json();
export const search = async (q: string, signal: AbortSignal): Promise<Place[]> => (await send(`/api/search?q=${encodeURIComponent(q)}`, { signal })).json();
export const gpx = async (request: Request, route: number): Promise<Blob> => (await post(`/api/gpx?route=${route}`, only(request))).blob();
