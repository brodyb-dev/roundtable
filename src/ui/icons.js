// icons.js – simple line icons as SVG text (24x24 grid, drawn with the
// current text color). They're fixed strings written by us, not user data.

const svg = (body) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS = {
  menu: svg('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  more: svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  pencil: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
  pin: svg('<path d="M12 17v5M9 3h6l-1 6 3 4H7l3-4z"/>'),
  gear: svg(
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  ),
  lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  pc: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  cloud: svg('<path d="M17.5 19H7a5 5 0 1 1 1-9.9A6 6 0 0 1 19.5 11 4 4 0 0 1 17.5 19z"/>'),
  alert: svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  send: svg('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  stop: svg('<rect x="7" y="7" width="10" height="10" rx="1"/>'),
  check: svg('<path d="M5 12l5 5L20 7"/>'),
  chevron: svg('<path d="m6 9 6 6 6-6"/>'),
  "chevron-left": svg('<path d="m15 6-6 6 6 6"/>'),
  "chevron-right": svg('<path d="m9 6 6 6-6 6"/>'),
  home: svg('<path d="M3 11 12 4l9 7"/><path d="M5 10v10h5v-6h4v6h5V10"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01"/>'),
  // A speech bubble centered on the 24 grid (the old one sat up and to the right).
  chat: svg('<path d="M12 4c4.97 0 9 3.36 9 7.5S16.97 19 12 19c-1.13 0-2.2-.17-3.2-.5L4 20l1.3-3.7C3.85 15 3 13.33 3 11.5 3 7.36 7.03 4 12 4z"/>'),
  columns: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>'),
  chart: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  note: svg('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>'),
  bookmark: svg('<path d="M6 3h12v18l-6-4-6 4z"/>'),
  clip: svg('<path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"/>'),
  arrowUp: svg('<path d="M12 19V5M5 12l7-7 7 7"/>'),
  folder: svg('<path d="M3 6h6l2 2h10v11H3z"/>'),
  image: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/>'),
  // A brain outline: two lobes and a center fold (our own drawing, no brand shapes).
  brain: svg('<path d="M12 5.72A3 3 0 0 0 6.26 7.4 3 3 0 0 0 4.38 12.78 3 3 0 0 0 6.74 17.89 2.8 2.8 0 0 0 12 18.66M12 5.72A3 3 0 0 1 17.74 7.4 3 3 0 0 1 19.62 12.78 3 3 0 0 1 17.26 17.89 2.8 2.8 0 0 1 12 18.66V5.72"/><path d="M7.4 8.8c0 1.4.9 2.2 2 2.2M5 13.2c1.6 0 2.6 1 2.6 2.4M16.6 8.8c0 1.4-.9 2.2-2 2.2M19 13.2c-1.6 0-2.6 1-2.6 2.4"/>'),
  flag: svg('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
  // Two people: the Agents link and the Team plan card.
  table: svg('<circle cx="12" cy="12" r="6"/><circle cx="12" cy="3.5" r="1.6"/><circle cx="20.5" cy="14" r="1.6"/><circle cx="3.5" cy="14" r="1.6"/><circle cx="12" cy="20.5" r="1.6"/>'),
  app: svg('<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 8h18M8 21h8M12 18v3"/>'),
  box: svg('<path d="M12 3 21 7.5v9L12 21 3 16.5v-9z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>'),
  train: svg('<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5"/><path d="M22 9v6"/>'),
  people: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14.5a5 5 0 0 1 4.5 5.5"/>'),
  download: svg('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 20h14"/>'),
};
