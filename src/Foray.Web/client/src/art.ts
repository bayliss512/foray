/** Foray's illustrations, drawn as SVG on a 48-unit square. Icons that only label a button are in icons.ts. */
const cap = (d: string, gills: string, color: string, light: string, shine: string) =>
  `<path d="${gills}" fill="#f3cf9f"/><path d="${d}" fill="${color}"/><path d="${shine}" fill="none" stroke="${light}" stroke-width="2.400" stroke-linecap="round"/>`;
const drupe = ([x, y, c]: [number, number, string]) => `<circle cx="${x}" cy="${y}" r="5.100" fill="${c}"/><circle cx="${x - 1.500}" cy="${y - 1.600}" r="1.200" fill="#e6bdf0"/>`;
const fir = (x: number, y: number, s: number, dark: string, light: string, trunk = '#7a4e2b') => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-2 30h4v7h-4z" fill="${trunk}"/>
  <path d="M0 0 8 12H4.500L11 22H6.500L13 32h-26l6.500-10H-11L-4.500 12H-8z" fill="${dark}"/><path d="M0 0v32h-13l6.500-10H-11L-4.500 12H-8z" fill="${light}"/></g>`;

export const ART = {
  mushroom: `<path d="M30.500 44c.9-4 .7-7 .2-11h5.800c-.3 4-.2 7 .9 11-2 1.300-5 1.300-6.900 0z" fill="#fbe9cb"/>
    ${cap('M25.500 34c0-6 3.700-10 8.300-10S42.500 28 42.500 34c-4.500 1.800-12.500 1.800-17 0z', 'M25.500 34c4.500 1.800 12.500 1.800 17 0-1.500 2.600-4.800 3.700-8.500 3.700S27 36.600 25.500 34z', '#ef9a35', '#ffd08a', 'M29.500 30.500c.6-1.900 1.800-3 3.300-3.400')}
    <path d="M13.800 44.500c1.200-6 .9-12.500-.2-18.500h11.800c-1.200 6-1.100 12.500.6 18.500-3.200 2-9 2-12.200 0z" fill="#fff3dc"/><path d="M22 30c-.6 5-.4 10 .6 14.800 1.300-.1 2.500-.1 3.400-.4-1.600-5.900-1.700-12.400-.6-18.400z" fill="#ead2a8"/>
    ${cap('M3.500 27.500C3.500 14 10.500 5.500 19.500 5.500S35.500 14 35.500 27.500c-8.700 3.200-23.300 3.200-32 0z', 'M3.500 27.500c8.700 3.200 23.300 3.200 32 0-2.600 4-8.400 5.800-16 5.800s-13.400-1.800-16-5.800z', '#cf4526', '#ff9d78', 'M9 21c1.100-5 3.800-8.700 7.600-10')}`,
  berry: `<path d="M24 17C18 18.500 12.500 16 10.500 10 16.500 7.500 22 10 24 17z" fill="#4f9a45"/><path d="M24 17c6 1.500 11.500-1 13.500-7C31.500 7.500 26 10 24 17z" fill="#3a7f3c"/><path d="M24 17c-.5-4.500.3-8.500 2.800-12" fill="none" stroke="#3a6b34" stroke-width="2.200" stroke-linecap="round"/>
    ${([[17, 21, '#8c3aa8'], [31, 21, '#6a2688'], [24, 20, '#9c49b8'], [13.500, 28, '#7a2f98'], [34.500, 28, '#5a1f78'], [20.500, 28, '#9340b0'], [27.500, 28, '#7d309a'], [17, 35, '#73298f'], [31, 35, '#571d73'], [24, 35.500, '#8636a4'], [21, 41, '#64247f'], [27.500, 41, '#571d73']] as [number, number, string][]).map(drupe).join('')}`,
  forest: `${fir(32.500, 10, 0.9, '#2c6b41', '#3f8752')}${fir(17, 4, 1.08, '#1f5736', '#34784a')}`,
  camp: `<path d="M24 8.500 44.500 41h-41z" fill="#e0742a"/><path d="M24 8.500 44.500 41H31z" fill="#bd5618"/><path d="M24 19 32 41H16z" fill="#4a2716"/><path d="M24 19c-.8 8-3.500 16-8 22h4.500c3-6 4-14 3.500-22z" fill="#ffd9a0"/>
    <path d="M24 8.500V3.500l7 2.300-7 2.700" fill="#f2b632"/><path d="M2.500 41h43" stroke="#4d8a3f" stroke-width="3.200" stroke-linecap="round"/>`,
  scenic: `<circle cx="34.500" cy="12.500" r="6.500" fill="#f5b73a"/><path d="M2.500 38 17 14l9.500 15 5.500-7.500L45.500 38z" fill="#5b8fa8"/><path d="M17 14l5.300 8.400-3.300 2.600-2.600-2.500-3 3L11.500 23z" fill="#f4f8f2"/><path d="M2.500 38c9-5.500 18-5 24-2s12 3 19 0v5.500h-43z" fill="#4d8a3f"/>`,
  parking: `<path d="M22 30h4v15h-4z" fill="#8a6a48"/><rect x="8" y="4" width="32" height="29" rx="7" fill="#2f6fb5"/><path d="M19.500 27V11h6.200a5.200 5.200 0 0 1 0 10.400h-6.200" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
  coffee: `<path d="M34 21h3.500a6.500 6.500 0 0 1 0 13H33" fill="none" stroke="#a4632f" stroke-width="4"/><path d="M7 17h28v15a11 11 0 0 1-11 11h-6A11 11 0 0 1 7 32z" fill="#bd7a42"/><path d="M7 17h28v5H7z" fill="#5a3420"/><path d="M16 12c-3-3 2-4 0-8M25 12c-3-3 2-4 0-8" fill="none" stroke="#b9a48c" stroke-width="2.600" stroke-linecap="round"/>`,
  treats: `<path d="M14 23h20L24 45z" fill="#dca055"/><path d="M19 23l7.500 16M29 23l-7.500 16" stroke="#b57a35" stroke-width="1.800"/><circle cx="17.500" cy="18" r="7.500" fill="#f3a7b5"/><circle cx="30.500" cy="18" r="7.500" fill="#fff0cf"/><circle cx="24" cy="11" r="7.500" fill="#9b5a3c"/>`,
  food: `<circle cx="24" cy="25" r="18" fill="#f6ead2"/><circle cx="24" cy="25" r="12.500" fill="#fffaf0"/><path d="M19 15v20M16 15v5.500a3 3 0 0 0 6 0V15M31 35V15c-3 1.500-4 5-4 11h4" fill="none" stroke="#a8552a" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"/>`,
  groceries: `<path d="M13 21c0-9 3-14 11-14s11 5 11 14" fill="none" stroke="#8a5a2e" stroke-width="3.200"/><circle cx="18" cy="19" r="6" fill="#cf4526"/><circle cx="29" cy="18.500" r="6" fill="#7fb04a"/><path d="M5.500 21h37l-4 20a3 3 0 0 1-3 2.500h-23a3 3 0 0 1-3-2.500z" fill="#d49a4c"/><path d="M8 29h32M9.500 36h29" stroke="#a86f2c" stroke-width="2.200"/>`,
  toilets: `<rect x="4" y="6" width="40" height="36" rx="8" fill="#2f7f7a"/><circle cx="16" cy="15" r="3.600" fill="#fff"/><circle cx="32" cy="15" r="3.600" fill="#fff"/><path d="M11 21h10v8h-2v8h-6v-8h-2zM32 20l6 11h-3v6h-6v-6h-3z" fill="#fff"/>`,
  water: `<path d="M24 4c8 10 14 16.500 14 24.500a14 14 0 0 1-28 0C10 20.500 16 14 24 4z" fill="#2f95b8"/><path d="M16.500 29c.3 4 2.500 6.800 6 7.800" fill="none" stroke="#c9eef8" stroke-width="3" stroke-linecap="round"/>`,
  leaf: `<path d="M8 40C6 20 18 7 41 7c1 23-10 35-29 33z" fill="#5a9c46"/><path d="M8 42C15 30 22 23 33 15M17 31l-1-9M23 25l10 1" fill="none" stroke="#dcefc6" stroke-width="2.200" stroke-linecap="round"/>`,
} as const;
export type ArtName = keyof typeof ART;

