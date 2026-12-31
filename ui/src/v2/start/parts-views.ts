import { CastName } from '../cast.ts';
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import type { Surface } from "../surface.ts";
import { keyWhoHtml, whoUnsaid } from "../key-who.ts";
import { PROVIDERS } from "../aisignin/providers.ts";
import { homeWords } from "../../../../client/src/computer-words.ts";
void (null as unknown as Surface);

/** Part of start.ts, moved out to keep each file under 400 lines. `c` carries what these functions use from the surface's closure. */
/** What the door says for a Space nobody owns yet: where the one-time link is, and how long it lasts. */
export const UNCLAIMED_LINE =
  "The person who set this server up claims it with a one-time link. The server wrote it to logs/claim-link.txt in its data folder and printed it when it started. The link lasts 24 hours; restarting the server writes a new one. Open it, choose a username and password, then come back here.";

export function makePartsViews(c: Dyn) {
  const { D, SPACE, BY, YOU, BYNAME, ASKLBL, I, IC, ST, allResolved, apps, arr, face, foldTick, goalHTML, goalPanel, ib, isStill, kindOf, limPanel, mk, o, on, person, tickH, topH } = c;
const { EXAMPLES, HB, HIST, KIT, MSG, PHS, PPL, TEAM, DEMO, AI, AIS, CARD, LAND, SUM, LATER } = D;


/* ---------- first run: one idea at a time ---------- */
function marksRow(act: Dyn, list: Dyn) { return `<div class="sr-marks">${list.map((v: Dyn) => mk(act, v)).join('')}</div>`; }

function askWho() {
  return `<h1 class="sr-one${arr('who')}">Sign in to continue.</h1>${marksRow('who', ['Passkey', 'Password', 'GitHub'])}${ST.whoErr ? `<p class="sr-g">${E(ST.whoErr)}</p>` : ''}${ST.whoSub && DEMO ? '<p class="sr-g">No password. This Mac keeps a passkey.</p>' : ''}`;
}

function keyField(k: Dyn, ph: Dyn, val: Dyn, go: Dyn, on: Dyn) {
  return `<div class="sr-fld"><input data-k="${k}" type="password" autocomplete="off" spellcheck="false" placeholder="${ph}" value=""><button class="sr-kb${on ? ' on' : ''}" data-a="${go}" title="Use it" aria-label="Use it">${I.up}</button></div>${keyWhoHtml(ST.may, ST.aiWho, 'aiwho')}`;
}

/** Where a key is made: one link for each maker a pasted key is recognised for. */
function keyWhere() {
  const links = [PROVIDERS.claude, PROVIDERS.gpt, PROVIDERS.gemini, PROVIDERS.grok].map((p) => `<a href="${E(p.keys!)}" target="_blank" rel="noopener">${E(p.maker)}</a>`);
  return `<p class="sr-g">Get a key from ${links.slice(0, -1).join(', ')} or ${links[links.length - 1]}.</p>`;
}

function askNoAI() {
  const err = ST.aiErr ? `<p class="sr-g">${E(ST.aiErr)}</p>` : '';
  if (!AIS.length) return `<h1 class="sr-one${arr('ai')}">Connect your AI.</h1><div class="sr-act"><button class="sr-btn" data-a="aiplan">Sign in with Claude or ChatGPT</button><button class="sr-w q${ST.aiKey ? ' on' : ''}" data-a="aikey" aria-expanded="${!!ST.aiKey}">A key</button></div>${ST.aiKey ? keyField('aikey', 'Paste an AI key', ST.aiText, 'aikeygo', ST.aiText.trim() && !whoUnsaid(ST.may, ST.aiWho)) + keyWhere() : ''}${err}`;
  return `<h1 class="sr-one${arr('ai')}">No AI account found.</h1><div class="sr-act"><button class="sr-btn" data-a="useai" data-v="Claude Max">Sign in with Claude</button><button class="sr-w q" data-a="useai" data-v="ChatGPT Plus">ChatGPT</button><button class="sr-w q${ST.aiKey ? ' on' : ''}" data-a="aikey" aria-expanded="${!!ST.aiKey}">A key</button></div>${ST.aiKey ? keyField('aikey', 'Paste an AI key', ST.aiText, 'aikeygo', ST.aiText.trim() && !whoUnsaid(ST.may, ST.aiWho)) + keyWhere() : ''}${err}`;
}

function askAI() {
  const found = ST.aiFound && !ST.aiPick;
  const pn = ST.aiPanel ? `<div class="sr-pn"${ST.aiKey ? '' : ' data-closes=\'[data-a="aiother"]\''}>${AIS.map((v: Dyn) => `<button class="sr-w${v === ST.ai ? ' on' : ''}" data-a="aipick" data-v="${v}" aria-pressed="${v === ST.ai}">${v}</button>`).join('')}<button class="sr-w${ST.aiKey ? ' on' : ''}" data-a="aikey" aria-expanded="${!!ST.aiKey}">A key</button></div>${ST.aiKey ? keyField('aikey', 'Paste an AI key', ST.aiText, 'aikeygo', ST.aiText.trim() && !whoUnsaid(ST.may, ST.aiWho)) : ''}` : '';
  return `<h1 class="sr-one${arr('ai')}">${found ? 'Found' : 'Thinking with'} ${E(ST.ai)}.<span class="sr-tk">${I.tick}</span>${ib('aiother', IC.swap, 'Use something else')}</h1>${pn}${ST.aiErr ? `<p class="sr-g">${E(ST.aiErr)}</p>` : ''}`;
}

function askTeam() {
  if (!TEAM.mira) return '';
  const nm = (k: Dyn) => `<button class="sr-w${ST.teamOpen === k ? ' on' : ''}" data-a="team" data-k="${k}" aria-expanded="${ST.teamOpen === k}">${TEAM[k]![0]}</button>`;
  const open = ST.teamOpen ? `<p class="sr-g">${ST.teamOpen === 'mira' ? E(TEAM.mira![1]!.replace(/^leads\. /, '')) : E(TEAM[ST.teamOpen]![0] + ' ' + TEAM[ST.teamOpen]![1])}</p>` : '';
  return `<div class="sr-fc${ST.seen.has('team-f') || ST.fresh ? ' seen' : ''}">${['mira', 'sage', 'otto', 'rook'].map((k: Dyn) => face(k, 52, ST.teamOpen === k ? 'awake' : 'idle')).join('')}</div>
    <h1 class="sr-one${arr('team')}">${nm('mira')} leads, with ${nm('sage')}, ${nm('otto')} and ${nm('rook')}.</h1>${open}`;
}

function askAccess() {
  if (!apps()!.length) return '';
  const status = (s: Dyn, mins?: Dyn) => (s === 'skip' ? '<span class="st sk">Later</span>' : `<span class="st">Connected${tickH}</span>`);
  const rows = apps()!.map(([id, name, why, how]: Dyn) => {
    const s = (ST.apps as Dyn)[id], v = E((ST.drafts as Dyn)[id] || '');
    if (s) return `<div class="sr-ar"><b>${name}</b>${status(s)}</div>`;
    const act = how === 'key'
      ? `<input data-k="${id}" type="password" autocomplete="off" spellcheck="false" placeholder="Paste a key" value="">${v ? ib('key', IC.plus, 'Add', `data-k="${id}"`) : ''}`
      : `<button class="sr-w" data-a="signin" data-k="${id}">Sign in</button>`;
    return `<div class="sr-ar"><b>${name}</b><span class="r">${act}${ib('skip', IC.x, 'Skip', `data-k="${id}"`)}</span></div>`;
  });
  const cs = ST.chrome;
  rows.push(cs ? `<div class="sr-ar"><b>Chrome</b>${status(cs)}</div>` : `<div class="sr-ar"><b>Chrome</b><span class="r"><button class="sr-w" data-a="chrome">Connect</button>${ib('chromeskip', IC.x, 'Skip')}</span></div>`);
  const rest = !(allResolved() && ST.chrome) ? '<button class="sr-w q sr-allskip" data-a="skipall">Skip all</button>' : '';
  return `<h1 class="sr-one${arr('access')}">Connect what it needs.</h1><div class="sr-ap">${rows.join('')}</div>${cs === 'in' ? '<p class="sr-g">Esc stops every agent in your Chrome.</p>' : ''}${rest}`;
}

function askLimits() {
  if (!DEMO) return '';
  const w = (k: Dyn, label: Dyn) => `<button class="sr-w${ST.panel === 'l:' + k ? ' on' : ''}" data-a="lim" data-k="${k}" aria-expanded="${ST.panel === 'l:' + k}">${E(label)}</button>`;
  return `<h1 class="sr-one${arr('limits')}">Up to ${w('spend', ST.lim.spend)}, ${w('emails', ST.lim.emails + ' emails')} a day, ${w('ask', ASKLBL[ST.lim.ask] || ST.lim.ask)}.</h1>${limPanel()}
    <div class="sr-act"><button class="sr-btn" data-a="go">Go</button></div><p class="sr-g">Rehearses first: 5 emails to you.</p>`;
}

function viewEmpty() {
  const on = ST.draft.trim().length > 0;
  return `<div class="sr-in mid">${topH(false)}<div class="sr-col"><h1 class="sr-one big">What do you want done?</h1>
    <div class="sr-cmpw"><div class="sr-cmp">${HB.found.length ? ib('folder', IC.folder, 'Choose a folder') : ''}<input data-k="goal" type="text" autocomplete="off" spellcheck="false" placeholder="${E(PHS[ST.phI % PHS.length])}" value="${E(ST.draft)}">${aiLabel()}<button class="sr-send${on ? '' : ' off'}" data-a="send" title="Send" aria-label="Send">${I.up}</button></div>
    <div class="sr-ex">${EXAMPLES.map((x: Dyn, i: Dyn) => `<button data-a="example" data-i="${i}">${E(x)}</button>`).join('')}</div></div></div></div>`;
}

/** The AI the goal will think with, at the end of the box. A real Space with none gets the way to add one. */
function aiLabel() {
  if (ST.aiFound) return `<span class="sr-ai" title="${DEMO ? 'Found on this Mac' : 'Connected'}">${E(AI)}</span>`;
  if (DEMO) return `<span class="sr-ai" title="No AI account found yet">No AI account</span>`;
  return `<button class="sr-ai sr-w q" data-a="aiplan" title="Add an AI account">No AI account</button>`;
}

function viewSaid() {
  const S = ST.shown;
  const cur = (S as Dyn).limits ? 'limits' : (S as Dyn).access ? 'access' : (S as Dyn).team ? 'team' : (S as Dyn).ai ? (ST.ai ? 'ai' : 'noai') : 'who';
  const body = { who: askWho, noai: askNoAI, ai: askAI, team: askTeam, access: askAccess, limits: askLimits }[cur]();
  return `<div class="sr-in mid">${topH(true)}<div class="sr-col">${ST.goal ? `<p class="sr-ctx">${goalHTML()}</p>${goalPanel()}` : ''}${body}</div></div>`;
}

function viewFolder() {
  const f = ST.fd;
  if (!HB.found.length) return viewEmpty();
  const head = `<h1 class="sr-one">${E(HB.name)}, ${E(HB.files)} files. <span class="m">Read in place.</span></h1>`;
  if (!ST.who) return `<div class="sr-in mid">${topH(true)}<div class="sr-col">${head}${marksRow('who', ['Passkey', 'Password', 'GitHub'])}</div></div>`;
  const st = (f as Dyn).found ? '' : (f as Dyn).looked ? `Looked at ${HB.looked} public handbooks.` : (f as Dyn).read ? `Read ${HB.files} files.` : ST.ai ? `Found ${ST.ai}.` : '';
  const status = st ? `<p class="sr-g">${E(st)}${tickH}</p>` : '';
  if (!(f as Dyn).found) return `<div class="sr-in mid">${topH(true)}<div class="sr-col">${head}${status}</div></div>`;
  const opts = (f as Dyn).opts ? `<div class="sr-ch${arr('fo')}">${HB.opts.map((o: Dyn, i: Dyn) => `<button data-a="fpick" data-i="${i}"><b>${E(o[0])}</b><span>${E(HB.short[i])}</span></button>`).join('')}</div>` : '';
  return `<div class="sr-in mid">${topH(true)}<div class="sr-col">${head}
    <p class="sr-lead2${arr('ff')}">${E(HB.about)}</p>
    <div class="sr-ev">${HB.found.map((r: Dyn) => `<div><span>${E(r[0])}</span><b>${E(r[1])}</b></div>`).join('')}</div>${opts}</div></div>`;
}

function viewKit() {
  const k = ST.kit;
  if (!KIT) return viewEmpty();
  if (k.done) return `<div class="sr-in mid">${topH(false)}<div class="sr-col"><h1 class="sr-one">${KIT.name} is installed.<span class="sr-tk">${I.tick}</span></h1>
    <div class="sr-act"><button class="sr-btn" data-a="kitopen">Open it</button></div><p class="sr-g">It runs on ${homeWords().this}.</p></div></div>`;
  return `<div class="sr-in mid">${topH(false)}<div class="sr-col"><h1 class="sr-one">${KIT.by.split(' ')[0]} shared ${KIT.name}.</h1>
    <div class="sr-pv"><div class="fc">${face('rook', 28, 'idle')}</div><h2>${KIT.name}</h2><p>${E(KIT.sum)}</p></div>
    <div class="sr-act"><button class="sr-btn" data-a="install">Install</button><button class="sr-btn2" data-a="kitno">Not now</button></div>
    <p class="sr-g">${E(KIT.reach)}</p></div></div>`;
}

function viewSetup() { return `<div class="sr-in">${topH(true)}<div class="sr-setup" data-r="mk"><div data-r="mkin"></div></div></div>`; }

function viewLanded() {
  // with nothing measured, home shows the goal the person typed and no more
  if (!LAND) return `<div class="sr-in mid">${topH(true)}<div class="sr-col"><h1 class="sr-one">This is home.</h1>${ST.goal ? `<button class="sr-card" data-a="open"><h2>${E(ST.goal.replace(/\.$/, ''))}</h2></button>` : ''}</div></div>`;
  const fo = ST.route === 'folder';
  const n = (ST.goal.match(/Book (\d+)/) || [])[1];
  const calls = !fo && kindOf(ST.goal) === 'calls';
  const title = fo ? 'Customer handbook' : calls ? `Book ${n || 10} demo calls` : ST.goal.replace(/\.$/, '');
  const stat = fo ? `<b>${E(LAND.done)}</b>of ${E(LAND.of)} sections` : calls ? `<b>0</b>of ${n || 10}` : '<b>Day 1</b>';
  const line = fo ? ((HB.opts.find((x: Dyn) => x[0] === ST.pick) || HB.opts[0])[2]) : calls ? LAND.found : `${CastName("mira")} is looking at where things stand`;
  return `<div class="sr-in mid">${topH(true)}<div class="sr-col"><h1 class="sr-one">This is home.</h1>
    <button class="sr-card" data-a="open"><div class="fc">${['mira', 'sage', 'otto', 'rook'].map((k: Dyn) => face(k, 24, 'working')).join('')}</div><h2>${E(title)}</h2>
      <div class="nm"><div>${stat}</div><div>${wave(132, 44)}</div></div><p>${line}</p></button>
    <div class="sr-act"><button class="sr-btn" data-a="open">Open it</button></div></div></div>`;
}


/* ---------- later: each offered when it first matters ---------- */
function viewLater() {
  const L = ST.later, O = ST.org, V = ST.srv, Hs = ST.hist, nm = O.name || SPACE;
  const nAcc = HIST.filter((h: Dyn) => (Hs.acc as Dyn)[h[0]]).length, nSk = HIST.filter((h: Dyn) => (Hs.skip as Dyn)[h[0]]).length, sess = HIST.reduce((a: Dyn, h: Dyn) => a + ((Hs.acc as Dyn)[h[0]] ? h[1] : 0), 0);
  const row = (icon: Dyn, say: Dyn, extra = '', right = '') => `<div class="sr-lr"><span class="li">${icon}</span><div class="lb"><div class="say">${say}</div>${extra}</div>${right ? `<div class="lx">${right}</div>` : ''}</div>`;
  let r0;
  if (!HIST.length) r0 = '';
  else if (!Hs.open) r0 = row(IC.hist, `Bring in your <button class="sr-w" data-a="hist">Claude Code and Codex</button> history.`);
  else {
    const fin = nAcc + nSk === HIST.length;
    const rows = HIST.map((h: Dyn) => {
      const st = (Hs.acc as Dyn)[h[0]] ? `<span class="hs ok" title="Project made">${tickH}</span>` : (Hs.skip as Dyn)[h[0]] ? '<span class="hs sk">Skipped</span>' : `<span class="hs">${ib('hacc', IC.plus, 'Make a project', `data-k="${h[0]}"`)}${ib('hskip', IC.x, 'Skip', `data-k="${h[0]}"`)}</span>`;
      return `<div class="sr-hr${(Hs.acc as Dyn)[h[0]] ? ' acc' : (Hs.skip as Dyn)[h[0]] ? ' skp' : ''}"><b>${E(h[0])}</b><span class="g">${E(h[2])}</span>${st}</div>`;
    }).join('');
    r0 = row(IC.hist, fin ? `${nAcc} projects from ${sess} sessions.` : `${SUM ? `${SUM.sessions} sessions, ${SUM.folders} folders. ` : ''}Nothing leaves ${homeWords().this}.`, `<div class="sr-hl">${rows}</div>${fin ? '' : '<button class="sr-w q sr-allskip" data-a="haccall">Add all</button>'}`);
  }
  const r1 = !DEMO ? '' : row(IC.phone, `Open it on your <button class="sr-w" data-a="lphone">phone</button>.`, (L as Dyn).phone ? `<p class="sr-g">Waiting for your phone.${tickH}</p>` : '', qr());
  let r2;
  if (O.failed) r2 = row(IC.people, 'Nobody was invited. You can add people later from Team.');
  else if (O.done) r2 = row(IC.people, `${E(O.done)}${tickH}`);
  else {
    const f = O.open ? (O.step === 0
      ? `<div class="sr-fld"><input data-k="orgname" type="text" autocomplete="off" spellcheck="false" placeholder="Its name" value="${E(O.name)}"><button class="sr-kb on" data-a="orgnext" title="Next" aria-label="Next">${I.up}</button></div>`
      : `<div class="sr-fld"><input data-k="orgmail" type="text" autocomplete="off" spellcheck="false" placeholder="Emails, separated by commas" value="${E(O.emails)}"><button class="sr-kb${O.emails.trim() ? ' on' : ''}" data-a="orgsend" title="Send" aria-label="Send">${I.up}</button></div>
         <p class="sr-g">Members see what is shared with everyone. <button class="sr-w q" data-a="orglink">Copy a link instead</button></p>`) : '';
    r2 = row(IC.people, `Make an <button class="sr-w${O.open ? ' on' : ''}" data-a="org" aria-expanded="${!!O.open}">organization</button>, add people.`, f);
  }
  let r3;
  if (!LATER) r3 = '';
  else if (V.done) r3 = row(IC.server, `${E(V.done)}${tickH}`);
  else r3 = row(IC.server, `Keep it running <button class="sr-w${V.open ? ' on' : ''}" data-a="srv" aria-expanded="${!!V.open}">when ${homeWords().this} sleeps</button>.`, V.open ? `<div class="sr-pn" data-closes='[data-a="srv"]'><button class="sr-w" data-a="srvpick" data-v="computer">Another computer of yours</button><button class="sr-w" data-a="srvpick" data-v="server">${E(LATER.server)}</button></div><p class="sr-g">Until then, automations wait. Nothing is lost.</p>` : '');
  const r4 = !LATER ? '' : (L as Dyn).nodisk ? row(IC.disk, 'Okay, not now.') : (L as Dyn).disk ? row(IC.disk, `Opened Storage.${tickH}`) : row(IC.disk, `${E(LATER.disk)} <button class="sr-w" data-a="ldisk">Add storage</button>?`, '', ib('lno', IC.x, 'Not now', 'data-k="disk"'));
  return `<div class="sr-in mid">${topH(false)}<div class="sr-col wide"><div class="sr-ld">${r0}${r1}${r2}${r3}${r4}</div></div></div>`;
}


/* ---------- join: an invited person ---------- */
function projCard() {
  return !CARD ? '' : `<div class="sr-pv"><div class="fc">${['mira', 'sage', 'otto', 'rook'].map((k: Dyn) => face(k, 24, 'idle')).join('')}</div><h2>${E(CARD.title)}</h2><p><b>${E(CARD.done)}</b> of ${E(CARD.of)} booked, on pace</p></div>`;
}

function viewJoin() {
  const j = ST.jn, rec = j.to;
  // a real Space has no invite to show here yet (GAPS.md, item 12): nothing is made up
  if (!MSG.length) return `<div class="sr-in mid">${topH(false, SPACE)}<div class="sr-col"><h1 class="sr-one">Open your invite link to join.</h1></div></div>`;
  if (!j.signed) {
    const body = (j as Dyn).rec ? `<p class="sr-g ok">${foldTick}${E((j as Dyn).rec === 'device' ? 'Approve it on a device that is signed in.' : `${BY} will email you a new link.`)}</p>`
      : (j as Dyn).lost ? `<div class="sr-act"><button class="sr-btn2" data-a="rec" data-k="device">Approve on a signed-in device</button><button class="sr-btn2" data-a="rec" data-k="owner">Ask ${E(BY)}</button></div>`
      : `<div class="sr-marks">${['Google', 'Apple', 'Microsoft', 'an email link'].map((v: Dyn) => mk('jwho', v)).join('')}${ib('lost', IC.help, 'Lost your way in?')}</div>`;
    return `<div class="sr-in mid">${topH(false, SPACE)}<div class="sr-col"><h1 class="sr-one">${E(BY)} invited you to ${E(SPACE)}.</h1>${projCard()}${body}</div></div>`;
  }
  const all = MSG.map((m: Dyn) => ({ a: m[0], n: m[1], t: m[2], x: m[3], p: m[0] === 'jordan' })).concat(j.sent.map((x: Dyn) => ({ a: 'priya', n: YOU, t: 'Now', x, p: true, nw: true })));
  const msgs = all.map((m: Dyn) => `<div class="sr-m${m.nw ? ' new' : ''}">${m.p ? person(m.a, 30) : face(m.a, 30, 'idle')}<div><div class="who"><b>${m.n}</b>${m.t}</div><div class="tx">${E(m.x)}</div></div></div>`).join('');
  const toName = TEAM[rec]![0] + (rec === 'mira' ? ', lead' : '');
  const opts = j.toOpen ? `<div class="sr-pn" data-closes='[data-a="toopen"]'>${['mira', 'sage', 'otto', 'rook'].map((k: Dyn) => `<button class="sr-w${rec === k ? ' on' : ''}" data-a="to" data-k="${k}" aria-pressed="${rec === k}">${TEAM[k]![0]}${k === 'mira' ? ', lead' : ''}</button>`).join('')}</div>` : '';
  return `<div class="sr-in">${topH(false, SPACE)}<div class="sr-col top"><h1 class="sr-one sm">${E(BY)} added you to <span style="white-space:nowrap"><button class="sr-w" data-a="goal">${E(CARD?.title || SPACE)}</button>.</span></h1>
    ${CARD ? `<div class="sr-cap"><div class="n"><b>${E(CARD.done)}</b>of ${E(CARD.of)} booked, on pace</div>${rise(150, 46)}</div>` : ''}
    <div class="sr-ms">${msgs}</div>${opts}
    <div class="sr-cmp" style="margin-top:22px"><button class="sr-to" data-a="toopen" title="${E('Say it to ' + toName)}" aria-label="${E('Say it to ' + toName)}">${face(rec, 26, 'listening')}</button><input data-k="jsay" type="text" autocomplete="off" spellcheck="false" placeholder="Message ${E(toName)}" value="${E(j.draft)}"><button class="sr-send${j.draft.trim() ? '' : ' off'}" data-a="jsend" title="Send" aria-label="Send">${I.up}</button></div>
    <p class="sr-g">${j.notYou ? 'Signed out.' : `Signed in with ${E(j.via)} as ${E(YOU)}. <button class="sr-w q" data-a="notyou">Not you?</button>`}</p></div></div>`;
}

function viewDoor(o: Dyn) {
  const d = (ST as Dyn).door, P_ = PPL[d.who] || PPL.jordan, me = P_![0] && P_![0] !== 'you' ? P_![0] : '', sp = d.space === 'own' ? 'Your space' : d.space;
  const q = (s: Dyn) => `<p class="sr-g">${s}</p>`;
  const back = ib('dback', IC.back, 'Back', 'data-back="1"');
  // back to the Spaces this device keeps, for a host that has such a list (the desktop app)
  const list = ST.opt && ST.opt.back ? ib('dlist', IC.back, 'Back', 'data-back="1"') : '';
  const quiet = (a: Dyn, label: Dyn) => `<button class="sr-w q" data-a="${a}">${label}</button>`;
  // under the way in: the recovery for a lost password or code, and the code a first visit checks the server by
  const help = (forgot: Dyn) => {
    const o2 = ST.opt || {};
    const links = [forgot && o2.recover ? quiet('drecover', forgot) : '', o2.check && !d.check ? quiet('dcheck', 'Check this server') : ''].filter(Boolean);
    return `${links.length ? `<p class="sr-g">${links.join(' &nbsp; ')}</p>` : ''}${o2.check && d.check ? `<p class="sr-g">Check this code matches the one your admin sees: ${E(o2.check)}</p>` : ''}`;
  };
  const only = !(ST.opt && (ST.opt.github || (ST.opt.sso || []).length));
  const sheet = '';
  const wrap = (h1: Dyn, body: Dyn, lead = '') => `<div class="sr-in mid">${topH(false, sp)}<div class="sr-col dr">${lead}<h1 class="sr-one">${h1}</h1>${d.err && !d.busy ? q(E(d.err)) : ""}${body}</div>${sheet}</div>`;
  // the ways in are the ones the Space offers (start.options); with no answer (the prototype, the sample) all three show
  const opt = ST.opt;
  const ways = (pass: Dyn) =>
    opt
      ? `<div class="sr-act">${opt.password ? '<button class="sr-btn" data-a="dpw">Sign in with a password</button>' : ''}${opt.github ? '<button class="sr-btn2" data-a="dprov" data-v="GitHub">Sign in with GitHub</button>' : ''}${(opt.sso || []).map((n: Dyn) => `<button class="sr-btn2" data-a="dsso" data-v="${E(n)}">Sign in with ${E(n)}</button>`).join('')}</div>`
      : `<div class="sr-marks">${pass ? mk('dpass', 'Passkey', '', ' pri') : ''}${mk('dpw', 'Password')}${mk('dprov', 'GitHub')}</div>`;
  const act = (b: Dyn, extra = '') => `<div class="sr-act">${b}${extra}</div>`;
  if (d.busy) {
    const b = d.busy, joined = /^invite/.test(d.s);
    const l1 = b.via === 'link' ? 'Checking the link.' : b.via === 'passkey' ? 'Checking the passkey.' : b.via === 'password' ? 'Checking your password.' : `Asking ${E(b.via)} who you are.`;
    return wrap(joined ? `Joining ${E(sp)}.` : `Opening ${E(sp)}.`, `<p class="sr-g${b.step === 2 ? ' ok' : ''}">${b.step === 1 ? l1 : `${foldTick}${b.via === 'password' ? 'Signed in.' : me ? `You are ${E(me)}.` : 'Signed in.'}`}</p>`);
  }
  if (d.s === 'unclaimed') return wrap(`Nobody owns ${E(sp)} yet.`, q(E(UNCLAIMED_LINE)), list);
  if (d.s === 'password')
    return wrap(
      `Sign in to ${E(sp)}.`,
      `<div class="sr-fld"><input data-k="duser" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Username" value="${E(d.user || '')}"></div><div class="sr-fld"><input data-k="dpw" type="password" autocomplete="current-password" placeholder="Password" value=""><button class="sr-w q" data-a="dshow" type="button">Show</button></div>${act('<button class="sr-btn" data-a="dsubmit">Sign in</button>')}${help('Forgot password')}`,
      only && (ST.opt || list) ? list : back,
    );
  if (d.s === 'second')
    return wrap('Enter the code.', `<div class="sr-fld pl"><input data-k="dcode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 digit code" value=""><button class="sr-btn" data-a="dcodego">Continue</button></div>${help('Use a recovery code')}`, back);
  if (d.s === 'other') return wrap(`Sign in to ${E(sp)}.`, ways(false), back);
  if (d.s === 'mail') {
    if (!d.sent) return wrap('Where should the link go?', `<div class="sr-fld pl"><input data-k="dmailto" type="email" autocomplete="off" spellcheck="false" value="${E(d.mailTo)}" placeholder="you@company.com"><button class="sr-btn" data-a="dsend">Send</button></div>`, back);
    return wrap('Check your mail.', `${q(`Link sent to ${E(d.mailTo)}. It works once.`)}${act('<button class="sr-btn" data-a="dlink">Open the link</button>', ib('dsend', IC.swap, 'Send it again'))}`, back);
  }
  if (d.s === 'expired') return wrap('That link expired.', act('<button class="sr-btn" data-a="dsend">Send a new link</button>'));
  const invited = D.BY ? `${E(BYNAME)} invited you to ${E(sp)}.` : `You are invited to ${E(sp)}.`;
  if (d.s === 'invite') return wrap(invited, `${projCard()}${ways(false)}`);
  if (d.s === 'invite-in') return wrap(invited, `${projCard()}${act(`<button class="sr-btn" data-a="djoin">Join ${E(sp)}</button>`)}${me ? q(`You are ${E(me)}. <button class="sr-w q" data-a="dotheracct">Not you?</button>`) : ''}`);
  if (d.s === 'used') return wrap('This invite was already used.', d.asked ? `<p class="sr-g ok">${foldTick}${D.BY ? `Asked ${E(BY)}.` : 'Asked for a new one.'}</p>` : act(`<button class="sr-btn" data-a="dasknew">Ask ${D.BY ? `${E(BY)} ` : ''}for a new one</button>`, '<button class="sr-w q" data-a="dsignin">Sign in</button>'));
  if (d.s === 'asleep') return wrap(`${E(sp.charAt(0).toUpperCase() + sp.slice(1))} is not answering.`, `${act('<button class="sr-btn" data-a="dtry">Try again</button><button class="sr-btn2" data-a="down">Open my own space</button>', ib('dwake', IC.bell, 'Email me when it is back'))}${d.tried ? q('Still not answering.') : ''}${d.wake ? `<p class="sr-g ok">${foldTick}One email when it answers.</p>` : ''}`);
  if (d.s === 'device') return wrap(D.BY ? `Approve this iPad on ${E(BY)}'s MacBook.` : 'Approve this on a device that is already signed in.', `<p class="sr-g${d.ok ? ' ok' : d.na ? '' : ' wait'}">${d.ok ? `${foldTick}Approved.` : d.na ? 'This cannot be approved from another device. Go back and sign in another way.' : 'Waiting for approval.'}</p>${d.ok && isStill() ? act('<button class="sr-btn" data-a="dgo">Continue</button>') : ''}`, back);
  return wrap(E(d.line) || (opt || !DEMO ? `Sign in to ${E(sp)}.` : 'You are signed out. Nothing stopped.'), `${ways(true)}${help('')}`, opt || !DEMO ? list : `<span class="sr-who-face">${person(d.who, 56)}</span>`);
}




function wave(w: Dyn, h: Dyn) { return `<svg viewBox="0 0 ${w} ${h}" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M0 ${h * .62}H${w * .46}" stroke="currentColor" stroke-width="1.8"/><circle cx="${w * .46}" cy="${h * .62}" r="3" fill="currentColor"/><path d="M${w * .46} ${h * .62}L${w} ${h * .12}" class="c4" stroke-width="1.3" stroke-dasharray="2 4"/></svg>`; }

function rise(w: Dyn, h: Dyn) { const y = (v: Dyn) => (h - 4 - v * (h - 10)).toFixed(1); const pts = [[0, 0], [.2, .08], [.35, .08], [.5, .2], [.62, .2], [.78, .3]]; return `<svg viewBox="0 0 ${w} ${h}" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M0 ${y(0)}L${w * .78} ${y(.3)}L${w - 2} ${y(.42)}" class="c4" stroke-width="1.3" stroke-dasharray="2 4"/><path d="${pts.map((p: Dyn, i: Dyn) => (i ? 'L' : 'M') + (p[0] * w).toFixed(1) + ' ' + y(p[1])).join('')}" stroke="currentColor" stroke-width="1.8"/><circle cx="${w * .78}" cy="${y(.3)}" r="3" fill="currentColor"/></svg>`; }


function qr() {
  let s = 7, rects = '';
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const N = 21, fin = (x: Dyn, y: Dyn) => (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!fin(x, y) && rnd() > .54) rects += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
  const f = (x: Dyn, y: Dyn) => `<path d="M${x} ${y}h7v7h-7z M${x + 1} ${y + 1}v5h5v-5z" fill-rule="evenodd"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`;
  return `<svg class="sr-qr" viewBox="0 0 21 21" fill="currentColor" shape-rendering="crispEdges">${rects}${f(0, 0)}${f(14, 0)}${f(0, 14)}</svg>`;
}
  return { viewEmpty, viewSaid, viewFolder, viewKit, viewSetup, viewLanded, viewLater, viewJoin, viewDoor };
}
