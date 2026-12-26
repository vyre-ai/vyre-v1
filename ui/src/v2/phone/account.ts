// The account sheet: your face and name, the spaces, three places to go, and one row of icons: Customize, Settings, Away at the left; Sign out alone at the right. A sheet over Home.
import { esc } from '../esc.ts';
import { LOOK_SIGNS, lookNow } from '../look.ts';
import { I } from './icons.ts';
import { person } from './threads.ts';
import type { Account } from './types.ts';

const E = esc;

const go = (t: string, d: string): string => `<button class="row2" data-a="acct-go" data-to="${E(d)}"><span class="r2t"><b>${E(t)}</b></span>${I.chev}</button>`;
const icon = (a: string, ic: string, label: string, on?: boolean): string =>
  `<button class="mi${on ? ' on' : ''}" data-a="${a}" aria-label="${E(label)}" title="${E(label)}"${on !== undefined ? ` aria-pressed="${on}"` : ''}>${ic}</button>`;

const SIGN_ICON = { light: I.sun, dark: I.away, device: I.screen };

/** Light, dark or like the computer, the chosen one marked: on the account sheet and in the short list under your picture. */
export function lookSigns(): string {
  const look = lookNow();
  return LOOK_SIGNS.map((s) => `<button class="mi${s.mode === look ? ' on' : ''}" data-a="look" data-to="${s.mode}" aria-label="${E(s.label)}" title="${E(s.label)}" aria-pressed="${s.mode === look}">${SIGN_ICON[s.mode]}</button>`).join('');
}

export function viewAccount(a: Account): string {
  const spaces = a.spaces.map((s) => `<button class="row2 sp" data-a="switchspace" data-id="${E(s.id)}" aria-pressed="${s.current}"><span class="r2t"><b>${E(s.n)}</b>${s.signIn ? '<em>Sign in again</em>' : ''}</span>${s.current ? `<span class="rw-k">${I.check}</span>` : ''}</button>`).join('');
  return `<div class="bsl"><div class="scrim2 on" data-a="bsx"></div><div class="bs open" role="dialog" aria-label="Account"><div class="bs-g"><i></i></div>
    <div class="bs-h"><span class="mei">${a.name ? `<span class="vf" data-size="40" style="--s:40px">${E(a.name.charAt(0).toUpperCase())}</span>` : person('jordan', 40)}<span><b>${E(a.name)}</b><em>${E(a.email)}</em></span></span><button class="dn ic-only" data-a="bsx" aria-label="Done" title="Done">${I.x}</button></div>
    <div class="bs-body"><div class="spl"><span>Spaces</span><button class="ic-only" data-a="newspace" aria-label="New space" title="New space">${I.plus}</button></div>${spaces}<div class="spg"></div>
      ${go('Team', 'members')}${go('AI accounts', 'ai')}${go('Skills & Connectors', 'skills')}
      <div class="acr lk3"><span class="mig" role="group" aria-label="Colours">${lookSigns()}</span></div><div class="acr"><span class="mig">${icon('customize', I.tune, 'Customize')}${icon('settings', I.gear, 'Settings')}${icon('away', a.away ? I.awayon : I.away, 'Away', a.away)}${icon('report', I.report, 'Report a problem')}</span>${icon('signout', I.signout, 'Sign out')}</div></div></div></div>`;
}
