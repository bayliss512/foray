import { describe, expect, it } from 'vitest';
import type { Guide } from './api';
import { findSpecies, nationwide, seasonPicks, spans } from './guide';
import { eligible, never } from './national';
import { phone } from './results';
import { duration, fromQuery, miles, newTrip, percentages, toQuery } from './state';

describe('shared links', () => {
  it('survive a round trip', () => {
    const trip = { ...newTrip(), start: { lat: 41.25, lon: -96.01, label: 'Elmwood Park & ravine' }, miles: 6.5, route: 2,
      through: [{ lat: 41.26, lon: -96.02 }, { lat: 41.27, lon: -96.03 }], end: { lat: 41.2, lon: -96 }, avoid: [{ lat: 41.21, lon: -96.1 }], avoidBare: true };
    expect(fromQuery(toQuery(trip))).toEqual(trip);
  });
  it('are empty without a start', () => {
    expect(toQuery(newTrip())).toBe('');
    for (const q of ['', '?at=hello', '?at=41', '?at=999,0', '?at=41,NaN']) expect(fromQuery(q)).toEqual(newTrip());
  });
  it('repair bad distances, modes, points and route numbers', () => {
    expect(fromQuery('?at=41.2,-96&mi=900&find=gold&route=77&via=41.3,-96;nope;41.4,-96&end=x')).toMatchObject(
      { miles: 4, mode: 'mushrooms', route: 0, through: [{ lat: 41.3, lon: -96 }, { lat: 41.4, lon: -96 }], end: null });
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
  it('joins months into seasons, across the new year', () => {
    expect(spans([4, 5])).toBe('April to May');
    expect(spans([1, 2, 10, 11, 12])).toBe('October to February');
    expect(spans([5, 9, 10])).toBe('May, September to October');
    expect(spans([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toBe('All year');
  });
  it('formats US phone numbers and leaves others alone', () => {
    expect(phone('+14025551234')).toBe('(402) 555-1234');
    expect(phone('+442071234567')).toBe('+442071234567');
  });
});

describe('what is in season', () => {
  const entry = (id: string, group: string, use: string, seen: number, months: number[]) => ({ id, group, use, regions: { plains: { seen, months } } });
  const guide = { species: [entry('galerina', 'mushrooms', 'deadly', 999, [12]), entry('turkey-tail', 'mushrooms', 'inedible', 700, [12]), entry('oyster', 'mushrooms', 'eaten', 200, [9, 12]),
    entry('chicken', 'mushrooms', 'eaten', 400, [9]), entry('persimmon', 'berries', 'eaten', 50, [9]), entry('morel', 'mushrooms', 'eaten', 230, [4])] } as unknown as Guide;
  const ids = (month: number) => seasonPicks(guide, 'plains', month).now.map((s) => s.id);
  it('puts food first and never suggests anything poisonous', () => expect(ids(12)).toEqual(['oyster', 'turkey-tail']));
  it('mixes the kinds', () => expect(ids(9)).toEqual(['chicken', 'persimmon', 'oyster']));
  it('looks ahead when nothing is out, past the end of the year', () => {
    expect(seasonPicks(guide, 'plains', 1)).toMatchObject({ now: [], next: { species: { id: 'morel' }, month: 4 } });
    expect(seasonPicks(guide, 'plains', 10)).toMatchObject({ now: [], next: { species: { id: 'oyster' }, month: 12 } });
  });
  it('speaks for the whole country only when half of it agrees', () => {
    const regions = [{ id: 'a' }, { id: 'b' }, { id: 'c' }], at = (...months: number[]) => ({ seen: 10, months });
    const us = nationwide({ regions, species: [{ id: 'wide', regions: { a: at(5, 6), b: at(6) } }, { id: 'local', regions: { c: at(6) } }] } as unknown as Guide);
    expect(us.species.map((s) => s.regions.us)).toEqual([{ seen: 20, months: [6] }, { seen: 10, months: [] }]);
  });
});

describe('finding guide entries by name', () => {
  const entry = (id: string, name: string, latin: string) => ({ id, name, latin, photo: { shows: latin } });
  const guide = { species: [entry('false-morel', 'False morels', 'Gyromitra'), entry('morel', 'Morels', 'Morchella'), entry('lion', "Lion's mane and kin", 'Hericium'),
    entry('oyster', 'Oyster mushrooms', 'Pleurotus'), entry('chicken', 'Chicken of the woods', 'Laetiporus'), entry('blackberry', 'Wild blackberries', 'Rubus'), entry('akala', 'ʻĀkala (Hawaiian raspberry)', 'Rubus hawaiensis')] } as unknown as Guide;
  const ids = (q: string) => findSpecies(guide, q).map((m) => m.species.id);
  it('puts the closest name first', () => expect(ids('morel')).toEqual(['morel', 'false-morel']));
  it('forgives plurals, punctuation, accents and an extra "mushroom"', () => {
    for (const q of ['lions mane', "Lion's mane", 'lions mane mushroom']) expect(ids(q)).toEqual(['lion']);
    for (const q of ['blackberry', 'blackberri', 'blackberries']) expect(ids(q)).toEqual(['blackberry']);
    expect(ids('akala')).toEqual(['akala']);
    expect(ids('morel mushrooms')).toEqual(['morel', 'false-morel']);
  });
  it('finds scientific names, and only from the start of a word', () => {
    expect(ids('pleurotus')).toEqual(['oyster']);
    for (const q of ['orel', '', '  ', '?']) expect(ids(q)).toEqual([]);
  });
  it('is not sure about half a word, which may be a town', () => {
    expect(findSpecies(guide, 'chic')[0].sure).toBe(false);
    expect(findSpecies(guide, 'chicken')[0].sure).toBe(true);
  });
});

describe('where foraging can count outside Omaha', () => {
  it('needs a park, recreation ground or named protected area', () => {
    expect(eligible({ subtype: 'park', class: 'park' })).toBe(true);
    expect(eligible({ subtype: 'protected', class: 'nature_reserve', '@name': 'A preserve' })).toBe(true);
    expect(eligible({ subtype: 'protected', class: 'nature_reserve' })).toBe(false);
    expect(eligible({ kind: 'open', name: 'Monterey Bay National Marine Sanctuary' })).toBe(false);
    expect(eligible({ subtype: 'protected', class: 'nature_reserve', '@name': 'Point Lobos State Marine Reserve' })).toBe(false);
    expect(eligible({ subtype: 'residential', class: 'residential' })).toBe(false);
  });
  it('never includes farmland, tribal land, golf courses or cemeteries', () => {
    for (const p of [{ class: 'farmland' }, { class: 'aboriginal_land' }, { subtype: 'golf' }, { class: 'cemetery' }]) expect(never(p)).toBe(true);
  });
});
