import type { Mode, Request } from './api';

export interface State extends Request { label: string | null; route: number }

export const MODES: Mode[] = ['mushrooms', 'berries', 'scenic'];
export const EXAMPLE: State = { lat: 41.2187, lon: -96.1655, miles: 4, mode: 'berries', label: 'Zorinsky Lake', route: 0 };

/** Everything needed to see the same loop again, in the address bar. */
export function toQuery(s: State): string {
  const q = new URLSearchParams({ at: `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`, mi: String(s.miles), find: s.mode });
  if (s.label) q.set('from', s.label);
  if (s.route) q.set('route', String(s.route + 1));
  return '?' + q.toString().replaceAll('%2C', ',');
}

/** Read a shared link, ignoring anything that doesn't make sense. */
export function fromQuery(query: string): State {
  const q = new URLSearchParams(query);
  const at = (q.get('at') ?? '').split(',').map(Number);
  if (at.length !== 2 || !at.every(Number.isFinite) || Math.abs(at[0]) > 90 || Math.abs(at[1]) > 180) return { ...EXAMPLE };
  const miles = Number(q.get('mi'));
  const mode = q.get('find') as Mode;
  const route = Number(q.get('route'));
  return {
    lat: at[0], lon: at[1],
    miles: miles >= 1 && miles <= 10 ? Math.round(miles * 2) / 2 : EXAMPLE.miles,
    mode: MODES.includes(mode) ? mode : EXAMPLE.mode,
    label: q.get('from')?.slice(0, 80) || null,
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
