import { describe, expect, it } from 'vitest';
import { duration, EXAMPLE, fromQuery, miles, percentages, toQuery } from './state';

describe('shared links', () => {
  it('survive a round trip', () => {
    const state = { lat: 41.25, lon: -96.01, miles: 6.5, mode: 'mushrooms' as const, label: 'Elmwood Park & ravine', route: 2 };
    expect(fromQuery(toQuery(state))).toEqual(state);
  });
  it('fall back to the example when the start is missing or broken', () => {
    for (const q of ['', '?at=hello', '?at=41', '?at=999,0', '?at=41,NaN']) expect(fromQuery(q)).toEqual(EXAMPLE);
  });
  it('repair bad distances, modes and route numbers', () => {
    expect(fromQuery('?at=41.2,-96&mi=900&find=gold&route=77')).toMatchObject({ miles: 4, mode: 'berries', route: 0 });
  });
});

describe('wording', () => {
  it('formats distances and times', () => {
    expect(miles(6437)).toBe('4.0 mi');
    expect(miles(30)).toBe('under 0.1 mi');
    expect(miles(0)).toBe('0.0 mi');
    expect(duration(6437, 20)).toBe('1 hr 20 min');
    expect(duration(4828, 20)).toBe('1 hr');
    expect(duration(6437, 10)).toBe('40 min');
  });
  it('makes percentages add up', () => {
    expect(percentages([1, 1, 1]).reduce((a, b) => a + b)).toBe(100);
    expect(percentages([0.5, 0.5, 0])).toEqual([50, 50, 0]);
  });
});
