// İnce çizgili satır içi SVG ikonlar (stroke = currentColor).

const NS = 'http://www.w3.org/2000/svg';

const PATHS = {
  minus: ['M3 8h10'],
  plus: ['M8 3v10', 'M3 8h10'],
  reset: ['M3.2 8a4.8 4.8 0 1 0 1.5-3.5', 'M3 2.6v2.6h2.6'],
  pause: ['M5.8 3.5v9', 'M10.2 3.5v9'],
  bg: ['M2.5 4.5h8v6h-8z', 'M5.5 7.5h8v5h-8z'],
  play: ['M5 3.4v9.2L12.4 8z'],
  fullscreen: ['M2.8 6V2.8H6', 'M10 2.8h3.2V6', 'M13.2 10v3.2H10', 'M6 13.2H2.8V10'],
  close: ['M3.5 3.5l9 9', 'M12.5 3.5l-9 9'],
  back: ['M13 8H3.5', 'M7.5 4L3.5 8l4 4'],
  search: ['M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10z', 'M10.8 10.8L14 14'],
  note: ['M4 2.5h5.2L12 5.3v8.2H4z', 'M9 2.5v3.2h3', 'M6 8.6h4', 'M6 11h2.8'],
  collapse: ['M4 10l4-4 4 4'],
  expand: ['M4 6l4 4 4-4'],
  external: ['M9.5 2.8h3.7v3.7', 'M13.2 2.8L7.6 8.4', 'M11.5 9.5v3.2a.5.5 0 0 1-.5.5H3.3a.5.5 0 0 1-.5-.5V5a.5.5 0 0 1 .5-.5h3.2'],
};

/**
 * @param {keyof typeof PATHS} name
 * @param {number} [stroke]
 */
export function icon(name, stroke = 1.5) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(stroke));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of PATHS[name] || []) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
