// The phone's icons: 20 by 20, one stroke, drawn from the prototype.
const P = (d: string, w = 1.7): string =>
  `<svg class="ic" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const I = {
  more: '<svg class="ic" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>',
  back: P('<path d="M12 4.5L6.5 10l5.5 5.5"/>'),
  chev: P('<path d="M7.5 4.5L13 10l-5.5 5.5"/>'),
  mic: P('<rect x="7.2" y="2.4" width="5.6" height="9.4" rx="2.8"/><path d="M4.4 9.6a5.6 5.6 0 0011.2 0M10 15.2v2.4"/>'),
  send: P('<path d="M10 16V4.5M5 9l5-5 5 5"/>', 2),
  check: P('<path d="M4.5 10.4l3.6 3.6 7.4-8"/>', 2),
  mail: P('<rect x="3" y="4.5" width="14" height="11" rx="2.5"/><path d="M3.5 6.5L10 11l6.5-4.5"/>'),
  inbox: P('<path d="M3.5 11.5l2-6h9l2 6v3a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 3.5 14.5zM3.5 11.5h4l1 1.8h3l1-1.8h4"/>'),
  plus: P('<path d="M10 4.5v11M4.5 10h11"/>', 1.9),
  tune: P('<path d="M3.5 6h7M14 6h2.5M3.5 14h2.5M9.5 14h7"/><circle cx="12" cy="6" r="1.8"/><circle cx="7.5" cy="14" r="1.8"/>'),
  gear: P('<circle cx="10" cy="10" r="2.6"/><path d="M10 3v2M10 15v2M3 10h2M15 10h2M5 5l1.4 1.4M13.6 13.6L15 15M15 5l-1.4 1.4M6.4 13.6L5 15"/>'),
  away: P('<path d="M15.5 11.5A6.5 6.5 0 0 1 8.5 4.5a6.5 6.5 0 1 0 7 7z"/>'),
  awayon: P('<path d="M15.5 11.5A6.5 6.5 0 0 1 8.5 4.5a6.5 6.5 0 1 0 7 7z" fill="currentColor"/>'),
  sun: P('<circle cx="10" cy="10" r="3.2"/><path d="M10 3v1.8M10 15.2V17M3 10h1.8M15.2 10H17M5 5l1.3 1.3M13.7 13.7L15 15M5 15l1.3-1.3M13.7 6.3L15 5"/>'),
  screen: P('<rect x="3" y="4" width="14" height="9.5" rx="1.5"/><path d="M7 16.5h6M10 13.5v3"/>'),
  report: P('<path d="M5 17V3.5M5 4h9.5l-2 3.2 2 3.3H5"/>'),
  signout: P('<path d="M8 4H5.5A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8M12.5 6.5L16 10l-3.5 3.5M16 10H8.5"/>'),
  x: P('<path d="M5 5l10 10M15 5L5 15"/>'),
  globe: P('<circle cx="10" cy="10" r="6.5"/><path d="M3.5 10h13M10 3.5c2 2 2.800 4 2.800 6.500S12 14.500 10 16.500M10 3.500c-2 2-2.800 4-2.800 6.500S8 14.500 10 16.500"/>'),
  term: P('<rect x="3" y="4" width="14" height="12" rx="2.500"/><path d="M6.500 8.500l2.500 2-2.500 2M10.500 13h3"/>'),
  hand: P('<path d="M7 10V5a1.200 1.200 0 012.400 0v4M9.400 8.500V4a1.200 1.200 0 012.400 0v4.500M11.800 8.500V5.500a1.200 1.200 0 012.400 0V12c0 2.800-2 4.500-4.500 4.500S6 15 5 13l-1-2a1.200 1.200 0 012-1l1 1"/>'),
  stop: P('<rect x="5.500" y="5.500" width="9" height="9" rx="2"/>'),
  search: P('<circle cx="9" cy="9" r="5"/><path d="M13 13l3.5 3.5"/>'),
};
