import type { Mode, Point, Request } from './api';

/** What the person has asked for. With no start there is no route. */
export interface Trip extends Omit<Request, 'lat' | 'lon'> { start: (Point & { label: string | null }) | null; route: number }

export const MODES: Mode[] = ['mushrooms', 'berries', 'scenic'];
export const MOST_POINTS = 5;
export const newTrip = (): Trip => ({ start: null, miles: 4, mode: 'mushrooms', through: [], end: null, avoid: [], avoidBare: false, route: 0 });

const write = (p: Point) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
function read(text: string | null): Point | null {
  const at = (text ?? '').split(',').map(Number);
  return text && at.length === 2 && at.every(Number.isFinite) && Math.abs(at[0]) <= 90 && Math.abs(at[1]) <= 180 ? { lat: at[0], lon: at[1] } : null;
}
const readAll = (text: string | null) => (text ?? '').split(';').map(read).filter((p): p is Point => p !== null).slice(0, MOST_POINTS);

/** Everything needed to see the same route again, in the address bar. Empty when there's no route. */
export function toQuery(t: Trip): string {
  if (!t.start) return '';
  const q = new URLSearchParams({ at: write(t.start), mi: String(t.miles), find: t.mode });
  if (t.start.label) q.set('from', t.start.label);
  if (t.through.length) q.set('via', t.through.map(write).join(';'));
  if (t.end) q.set('end', write(t.end));
  if (t.avoid.length) q.set('avoid', t.avoid.map(write).join(';'));
  if (t.avoidBare) q.set('sidewalks', '1');
  if (t.route) q.set('route', String(t.route + 1));
  return '?' + q.toString().replaceAll('%2C', ',').replaceAll('%3B', ';');
}

/** Read a shared link, ignoring anything that doesn't make sense. */
export function fromQuery(query: string): Trip {
  const q = new URLSearchParams(query), trip = newTrip();
  const at = read(q.get('at')), miles = Number(q.get('mi')), mode = q.get('find') as Mode, route = Number(q.get('route'));
  if (!at) return trip;
  return {
    start: { ...at, label: q.get('from')?.slice(0, 80) || null },
    miles: miles >= 1 && miles <= 10 ? Math.round(miles * 2) / 2 : trip.miles,
    mode: MODES.includes(mode) ? mode : trip.mode,
    through: readAll(q.get('via')), end: read(q.get('end')), avoid: readAll(q.get('avoid')), avoidBare: q.get('sidewalks') === '1',
    route: route >= 1 && route <= 3 ? Math.floor(route) - 1 : 0,
  };
}

export const MILE = 1609.344;

export function miles(meters: number): string {
  const value = meters / MILE;
  return value > 0 && value < 0.05 ? 'under 0.1 mi' : `${value.toFixed(1)} mi`;
}

/** 20 minutes a mile walking, 10 running: round numbers people can adjust in their heads. */
export function duration(meters: number, minutesPerMile: number): string {
  const minutes = Math.max(5, Math.round((meters / MILE) * minutesPerMile / 5) * 5);
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min` : `${minutes / 60} hr`;
}

/** Whole percentages that always add up to 100. */
export function percentages(shares: number[]): number[] {
  const total = shares.reduce((a, b) => a + b, 0) || 1;
  const exact = shares.map((s) => (s / total) * 100);
  const whole = exact.map(Math.floor);
  const order = exact.map((v, i) => [v - whole[i], i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0, left = 100 - whole.reduce((a, b) => a + b, 0); i < left; i++) whole[order[i][1]]++;
  return whole;
}