const NS = 'http://www.w3.org/2000/svg';
function drawing(viewBox: string, inside: string, className: string): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  svg.innerHTML = inside;
  return svg;
}
export const art = (name: ArtName) => drawing('0 0 48 48', ART[name], 'art');

/** A place on the map, as a cut-out sticker: the drawing over a pale outline of itself, so it stands out on any ground. */
export function sticker(name: ArtName, size: number): string {
  const outline = ART[name].replace(/ (fill|stroke|stroke-width)="[^"]*"/g, '');
  return `<svg xmlns="${NS}" width="${size}" height="${size}" viewBox="-4 -4 56 56"><g fill="#fffdf5" stroke="#1d2b2238" stroke-width="8" stroke-linejoin="round" stroke-linecap="round" transform="translate(0 1)">${outline}</g>
    <g fill="#fffdf5" stroke="#fffdf5" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">${outline}</g>${ART[name]}</svg>`;
}

/** A strip of forest floor at dusk, behind a panel's title. What grows in front depends on the panel. */
const SCENES: Record<string, [ArtName, number, number, number][]> = {  // drawing, left, top, scale
  plan: [['camp', 222, 44, 0.9], ['mushroom', 280, 50, 0.78]], guide: [['berry', 196, 54, 0.62], ['mushroom', 228, 32, 1.2], ['mushroom', 290, 58, 0.62]],
  pins: [['leaf', 232, 60, 0.5], ['berry', 272, 42, 0.94]], about: [['mushroom', 220, 48, 0.82], ['berry', 274, 46, 0.86]],
  welcome: [['mushroom', 34, 30, 1.200], ['camp', 150, 48, 0.8], ['berry', 226, 46, 0.84], ['mushroom', 292, 24, 1.350], ['mushroom', 96, 60, 0.55]],
};
export function scene(name: string): SVGSVGElement {
  const firs = (xs: number[], y: number, s: number, dark: string, light: string) => xs.map((x, i) => fir(x, y + (i % 3) * 5, s * (1 + (i % 2) * 0.22), dark, light, dark)).join('');
  const grass = Array.from({ length: 46 }, (_, i) => `M${i * 8.500} 100q${(i % 3) - 2} -${5 + ((i * 7) % 6)} ${(i % 5) - 2} -${9 + ((i * 5) % 7)}`).join('');
  return drawing('0 0 380 96', `<circle cx="172" cy="17" r="10" fill="#f7dc9a" opacity=".9"/>
    <path d="M0 66C60 40 110 52 170 48s120-26 210-6v54H0z" fill="#27563d"/>${firs([8, 34, 62, 92, 124, 156, 188, 222, 252, 284, 314, 346, 372], 24, 0.9, '#1d4a34', '#235540')}
    <path d="M0 82c70-14 130-4 200-8s120-12 180-4v26H0z" fill="#2f6b41"/>${(SCENES[name] ?? []).map(([a, x, y, s]) => `<g transform="translate(${x} ${y}) scale(${s})"><g class="grows">${ART[a]}</g></g>`).join('')}
    <path d="${grass}" fill="none" stroke="#4f9150" stroke-width="2" stroke-linecap="round"/>`, 'scene');
}
