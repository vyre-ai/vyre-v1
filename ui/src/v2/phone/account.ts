// The account sheet: your face and name, the spaces, the places to go, then the look in words, Settings, Away, Report a problem, and Sign out a little apart. A sheet over Home.
import { initials } from '../welcome/you.ts';
import { esc } from '../esc.ts';
import { LOOK_SIGNS, lookNow } from '../look.ts';
import { I } from './icons.ts';
import { person } from './threads.ts';
import type { Account } from './types.ts';

const E = esc;

const lead = (ic: string): string => `<span class="r2l">${ic}</span>`;
const go = (t: string, d: string, ic: string): string => `<button class="row2" data-a="acct-go" data-to="${E(d)}">${lead(ic)}<span class="r2t"><b>${E(t)}</b></span>${I.chev}</button>`;
const line = (a: string, t: string, ic: string, more = '', end = ''): string => `<button class="row2${more}" data-a="${a}"${a === 'away' ? ` aria-pressed="${more !== ''}"` : ''}>${lead(ic)}<span class="r2t"><b>${E(t)}</b></span>${end}</button>`;

/** Light, dark or auto, in words, the chosen one marked: on the account sheet and in the short list under your picture. */
export function lookSigns(): string {
  const look = lookNow();
  return LOOK_SIGNS.map((s) => `<button class="lkw${s.mode === look ? ' on' : ''}" data-a="look" data-to="${s.mode}" aria-pressed="${s.mode === look}">${E(s.label)}</button>`).join('');
}

export function viewAccount(a: Account): string {
  const spaces = a.spaces.map((s) => `<button class="row2 sp" data-a="switchspace" data-id="${E(s.id)}" aria-pressed="${s.current}"><span class="r2t"><b>${E(s.n)}</b>${s.signIn ? '<em>Sign in again</em>' : ''}</span>${s.current ? `<span class="rw-k">${I.check}</span>` : ''}</button>`).join('');
  return `<div class="bsl"><div class="scrim2 on" data-a="bsx"></div><div class="bs open" role="dialog" aria-label="Account"><div class="bs-g"><i></i></div>
    <div class="bs-h"><span class="mei">${a.name ? `<span class="vf" data-size="40" style="--s:40px">${E(initials(a.name))}</span>` : person('jordan', 40)}<span><b>${E(a.name)}</b><em>${E(a.email)}</em></span></span><button class="dn ic-only" data-a="bsx" aria-label="Done" title="Done">${I.x}</button></div>
    <div class="bs-body"><div class="spl"><span>Spaces</span><button class="ic-only" data-a="newspace" aria-label="New space" title="New space">${I.plus}</button></div>${spaces}<div class="spg"></div>
      ${go('Team', 'members', I.person)}${go('AI accounts', 'ai', I.gauge)}${go('Skills & Connectors', 'skills', I.plug)}
      <div class="row2 lkrow" role="group" aria-label="Colours">${lead(I.half)}<b>Look</b>${lookSigns()}</div>
      ${line('settings', 'Settings', I.gear)}${line('away', 'Away', I.cup, a.away ? ' on' : '', a.away ? `<span class="r2r">${E(a.awaySince ? `On since ${a.awaySince}` : 'On')}</span>` : '')}${line('report', 'Report a problem', I.report)}
      <div class="spg"></div>${line('signout', 'Sign out', I.signout)}</div></div></div>`;
}
