import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";

// Faces, icons and the marks of the ways in, moved out of start.ts to keep each file under 400 lines.
const P = (d: Dyn, w = 1.7) => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const I = { tick: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>', 1.9), up: P('<path d="M8 13V3.5M3.8 7.4L8 3.2l4.2 4.2"/>', 1.9) };
export const face = (k: Dyn, s = 30, state = 'idle') => {
  const inner = (globalThis as Dyn).VyFaces?.face ? (globalThis as Dyn).VyFaces.face(k, { size: s, state }) : '';
  return `<span class="vf" data-agent="${k}" data-size="${s}" data-state="${state}" style="--s:${s}px">${inner}</span>`;
};
export const person = (k: Dyn, s = 28) => ((globalThis as Dyn).VyFaces?.person ? (globalThis as Dyn).VyFaces.person(k, { size: s }) : `<span style="display:block;width:${s}px;height:${s}px"></span>`);
/* ---------- icons and marks (L56: a standard control is an icon with a tooltip) ---------- */
export const IC = {
  folder: P('<path d="M2.5 5.2a1.5 1.5 0 011.5-1.5h2.5l1.4 1.6H12a1.5 1.5 0 011.5 1.5v4.5a1.5 1.5 0 01-1.5 1.5H4a1.5 1.5 0 01-1.5-1.5z"/>'),
  back: P('<path d="M9.5 3.5L5 8l4.5 4.5"/>'), plus: P('<path d="M8 3.5v9M3.5 8h9"/>'), x: P('<path d="M4 4l8 8M12 4l-8 8"/>'),
  bell: P('<path d="M4 11.5V7.5a4 4 0 018 0v4l1 1H3z"/><path d="M6.8 14h2.4"/>'),
  swap: P('<path d="M4 6h8M10 3.8L12.2 6 10 8.2M12 10H4M6 7.8L3.8 10 6 12.2"/>'),
  phone: P('<rect x="4.5" y="2" width="7" height="12" rx="1.8"/><path d="M7 12.2h2"/>'),
  people: P('<circle cx="6" cy="6" r="2.2"/><path d="M2 13c.4-2.2 2-3.2 4-3.2s3.6 1 4 3.2"/><path d="M10.5 4.2a2.1 2.1 0 010 3.6M11.5 10c1.4.3 2.2 1.3 2.5 3"/>'),
  server: P('<rect x="2.5" y="3" width="11" height="4" rx="1.4"/><rect x="2.5" y="9" width="11" height="4" rx="1.4"/><path d="M5 5h.01M5 11h.01"/>'),
  disk: P('<ellipse cx="8" cy="4.5" rx="5" ry="2"/><path d="M3 4.5v7c0 1.1 2.2 2 5 2s5-.9 5-2v-7M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>'),
  hist: P('<path d="M2.7 8a5.3 5.3 0 101.6-3.8M2.5 2.8v2.6h2.6M8 5v3.2l2 1.2"/>'),
  help: P('<circle cx="8" cy="8" r="5.5"/><path d="M6.4 6.5a1.7 1.7 0 113 1c-.6.4-1.4.8-1.4 1.6M8 11.2h.01"/>'),
  copy: P('<rect x="5.5" y="5.5" width="7.5" height="8" rx="1.6"/><path d="M10.5 5.5V4A1.5 1.5 0 009 2.5H4.5A1.5 1.5 0 003 4v5.5A1.5 1.5 0 004.5 11H5.5"/>'),
};
const MK = (d: Dyn, stroke?: Dyn) => `<svg class="mk" viewBox="0 0 24 24" ${stroke ? 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"' : 'fill="currentColor"'}>${d}</svg>`;
const MARKS: Record<string, Dyn> = {
  Google: MK('<path d="M21.35 11.1H12.18v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"/>'),
  Apple: MK('<path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/>'),
  Microsoft: MK('<path d="M3 3h8.5v8.5H3zM12.5 3H21v8.5h-8.5zM3 12.5h8.5V21H3zM12.5 12.5H21V21h-8.5z"/>'),
  Password: MK('<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.500 3.500 0 017 0v2.500"/>', 1),
  GitHub: MK('<circle cx="12" cy="12" r="8.500"/><path d="M10 9.500L7.500 12 10 14.500M14 9.500l2.500 2.500-2.500 2.500"/>', 1),
  Passkey: MK('<circle cx="8.5" cy="12" r="4"/><path d="M12.5 12H21M18 12v3M21 12v2"/>', 1),
};
/* These marks are drawn by hand for the prototype. In the real build they are each vendor's own mark, with the same tooltip and aria-label. */
const TIP: Record<string, Dyn> = { Password: 'Sign in with a password', GitHub: 'Continue with GitHub', Passkey: 'Use a passkey' };
export const mk = (act: Dyn, v: Dyn, tip?: Dyn, extra = '') => `<button class="sr-mk${extra}" data-a="${act}" data-v="${v}" title="${E(tip || TIP[v])}" aria-label="${E(tip || TIP[v])}">${MARKS[v === 'an email link' ? 'Email link' : v]}</button>`;
export const ib = (a: Dyn, icon: Dyn, tip: Dyn, attrs = '') => `<button class="sr-ib" data-a="${a}" ${attrs} title="${E(tip)}" aria-label="${E(tip)}">${icon}</button>`;
