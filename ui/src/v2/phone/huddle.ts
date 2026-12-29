// The huddle band in the room, and the call screen for a scheduled one. What is said lands in the chat; Leave writes one summary with Undo for each change. Pure functions of the data.
import { mdHtml } from '../md.ts';
import { CastName } from '../cast.ts';
import { esc } from '../esc.ts';
import { I } from './icons.ts';
import { named, nameOf, who } from './threads.ts';
import type { Huddle, Ring } from './types.ts';

const E = esc;

export interface HuddleUi {
  agenda: boolean;
}

const msg = (by: string, text: string, at?: string): string =>
  by === 'jordan'
    ? `<div class="ms me"><div class="ms-t">${E(text)}</div></div>`
    : `<div class="ms" data-k="${E(by)}"><div class="ms-m">${who(by, 22)}<b>${E(nameOf(by))}</b>${at ? `<span>${E(at)}</span>` : ''}</div><div class="ms-t md">${mdHtml(text, { name: named() })}</div></div>`;

export function viewHuddle(h: Huddle, u: HuddleUi): string {
  const said = h.lines.slice(0, h.said);
  const last = said[said.length - 1];
  const sp = last?.[0];
  const band = h.ended
    ? ''
    : `<div class="hb vg vg-card"><div class="hb-r"><button class="hb-fs" data-a="agenda" aria-label="Agenda" title="Agenda">${h.people.map((k) => `<span class="hb-w${k === sp ? ' on' : ''}" data-k="${E(k)}">${who(k, 32, k === sp ? 'awake' : 'listening')}</span>`).join('')}</button><span class="sp"></span><button class="hb-b${h.muted ? ' on' : ''}" data-a="hmute" aria-pressed="${h.muted}">${h.muted ? 'Unmute' : 'Mute'}</button><button class="hb-b lv" data-a="hleave">Leave</button></div><button class="hb-c" data-a="agenda">${last ? `<b>${E(nameOf(last[0]))}</b> ${E(last[1])}` : 'Listening.'}</button></div>`;
  const summary = h.ended
    ? `<div class="hs"><div class="hs-h">${I.mic}<b>Huddle ended.</b><span>${h.changes.length ? (h.changes.length === 1 ? 'One thing changed.' : h.changes.length + ' things changed.') : 'Nothing changed.'}</span></div>${h.changes.map((c) => `<div class="hs-r${c.undone ? ' off' : ''}"><span>${E(c.text)}</span><button data-a="hundo" data-t="${E(c.text)}">${c.undone ? 'Redo' : 'Undo'}</button></div>`).join('')}<div class="hs-f">Everything said is in this chat, above.</div></div>`
    : '';
  const agenda = u.agenda
    ? `<div class="bsl"><div class="scrim2 on" data-a="agendax"></div><div class="bs open" role="dialog" aria-label="Huddle"><div class="bs-g"><i></i></div><div class="bs-h"><b>Huddle</b><button class="dn ic-only" data-a="agendax" aria-label="Done" title="Done">${I.x}</button></div><div class="bs-body">${h.agenda.length ? `<p class="hint big">${h.agenda.length === 1 ? '1 item' : `${h.agenda.length} items`}.</p>` : ''}${h.agenda.map((t, i) => `<div class="ag"><span>${i + 1}</span><b>${E(t)}</b></div>`).join('')}<p class="ln small">What is said lands in the chat, and what it changes is written there with an Undo.</p></div></div></div>`
    : '';
  const top = `<div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><span class="cap vg vg-cap"><small>${E(h.project.n)}</small>Huddle</span><span class="rbtn"></span></div>`;
  return `<div class="sc"><div class="edge"></div><div class="at pg thr${h.ended ? "" : " hud"}"><div class="chat">${said.map((l) => msg(l[0], l[1])).join('')}${summary}</div></div>${top}${band}${agenda}</div>`;
}

export function viewRing(r: Ring): string {
  return `<div class="sc"><div class="rg"><div class="rg-t"><span>${CastName("northwind")}</span><b>${E(r.project.n)}</b><em>${E(r.line)}</em></div><div class="rg-f">${r.people.map((k) => `<span data-k="${E(k)}"><span class="rg-ph">${who(k, 76)}</span>${E(nameOf(k))}</span>`).join('')}</div><div class="rg-a">${r.agenda.map((t, i) => `<p><span>${i + 1}</span>${E(t)}</p>`).join('')}</div><div class="rg-b"><button class="no" data-a="ringno"><i>${I.x}</i>Decline</button><button class="yes" data-a="ringyes"><i>${I.mic}</i>Answer</button></div></div></div>`; // standard-ok: one-name, a ringing call is answered or declined, owner: screens
}
