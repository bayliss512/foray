/** Every symbol Foray draws, on the map and in the interface. Drawn on a 24-unit square, as outlines. */
export const ICON = {
  mushroom: '<path d="M3 12.500C3 7 7 3.500 12 3.500s9 3.500 9 9c0 1-4 1.800-9 1.800s-9-.8-9-1.800z"/><path d="M9.500 14.300c.4 2.700-.5 4.400-.7 5.700 1.500 1 5 1 6.400 0-.2-1.300-1.100-3-.7-5.700"/>',
  berry: '<circle cx="8" cy="15" r="4"/><circle cx="16" cy="16.500" r="4"/><path d="M8.500 11c.8-3.500 3-6 6-7.500M15.800 12.500c0-3.500-.4-6-1.300-9M14.500 3.500c2.200-1 4.300-.6 5.500.8-1.700 1.600-4 1.500-5.500-.8z"/>',
  scenic: '<path d="M2.500 17 9 7l4.200 6.200L15.500 10l6 7z"/><circle cx="17.500" cy="5.500" r="2"/><path d="M3 20.500h18"/>',
  forest: '<path d="M12 2.500 6.500 10H9l-4.500 6.500h15L15 10h2.500z"/><path d="M12 16.500V21.500"/>',
  camp: '<path d="M12 4.500 3 19.500h18z"/><path d="M12 12.500 8.500 19.500h7zM10.500 2.500 12 4.500l1.500-2"/>',
  parking: '<path d="M8.500 20V4.500h4.800a4.700 4.700 0 0 1 0 9.400H8.500"/>',
  coffee: '<path d="M4.500 9h12v5.500a4.500 4.500 0 0 1-4.500 4.500H9a4.500 4.500 0 0 1-4.500-4.500zM16.500 10.500h1.300a2.400 2.400 0 0 1 0 4.800h-1.400"/><path d="M8 6c-.8-1 .8-1.500 0-2.800M12.500 6c-.8-1 .8-1.500 0-2.800"/>',
  food: '<path d="M7 3v18M4.500 3v4.500C4.500 9 5.600 10 7 10s2.500-1 2.500-2.500V3M17 21v-7h-2.500V8c0-3 1-5 2.500-5z"/>',
  toilets: '<circle cx="7.500" cy="4.500" r="1.700"/><circle cx="16.500" cy="4.500" r="1.700"/><path d="M5 9h5v5.500H9V21H6v-6.500H5zM16.500 8.500 13.500 16h1.800v5h2.400v-5h1.800z"/>',
  water: '<path d="M12 3c3.500 4.500 6 7.700 6 11a6 6 0 0 1-12 0c0-3.300 2.500-6.500 6-11z"/>',
  groceries: '<path d="M4 8h16l-1.600 11.500H5.600zM8.500 8 11 3M15.500 8 13 3"/>',
  view: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>',
  spot: '<path d="M12 3.500l2.600 5.500 6 .8-4.400 4.200 1.100 6L12 17.100 6.700 20l1.100-6L3.400 9.800l6-.8z"/>',
  route: '<circle cx="6" cy="18.500" r="2.500"/><circle cx="18" cy="5.500" r="2.500"/><path d="M8.500 18.500H15a3.300 3.300 0 0 0 0-6.500H9a3.300 3.300 0 0 1 0-6.500h6.500"/>',
  book: '<path d="M4 5.500C6.500 4 9.500 4 12 5.800 14.500 4 17.500 4 20 5.500V19c-2.500-1.400-5.500-1.400-8 .4-2.500-1.800-5.500-1.800-8-.4zM12 5.800v13.600"/>',
  pin: '<path d="M12 21.500c-4-4.800-6.500-8.200-6.500-11.500a6.500 6.500 0 0 1 13 0c0 3.300-2.500 6.700-6.500 11.500z"/><circle cx="12" cy="10" r="2.300"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3.500 12 8.500 4.700 8.500-4.700M3.500 16l8.500 4.700 8.500-4.700"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 20.500c.8-4 4-6 8-6s7.200 2 8 6"/>',
  search: '<circle cx="10.500" cy="10.500" r="6.500"/><path d="m15.500 15.500 5 5"/>',
  close: '<path d="M5.500 5.500l13 13M18.500 5.500l-13 13"/>',
  locate: '<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  hide: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM4 3.500l16 17"/>',
  flag: '<path d="M6 21.500V3.500h12l-3 4 3 4H6"/>',
  through: '<circle cx="12" cy="12" r="4"/><path d="M2 12h6M16 12h6"/>',
  avoid: '<circle cx="12" cy="12" r="8.500"/><path d="m6 6 12 12"/>',
  copy: '<rect x="8.500" y="8.500" width="12" height="12" rx="1.500"/><path d="M15.500 8.500v-5h-12v12h5"/>',
  sun: '<circle cx="12" cy="12" r="4.500"/><path d="M12 2v2.500M12 19.500V22M2 12h2.500M19.500 12H22M5 5l1.800 1.800M17.200 17.200 19 19M19 5l-1.800 1.800M6.800 17.200 5 19"/>',
  moon: '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.700 2.200c-.8.5-1.200 1-1.200 2M12 16.800v.1"/>',
  edit: '<path d="M4 20l1-4.500L16.500 4 20 7.500 8.500 19z"/>',
} as const;
export type IconName = keyof typeof ICON;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICON[name];
  return svg;
}

/** Places drawn on the map, with the color of their badge. */
export const BADGES = {
  mushrooms: ['mushroom', '#b3401a'], berries: ['berry', '#8a1f5c'], forest: ['forest', '#2e6b3a'], camp: ['camp', '#7a4a1e'],
  parking: ['parking', '#1f5fa8'], coffee: ['coffee', '#6b4a2f'], treats: ['coffee', '#6b4a2f'], food: ['food', '#b0581a'],
  groceries: ['groceries', '#4c6b1f'], toilets: ['toilets', '#44586b'], drinking_water: ['water', '#1b7f95'],
} as const satisfies Record<string, readonly [IconName, string]>;
export type Badge = keyof typeof BADGES;

/** Draw every badge once, ready to hand to the map whenever its style changes. */
export async function drawBadges(): Promise<Map<string, ImageData>> {
  const size = 52, done = new Map<string, ImageData>();
  await Promise.all(Object.entries(BADGES).map(async ([kind, [name, color]]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-5 -5 34 34" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="16" fill="#fff"/><circle cx="12" cy="12" r="14.300" fill="${color}"/><g stroke="#fff" stroke-width="1.900" transform="translate(2.200 2.200) scale(.82)">${ICON[name]}</g></svg>`;
    const image = new Image(size, size);
    image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    await image.decode();
    const g = Object.assign(document.createElement('canvas'), { width: size, height: size }).getContext('2d')!;
    g.drawImage(image, 0, 0);
    done.set(kind, g.getImageData(0, 0, size, size));
  }));
  return done;
}
