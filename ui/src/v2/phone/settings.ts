// Settings: the desktop's page of sentences at 17 px. A pressable word opens a bottom sheet for that part; words inside the sheet open their choices in place. Pure functions of the data.
import { CastName } from '../cast.ts';
import { esc } from '../esc.ts';
import { I } from './icons.ts';
import type { Block, Choice, Seg, Settings, SettingsPart } from './types.ts';

const E = esc;

/** What is open: nothing, a part's sheet, and inside it a sub page or the choices of one word. */
export interface SettingsUi {
  part: string;
  sub: string;
  choice: string;
}

const seg = (s: Seg, d: Settings): string => {
  if (typeof s === 'string') return E(s);
  const to = s.to ? ` data-a="setp" data-p="${E(s.to)}"` : s.choice ? ` data-a="setc" data-c="${E(s.choice)}"` : s.sub ? ` data-a="setsub" data-s="${E(s.sub)}"` : s.toggle ? ` data-a="settg" data-t="${E(s.toggle)}"` : ` data-a="setact" data-id="${E(s.act ?? '')}"`;
  void d;
  return `<span role="button" tabindex="0" class="w${s.am ? ' am' : ''}"${to}>${E(s.w)}</span>`;
};
const sent = (s: Seg[], d: Settings): string => `<p class="sen">${s.map((x) => seg(x, d)).join('')}</p>`;

const block = (b: Block, d: Settings): string => {
  if (b.k === 'h') return `<h4>${E(b.t)}</h4>`;
  if (b.k === 'gauge') return `<span class="gauge"><i style="width:${b.pct}%"></i></span>`;
  if (b.k === 'row') return `<button class="row2" data-a="setsub" data-s="${E(b.sub)}"><span class="r2t"><b>${E(b.n)}</b>${b.l ? `<span>${E(b.l)}</span>` : ''}${b.am ? `<em>${E(b.am)}</em>` : ''}</span>${I.chev}</button>`;
  return `<p class="ln${b.grey ? ' g' : ''}${b.am ? ' am' : ''}">${b.segs.map((x) => seg(x, d)).join('')}</p>`;
};

const head = (title: string, back: boolean): string =>
  back ? `<div class="bs-h h2"><button class="bk2" data-a="setback" aria-label="Back" title="Back">${I.back}</button><b>${E(title)}</b></div>` : `<div class="bs-h"><b>${E(title)}</b><button class="dn ic-only" data-a="bsx" aria-label="Done" title="Done">${I.x}</button></div>`;

const choices = (c: Choice, id: string): string =>
  c.options.map((o) => `<button class="row2${o.v === c.current ? ' on' : ''}" data-a="setpick" data-c="${E(id)}" data-v="${E(o.v)}" aria-pressed="${o.v === c.current}"><span class="r2t"><b>${E(o.t ?? o.v)}</b>${o.s ? `<span>${E(o.s)}</span>` : ''}</span>${o.v === c.current ? `<span class="rw-k">${I.check}</span>` : ''}</button>`).join('');

function sheet(d: Settings, u: SettingsUi): string {
  const part: SettingsPart | undefined = d.parts[u.part];
  if (!part) return '';
  let h: string;
  let body: string;
  if (u.choice && d.choices[u.choice]) {
    h = head(d.choices[u.choice]!.title, true);
    body = choices(d.choices[u.choice]!, u.choice);
  } else if (u.sub && d.subs[u.sub]) {
    h = head(d.subs[u.sub]!.title, true);
    body = d.subs[u.sub]!.blocks.map((b) => block(b, d)).join('');
  } else {
    h = head(part.title, false);
    body = part.blocks.map((b) => block(b, d)).join('');
  }
  return `<div class="bsl"><div class="scrim2 on" data-a="bsx"></div><div class="bs open" role="dialog" aria-label="${E(part.title)}"><div class="bs-g"><i></i></div>${h}<div class="bs-body">${body}</div></div></div>`;
}

export function viewSettings(d: Settings, u: SettingsUi): string {
  const top = `<div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><span class="cap vg vg-cap">Settings</span><button class="rbtn vg vg-btn" data-a="search" aria-label="Search" title="Search">${I.search}</button></div>`;
  return `<div class="sc"><div class="edge"></div><div class="at pg"><h2 class="se-hd"><span role="button" tabindex="0" class="w" data-a="setp" data-p="general">${CastName("northwind")}</span></h2>${d.space.map((s) => sent(s, d)).join('')}<h2 class="se-hd">You</h2>${d.you.map((s) => sent(s, d)).join('')}</div>${top}${u.part ? sheet(d, u) : ''}</div>`;
}
