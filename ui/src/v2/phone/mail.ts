// Mail and texts: one sentence says what arrived and what needs the person; each message that needs them opens to its thread and a drafted reply. Pure functions of the data.
import { esc } from '../esc.ts';
import { headLine } from '../mail/head-line.ts';
import { I } from './icons.ts';
import type { Mail, MailAnswered, MailNeed } from './types.ts';

const E = esc;

import { newCard } from './new-mail.ts';
import type { Writing } from './new-mail.ts';

export interface MailUi {
  channel: 'mail' | 'texts';
  open: string;
  aopen: string;
  more: boolean;
  /** Messages sent a moment ago and still takeable back. */
  live: Record<string, boolean>;
  /** What became of a Send from this screen, as far as the server has said. */
  out: Record<string, { k: 'sending' | 'sent' | 'held' | 'stopped' | 'failed' | 'changed' | 'dropped'; note?: string; messageId?: string; /** the key of a send that failed, for trying it again */ key?: string }>;
  filter: '' | 'needs' | 'answered' | 'filed';
  /** The mail being written by hand, from "Write a new mail" under More. */
  write?: Writing;
}

const row2 = (a: string, id: string, n: string, l: string, am: string, r: string): string =>
  `<button class="row2" data-a="${a}" data-id="${E(id)}"><span class="r2t"><b>${E(n)}</b>${l ? `<span>${E(l)}</span>` : ''}${am ? `<em>${E(am)}</em>` : ''}</span>${r ? `<span class="r2r">${E(r)}</span>` : ''}</button>`;

/** Sent, held or stopped: the person has done their part. A send on its way or refused has not happened. */
const done = (n: MailNeed, u: MailUi): boolean => !!n.status || ['sent', 'held', 'stopped', 'dropped'].includes(u.out[n.id]?.k ?? '') || (u.out[n.id]?.k === 'sending' && !!u.out[n.id]?.messageId);

const needRow = (n: MailNeed, u: MailUi, A: string): string => {
  const st = u.out[n.id];
  const undo = u.live[n.id] ? `<button class="w" data-a="munsend" data-id="${E(n.id)}">Undo</button>` : '';
  if (st?.k === 'sending') return `<li class="mr2 done"><span>Sending to ${E(n.who)}.${st.note ? ' ' + E(st.note) : ''}</span>${undo}</li>`;
  if (st?.k === 'dropped') return `<li class="mr2 done"><span>Dropped. Nothing was sent to ${E(n.who)}.</span></li>`;
  if (st?.k === 'held') return `<li class="mr2 done"><span><b>Held for approval.</b> Nothing was sent to ${E(n.who)} yet.${st.note ? ' ' + E(st.note) : ''}</span></li>`;
  if (st?.k === 'stopped') return `<li class="mr2 done"><span><b>Not sent.</b> ${E(st.note ?? 'A rule stopped it.')} Nothing went out.</span></li>`;
  if (n.status === 'sent' || st?.k === 'sent')
    return `<li class="mr2 done"><span>Sent to ${E(n.who)}: ${E(n.subj)}.</span>${undo}</li>`;
  if (n.status === 'left') return `<li class="mr2 done"><span>Left for later: ${E(n.subj)}.</span><button class="w" data-a="munleave" data-id="${E(n.id)}">Undo</button></li>`;
  const op = u.open === n.id;
  const failed = st?.k === 'failed' ? `<p role="alert"><b>This did not send.</b>${st.note ? ' ' + E(st.note) : ''}</p>` : st?.k === 'changed' ? `<p role="alert"><b>${E(st.note ?? '')}</b></p>` : '';
  const send = (label: string): string => `<button class="go" data-a="msend" data-id="${E(n.id)}">${st?.k === 'failed' ? 'Try again' : label}</button>`;
  const leave = `<button data-a="mleave" data-id="${E(n.id)}">Leave it</button>`;
  const thread = op
    ? `<div class="mth">${n.thread.map((t) => `<div class="mmsg"><b>${E(t.from)}</b><em>${E(t.t)}</em><p>${E(t.txt)}</p></div>`).join('')}${
        n.held
          ? `<div class="mfail"><p><b>Held, and nothing was sent.</b> Your rule stopped it: <i>${E(n.held.rule)}</i> ${E(n.held.because)}</p><div class="mbt"><button data-a="mleave" data-id="${E(n.id)}">Drop it</button></div></div>`
          : n.stuck
          ? `<div class="mfail"><p><b>This did not send.</b> The address bounced.${n.stuck.found ? ` I found <code>${E(n.stuck.found)}</code> on their site.` : ''}</p>${failed}<div class="mbt">${n.stuck.found ? send('Send to the new address') : leave}</div></div>`
          : n.draft
            ? `<div class="mdraft"><div class="lab">${E(A)} drafted a reply</div>${headLine(n.send?.head)}<p>${E(n.draft).replace(/\n/g, '<br>')}</p>${failed}<div class="mbt">${send('Send')}${leave}</div></div>`
            : `<div class="mdraft"><div class="lab">${E(A)} drafted a reply</div><p>The draft could not be opened. Nothing was sent.</p><div class="mbt">${leave}</div></div>`
      }</div>`
    : '';
  return `<li class="mr2${op ? ' open' : ''}">${row2('mopen', n.id, n.who, n.sum, n.amber ? n.why : '', n.wait)}${op && !n.amber ? `<p class="mwhy">${E(n.why)}</p>` : ''}${thread}</li>`;
};

