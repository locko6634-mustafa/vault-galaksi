// Çalışma alanı ikonları (16x16, stroke = currentColor).
const NS = 'http://www.w3.org/2000/svg';

const PATHS = {
  files: ['M2.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h4.5a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z'],
  search: ['M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10z', 'M10.8 10.8L14 14'],
  tag: ['M2.5 2.5h5.2l6 6-5.2 5.2-6-6z', 'M5.3 5.3h.01'],
  bookmark: ['M4.5 2.5h7v11L8 10.8l-3.5 2.7z'],
  bookmarkOn: ['M4.5 2.5h7v11L8 10.8l-3.5 2.7z', 'M6 5h4', 'M6 7h4'],
  link: ['M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.7.7', 'M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.7-.7'],
  backlink: ['M13 8H5', 'M8 5L5 8l3 3', 'M3 3.5v9'],
  outline: ['M3 4h10', 'M5 8h8', 'M7 12h6'],
  galaxy: ['M8 9.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z', 'M2 8c0-1.7 2.7-3 6-3s6 1.3 6 3-2.7 3-6 3-6-1.3-6-3z'],
  file: ['M4 2.5h5.2L12 5.3v8.2H4z', 'M9 2.5v3.2h3'],
  folder: ['M2.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h4.5a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z'],
  newNote: ['M4 2.5h5.2L12 5.3v8.2H4z', 'M8 7v4', 'M6 9h4'],
  newFolder: ['M2.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h4.5a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z', 'M8 7.5v4', 'M6 9.5h4'],
  chevron: ['M6 4l4 4-4 4'],
  lock: ['M4.5 7.5h7v5.5h-7z', 'M6 7.5V5.5a2 2 0 0 1 4 0v2'],
  close: ['M4 4l8 8', 'M12 4l-8 8'],
  back: ['M13 8H3.5', 'M7.5 4L3.5 8l4 4'],
  forward: ['M3 8h9.5', 'M8.5 4l4 4-4 4'],
  settings: ['M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M8 1.8v1.6', 'M8 12.6v1.6', 'M1.8 8h1.6', 'M12.6 8h1.6', 'M3.6 3.6l1.1 1.1', 'M11.3 11.3l1.1 1.1', 'M3.6 12.4l1.1-1.1', 'M11.3 4.7l1.1-1.1'],
  command: ['M5 3a2 2 0 1 0 0 4h6a2 2 0 1 0 0-4 2 2 0 0 0-2 2v6a2 2 0 1 0 2-2H5a2 2 0 1 0 2 2V5a2 2 0 0 0-2-2z'],
  calendar: ['M3 4h10v9H3z', 'M3 7h10', 'M5.5 2.5v3', 'M10.5 2.5v3'],
  sidebarLeft: ['M2.5 3.5h11v9h-11z', 'M6 3.5v9'],
  sidebarRight: ['M2.5 3.5h11v9h-11z', 'M10 3.5v9'],
  more: ['M4 8h.01', 'M8 8h.01', 'M12 8h.01'],
  caseSensitive: ['M2.5 12l2.5-7 2.5 7', 'M3.3 10h3.4', 'M12.5 8.5v3.5', 'M12.5 9.8a1.6 1.6 0 1 0-1.6 1.7'],
  wholeWord: ['M2 11.5v1.5h12v-1.5', 'M4 10l1.4-5 1.6 4 1.6-4L10 10'],
  regex: ['M11 3v5', 'M8.8 4.3l4.4 2.4', 'M13.2 4.3L8.8 6.7', 'M4 12.5h.01'],
  history: ['M3.2 8a4.8 4.8 0 1 0 1.5-3.5', 'M3 2.6v2.6h2.6', 'M8 5.5V8l1.8 1.2'],
  trash: ['M3 4.5h10', 'M6.5 4.5V3h3v1.5', 'M4.5 4.5l.6 9h5.8l.6-9'],
};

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
