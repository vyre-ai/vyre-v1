// Skills & Connectors: one list (Needs review first), one page for each, as a sheet. Pure functions of the data; every value from data goes through esc().
import { CastName } from '../cast.ts';
import { esc } from '../esc.ts';
import { I } from './icons.ts';
import { nameOf } from './threads.ts';
import type { KnowItem, Knows } from './types.ts';
import { bottomSheet } from './sheet.ts';

const E = esc;

export interface SkillsUi {
  tab: 'all' | 'skills' | 'connectors';
  item: string;
  /** the add panel is up, in place of the list */
  adding?: boolean;
}

const needsReview = (x: KnowItem): boolean => !!x.review || !!x.outside;

const row = (x: KnowItem): string => {
  const rv = needsReview(x);
  const kind = x.k === 'skill' ? 'Skill' : x.src ?? 'Connector';
  return `<button class="row2 kr" data-a="kitem" data-id="${E(x.id)}"><span class="r2t"><b>${E(x.n)}</b><span>${E(kind)}, ${E(x.st.toLowerCase())}</span>${rv ? '<em>Needs review</em>' : ''}</span>${I.chev}</button>`;
};

const word = (label: string, a: string, d: string): string => `<span role="button" tabindex="0" class="w" data-a="${a}" ${d}>${E(label)}</span>`;

const sheet = (x: KnowItem, d: Knows): string => {
  const con = x.k === 'connector';
  const rev = x.review
    ? x.review.kind === 'suggest'
      ? `<div class="rvb"><p class="ln"><b>${E(nameOf(x.review.by))} suggests a change.</b> ${E(x.review.line)}</p><p class="hint">${E(x.review.diff)}</p><div class="mbt"><button class="go" data-a="kreview" data-id="${E(x.id)}" data-c="accept">Allow</button><button data-a="kreview" data-id="${E(x.id)}" data-c="reject">Deny</button></div></div>`
      : `<div class="rvb"><p class="ln"><b>${E(nameOf(x.by))} drafted this.</b> ${E(x.review.line)}</p><div class="mbt"><button class="go" data-a="kreview" data-id="${E(x.id)}" data-c="save">Save</button><button data-a="kreview" data-id="${E(x.id)}" data-c="edit">Edit</button><button data-a="kreview" data-id="${E(x.id)}" data-c="dismiss">Dismiss</button></div></div>`
    : x.outside
      ? `<div class="rvb"><p class="ln"><b>From a link, so read first.</b> ${E(x.says)}</p><div class="mbt"><button class="go" data-a="kreview" data-id="${E(x.id)}" data-c="once">Allow</button><button data-a="kreview" data-id="${E(x.id)}" data-c="deny">Deny</button></div></div>`
      : '';
  const body = con
    ? `<h4>Tools</h4>${(x.tools ?? []).map(([t, e], i) => {
        const on = !(x.offs ?? []).includes(i);
        return `<div class="tlr"><span><b>${E(t)}</b><em>${E({ reads: 'Reads', changes: 'Changes things', sends: 'Sends', spends: 'Spends' }[e] ?? e)}</em></span>${word(on ? 'On' : 'Off', 'ktool', `data-id="${E(x.id)}" data-i="${i}" data-on="${on ? 0 : 1}"`)}</div>`;
      }).join('')}${x.more ? `<p class="hint">and ${x.more} more.</p>` : ''}`
    : `<h4>Steps</h4>${(x.steps ?? []).map((t, i) => `<p class="stx"><span>${i + 1}</span>${E(t)}</p>`).join('')}`;
  const share = `<p class="ln">Shared with ${E(d.reachWords[x.reach] ?? x.reach)}. Share it with ${word(`${CastName("priya")}`, 'kshare', `data-id="${E(x.id)}" data-r="people"`)}, ${word('this project', 'kshare', `data-id="${E(x.id)}" data-r="project"`)} or ${word('everyone', 'kshare', `data-id="${E(x.id)}" data-r="everyone"`)}.</p>`;
  const vers = x.ver.map(([n, w, by, why], i) => `<div class="dp"><b>Version ${E(n)}</b><span>${E(w)}, ${E(nameOf(by))}</span><p>${E(why)}</p>${i > 0 ? word('Restore', 'krestore', `data-id="${E(x.id)}" data-i="${i}"`) : '<em>Current</em>'}</div>`).join('');
  return bottomSheet({ close: 'kx', label: E(x.n), tall: true, inside: `<div class="bs-g"><i></i></div><div class="bs-h"><button class="bk ic-only" data-a="kx" aria-label="Back" title="Back">${I.back}</button><span></span></div>
    <div class="bs-body"><h3 class="pt">${E(x.n)}</h3><p class="mlive">${con ? E(x.src) : 'Skill, written by ' + E(nameOf(x.by))}. ${E(x.st)}.</p>${rev}<h4>Description</h4><p class="ln">${E(x.line)}</p>${body}<h4>Requires</h4>${x.req.map((t) => `<p class="pl">${E(t)}</p>`).join('')}<h4>Shared with</h4>${share}<h4>Usage</h4><p class="ln">${E(x.use)}</p><h4>Version history</h4>${vers}</div>` });
};

export function viewSkills(d: Knows, u: SkillsUi): string {
  const items = d.items.filter((x) => u.tab === 'all' || (u.tab === 'skills' ? x.k === 'skill' : x.k === 'connector'));
  const rv = items.filter(needsReview);
  const rest = items.filter((x) => !needsReview(x));
  const tab = (k: SkillsUi['tab'], t: string): string => `<button class="${u.tab === k ? 'on' : ''}" role="tab" aria-selected="${u.tab === k}" data-a="ktab" data-k="${k}">${t}</button>`;
  const top = `<div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><span class="cap vg vg-cap">Skills &amp; Connectors</span><button class="rbtn vg vg-btn" data-a="search" aria-label="Search" title="Search">${I.search}</button></div>`;
  const open = u.item ? d.items.find((x) => x.id === u.item) : undefined;
  return `<div class="sc"><div class="edge"></div><div class="at pg"><div class="tabs mt" role="tablist">${tab('all', 'All')}${tab('skills', 'Skills')}${tab('connectors', 'Connectors')}</div><div class="mbt"><button class="go" data-a="kadd">Add a skill or connector</button></div>${rv.length ? `<h4>Needs review</h4>${rv.map(row).join('')}<h4>Everything else</h4>` : ''}${rest.map(row).join('')}</div>${top}${open ? sheet(open, d) : ''}</div>`;
}
