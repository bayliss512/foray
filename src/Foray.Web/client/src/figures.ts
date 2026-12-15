/**
 * Line drawings of growth forms, not portraits of species: they show what sort of thing to look for.
 * Drawn on a 48-unit square. The first path of each is filled with a light tone.
 */
const FIGURE: Record<string, string> = {
  morel: '<path class="tone" d="M24 4c7 2 11 11 10 19-.5 4-5 6-10 6s-9.500-2-10-6C13 15 17 6 24 4z"/><path d="M20 10l4 4 4-4M17 17l4-3 3 5 4-5 4 4M16 23l4-4 4 5 4-5 4 4M19 28l-.5 12c0 3 2 4 5.500 4s5.500-1 5.500-4L29 28"/>',
  brain: '<path class="tone" d="M10 18c-2-7 5-13 12-12 6-3 16 1 16 9 3 6-2 13-9 12-6 3-19 2-19-9z"/><path d="M14 15c3-3 6 2 9-1s5-2 6 1 5 0 6 3M13 21c4-2 5 3 9 0s6 2 9-1 4 1 5-1M20 28l-2 11c0 3 12 3 12 0l-2-12"/>',
  shelf: '<path class="tone" d="M8 12c10-5 26-4 33 3-4 5-22 7-33 5z"/><path class="tone" d="M8 25c9-4 21-3 27 2-4 5-18 6-27 4z"/><path d="M8 4v40M4 4v40M14 14c7-2 15-2 21 1M13 27c5-1 11-1 16 1M8 37c5-2 12-1 16 1-4 3-10 4-16 3"/>',
  rosette: '<path class="tone" d="M24 42C10 42 4 33 7 24c2-9 9-15 17-15s16 6 17 15-4 18-17 18z"/><path d="M10 25c2-5 8-5 9 0M19 18c2-5 9-5 10 0M29 25c2-5 8-5 9 0M15 33c2-5 8-5 9 0M25 33c2-5 8-5 9 0M19 26c2-4 8-4 10 0M24 34v8"/>',
  oyster: '<path class="tone" d="M9 38C4 26 12 10 27 8c9-1 15 6 12 14-3 7-14 9-22 14z"/><path d="M12 37c4-9 12-14 24-19M13 37c5-7 12-11 23-13M11 36C13 25 19 17 31 12M9 38c2 2 6 1 8-2"/>',
  trumpet: '<path class="tone" d="M7 10c5-5 29-5 34 0-3 8-12 12-13 22l-1 12h-6l-1-12C19 22 10 18 7 10z"/><path d="M7 10c6 5 28 5 34 0M15 17c4 4 6 9 7 16M33 17c-4 4-6 9-7 16M24 15v18"/>',
  cluster: '<path class="tone" d="M14 18c0-7 4-12 10-12s10 5 10 12z"/><path class="tone" d="M3 27c0-5 3-9 8-9s8 4 8 9zM29 27c0-5 3-9 8-9s8 4 8 9z"/><path d="M22 18c0 9-1 17 0 25h4c1-8 0-16 0-25M10 27c0 7 4 12 9 16M13 27c1 5 4 10 9 14M35 27c-1 5-4 10-9 14M38 27c0 7-4 12-9 16"/>',
  puffball: '<circle class="tone" cx="24" cy="23" r="17"/><path d="M19 39c0 3 1 4 5 5 4-1 5-2 5-5M14 14l1 1M22 11l1 1M31 14l1 1M12 24l1 1M20 20l1 1M28 22l1 1M35 24l1 1M17 31l1 1M30 32l1 1"/>',
  teeth: '<path class="tone" d="M10 18C10 9 16 5 24 5s14 4 14 13c0 4-28 4-28 0z"/><path d="M11 19c0 9 0 14 1 18M15 21c0 9 0 14 1 20M19 21c0 10 0 16 1 22M24 21v23M29 21c0 10 0 16-1 22M33 21c0 9 0 14-1 20M37 19c0 9 0 14-1 18"/>',
  amanita: '<path class="tone" d="M7 19C7 10 14 4 24 4s17 6 17 15c-6 3-28 3-34 0z"/><path d="M21 21c0 6-1 11-2 16M27 21c0 6 1 11 2 16M19 27c3-2 7-2 10 0l1 3c-4-2-8-2-12 0zM14 36c0 6 4 8 10 8s10-2 10-8c-3 2-4 3-5 1-3 2-7 2-10 0-1 2-2 1-5-1zM16 11h.1M24 8h.1M31 12h.1M20 15h.1M28 16h.1"/>',
  parasol: '<path class="tone" d="M4 20C6 11 14 6 24 6s18 5 20 14c-7 3-33 3-40 0z"/><path d="M22 22l-1 21h6l-1-21M18 29c3 2 9 2 12 0M22 9h4M14 13l3 1M31 14l3-1M22 15l4 1M10 17l3 1M36 18l3-1"/>',
  bell: '<path class="tone" d="M24 3c8 2 10 14 10 25-5 2-15 2-20 0C14 17 16 5 24 3z"/><path d="M21 29l-1 15h8l-1-15M19 12l3 3M27 9l-3 3M18 20l4 3M30 18l-4 3M19 26l3-2M29 26l-3-2"/>',
  bolete: '<path class="tone" d="M6 19C6 10 14 5 24 5s18 5 18 14c0 2-3 4-6 4H12c-3 0-6-2-6-4z"/><path d="M9 23c0 4 5 5 15 5s15-1 15-5M18 28c-2 5-4 9-4 12 0 4 4 4 10 4s10 0 10-4c0-3-2-7-4-12M20 34l8 6M28 34l-8 6M14 26h.1M19 26h.1M24 26h.1M29 26h.1M34 26h.1"/>',
  gilled: '<path class="tone" d="M6 17C8 9 15 6 24 6s16 3 18 11c-4 4-32 4-36 0z"/><path d="M9 19c4 4 8 6 12 7M39 19c-4 4-8 6-12 7M15 20l7 6M20 20l3 6M28 20l-3 6M33 20l-7 6M21 26l-1 17c2 2 6 2 8 0l-1-17"/>',
  toothed: '<path class="tone" d="M6 15c3-7 11-9 18-9s15 2 18 9c-4 4-32 4-36 0z"/><path d="M10 18v5M14 19v7M18 20v7M30 20v7M34 19v7M38 18v5M21 20l-1 23c2 2 6 2 8 0l-1-23M24 20v4"/>',
  ear: '<path class="tone" d="M9 20C8 9 20 4 30 7s13 14 8 23-18 12-22 6c-3-4 1-7-2-9s-5-3-5-7z"/><path d="M15 19c1-6 9-9 14-6s6 10 2 15-9 6-11 3M4 43h40M21 18c3-1 5 1 5 4"/>',
  'cluster-berry': '<path class="tone" d="M24 14c9 0 13 5 12 13-1 9-6 17-12 17S13 36 12 27c-1-8 3-13 12-13z"/><path d="M18 20a4 4 0 1 0 .1 0M30 20a4 4 0 1 0 .1 0M24 26a4 4 0 1 0 .1 0M15 28a4 4 0 0 0 4 6M33 28a4 4 0 0 1-4 6M20 37a4 4 0 0 0 8 0M24 14V5M24 14c-3-5-8-6-12-4 3 4 8 6 12 4zM24 14c3-5 8-6 12-4-3 4-8 6-12 4z"/>',
  'round-berry': '<circle class="tone" cx="16" cy="32" r="10"/><circle class="tone" cx="34" cy="27" r="8"/><path d="M13 31l1.500-2.500L16 31l1.500-2.500L19 31M32 26l1.200-2 1.200 2 1.200-2M17 22C18 14 22 8 28 4M33 19c-1-6-2-11-5-15M28 4c5-2 11-1 15 3-5 4-11 2-15-3zM22 11C17 7 11 7 7 10c4 5 10 5 15 1z"/>',
  strawberry: '<path class="tone" d="M24 14c11-2 14 5 12 12-2 8-8 15-12 18-4-3-10-10-12-18-2-7 1-14 12-12z"/><path d="M24 14l-8-4M24 14l8-4M24 14V4M24 14l-10 4M24 14l10 4M19 24l.5 1M28 23l.5 1M23 29l.5 1M17 31l.5 1M30 31l.5 1M24 37l.5 1"/>',
  spray: '<path class="tone" d="M6 17c5-9 31-9 36 0-5 5-31 5-36 0z"/><path d="M24 44V28M24 28L10 17M24 28l-7-12M24 28V15M24 28l7-12M24 28l14-11M9 13h.1M14 10h.1M19 9h.1M24 8h.1M29 9h.1M34 10h.1M39 13h.1M16 14h.1M32 14h.1M24 13h.1M24 38c-5-4-10-4-14-1M24 38c5-4 10-4 14-1"/>',
  bunch: '<path class="tone" d="M13 17h22c1 10-5 20-11 27-6-7-12-17-11-27z"/><circle cx="17" cy="19" r="3.500"/><circle cx="24" cy="19" r="3.500"/><circle cx="31" cy="19" r="3.500"/><circle cx="20" cy="26" r="3.500"/><circle cx="28" cy="26" r="3.500"/><circle cx="24" cy="33" r="3.500"/><circle cx="24" cy="40" r="3"/><path d="M24 15V4M24 9c4-5 9-5 13-3-3 5-8 6-13 3z"/>',
  pawpaw: '<path class="tone" d="M12 23c4-8 22-10 27-3 5 8-3 20-14 21S8 32 12 23z"/><path d="M27 16c0-5-2-8-5-11M22 5C14 2 7 5 4 11c7 3 14 0 18-6zM18 27c2-3 6-5 9-5"/>',
};

export function figure(name: string, use: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('class', `figure ${use}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = FIGURE[name] ?? FIGURE.gilled;
  return svg;
}
export const FIGURES = Object.keys(FIGURE);