const ansRow = (a: MailAnswered, u: MailUi, A: string): string =>
  `<li class="mr2 sm${u.aopen === a.id ? ' open' : ''}">${row2('maopen', a.id, a.who, a.subj, '', a.when)}${u.aopen === a.id ? `<div class="mth"><p class="mwhy">${E(A)} said: ${E(a.said)}</p><div class="mmsg"><b>${E(a.who)}</b><p>${E(a.q)}</p></div><div class="mmsg"><b>${E(A)}</b><p>${E(a.r)}</p></div></div>` : ''}</li>`;

export function viewMail(d: Mail, u: MailUi): string {
  const np = d.needs.filter((n) => !done(n, u)).length;
  const handled = d.needs.length - np;
  const num = (k: 'needs' | 'answered' | 'filed', n: number): string => `<button class="mnum${u.filter === k ? ' on' : ''}" data-a="mfilter" data-k="${k}" aria-pressed="${u.filter === k}">${n}</button>`;
  const lead = d.lead || 'Your agent';
  const partial = d.partial === true;
  const waiting = np ? num('needs', np) + (np === 1 ? ' needs' : ' need') + ' you.' : 'Nothing needs you.';
  const you = handled ? ` <span class="grey">You handled ${handled}.</span>` : '';
  const head = partial ? waiting + you : `${d.arrived} ${d.channel === 'texts' ? 'texts since yesterday' : 'arrived since yesterday'}. ${E(lead)} answered ${num('answered', d.answered)}, filed ${num('filed', d.filed)}, and ${np ? num('needs', np) + (np === 1 ? ' needs' : ' need') + ' you' : 'nothing needs you'}.${you}`;
  const showN = !u.filter || u.filter === 'needs';
  const showA = !partial && (!u.filter || u.filter === 'answered');
  const showF = !partial && (!u.filter || u.filter === 'filed');
  const ans = u.filter === 'answered' || u.more ? d.answers : d.answers.slice(0, 3);
  const tabs = `<div class="tabs mt" role="tablist"><button class="${d.channel === 'mail' ? 'on' : ''}" role="tab" aria-selected="${d.channel === 'mail'}" data-a="mtab" data-k="mail">Mail</button><button class="${d.channel === 'texts' ? 'on' : ''}" role="tab" aria-selected="${d.channel === 'texts'}" data-a="mtab" data-k="texts">Texts</button></div>`;
  const top = `<div class="at-top"><button class="rbtn vg vg-btn" data-a="back" aria-label="Back" title="Back">${I.back}</button><span class="cap">Mail</span><button class="rbtn vg vg-btn" data-a="search" aria-label="Search" title="Search">${I.search}</button></div>`;
  return `<div class="sc"><div class="edge"></div><div class="at pg">${tabs}${d.account ? `<p class="mlive">Live. ${E(d.account)}</p>` : ''}<h1 class="mh1">${head}</h1>${u.filter ? `<p class="grey sm"><button class="w" data-a="mfilter" data-k="">Show everything</button></p>` : ''}
    ${newCard(u.write)}
    ${showN && d.needs.length ? `<section class="msec"><h4>Needs you</h4><ul class="mls">${d.needs.map((n) => needRow(n, u, lead)).join('')}</ul></section>` : ''}
    ${showA ? `<section class="msec"><h4>${E(lead)} answered</h4><ul class="mls">${ans.map((a) => ansRow(a, u, lead)).join('')}</ul>${u.filter !== 'answered' && !u.more && d.answers.length > 3 ? `<button class="w mm" data-a="mmore">Show all ${d.answers.length}</button>` : ''}</section>` : ''}
    ${showF ? `<section class="msec"><h4>Filed</h4><p class="grey">${d.filed} ${d.channel === 'texts' ? 'texts' : 'newsletters, receipts and notifications'} kept out of the way.</p></section>` : ''}</div>${top}</div>`;
}
