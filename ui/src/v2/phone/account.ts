// The two sheets over Home: the one under your picture (you, Spaces, places, signs) and the one under the Space's name (Spaces, Team, pages).
import { initials } from '../welcome/you.ts';
import { esc } from '../esc.ts';
import { LOOK_SIGNS, lookNow } from '../look.ts';
import { I } from './icons.ts';
import { person } from './threads.ts';
import type { Account } from './types.ts';
import { bottomSheet } from './sheet.ts';

const E = esc;

const go = (t: string, d: string): string => `<button class="row2" data-a="acct-go" data-to="${E(d)}"><span class="r2t"><b>${E(t)}</b></span>${I.chev}</button>`;
const line = (a: string, t: string, more = '', end = ''): string => `<button class="row2${more}" data-a="${a}"${a === 'away' ? ` aria-pressed="${more !== ''}"` : ''}><span class="r2t"><b>${E(t)}</b></span>${end}</button>`;
const sign = (a: string, t: string, ic: string, more = ''): string => `<button class="acb${more}" data-a="${a}" aria-label="${E(t)}" title="${E(t)}">${ic}</button>`;

const spaceList = (a: Account): string => {
  const rows = a.spaces.map((s) => `<button class="row2 sp" data-a="switchspace" data-id="${E(s.id)}" aria-pressed="${s.current}"><span class="r2t"><b>${E(s.n)}</b>${s.signIn ? '<em>Sign in again</em>' : ''}</span>${s.current ? `<span class="rw-k">${I.check}</span>` : ''}</button>`).join('');
  return `<div class="spl"><span>Spaces</span><button class="ic-only" data-a="newspace" aria-label="New space" title="New space">${I.plus}</button></div>${rows}<div class="spg"></div>`;
};

/** Light, dark and auto as three small signs, the chosen one marked. */
function lookButtons(): string {
  const look = lookNow();
  const ic = { light: I.sun, dark: I.moon, device: I.half };
  return LOOK_SIGNS.map((s) => `<button class="acb look${s.mode === look ? ' on' : ''}" data-a="look" data-to="${s.mode}" aria-pressed="${s.mode === look}" aria-label="${E(s.label)}" title="${E(s.label)}">${ic[s.mode]}</button>`).join('');
}

const sheet = (label: string, head: string, body: string): string => bottomSheet({ close: 'bsx', label, route: true, inside: `<div class="bs-g"><i></i></div>
    <div class="bs-h">${head}<button class="dn ic-only" data-a="bsx" aria-label="Done" title="Done">${I.x}</button></div>
    <div class="bs-body">${body}</div>` });

/** The sheet under your picture: you, your Spaces, three places to go, and a row of signs (Settings, the look, Sign out). */
export function viewAccount(a: Account): string {
  const who = `<span class="mei">${a.name ? `<span class="vf" data-size="40" style="--s:40px">${E(initials(a.name))}</span>` : person('jordan', 40)}<span><b>${E(a.name)}</b><em>${E(a.email)}</em></span></span>`;
  return sheet('Account', who, `${spaceList(a)}
      ${go('Team', 'members')}${go('AI accounts', 'ai')}${go('Skills & Connectors', 'skills')}
      ${line('away', 'Away', a.away ? ' on' : '', a.away ? `<span class="r2r">${E(a.awaySince ? `On since ${a.awaySince}` : 'On')}</span>` : '')}${line('report', 'Feedback')}
      <div class="acbar">${sign('settings', 'Settings', I.tune)}<span class="acg" role="group" aria-label="Colours">${lookButtons()}</span><span class="cx-gap"></span>${sign('signout', 'Sign out', I.signout)}</div>`);
}

/** The pages of the Space, one press from its name. The drawing has none of them here; a phone has no other way to most. */
const PAGES: readonly [string, string][] = [['chats', 'Chats'], ['forum', 'Forum'], ['files', 'Files'], ['dashboard', 'Dashboard'], ['mail', 'Mail'], ['calendar', 'Calendar'], ['tasks', 'Tasks'], ['data', 'Data'], ['autos', 'Automations'], ['vault', 'Vault'], ['settings', 'Settings']];

/** The sheet under the Space's name: your Spaces, Team, then the Space's pages. */
export function viewSpaces(a: Account): string {
  const pages = PAGES.map(([to, t]) => `<button class="row2" data-a="nav-go" data-to="${to}"><span class="r2t"><b>${E(t)}</b></span>${I.chev}</button>`).join('');
  return sheet('Spaces', '<b>Spaces</b>', `${spaceList(a)}${go('Team', 'members')}<div class="spl"><span>Go to</span></div>${pages}`);
}
