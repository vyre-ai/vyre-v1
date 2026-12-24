import { CastName, castName } from '../cast.ts';
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import type { Surface } from "../surface.ts";
void (null as unknown as Surface);

/** Part of sys.ts, moved out to keep each file under 400 lines. `c` carries what these functions use from the surface's closure. */
export function makePartsSys(c: Dyn) {
  const { SAMPLE, SPACE, DEV, DEVICES, FAILS, I, KEPT, S, grp, ib, ics, on, tipOf, viewAI, oldPage, lacks } = c;


const WAYS: Record<string, Dyn> = {
  net: { n: 'Same network', phrase: 'directly, over your own network', cost: 'Free.', needs: 'Both on the same Wi-Fi or cable. Nothing to set up.', test: 'Today 13:41, 4 ms' },
  addr: { n: 'Public address', phrase: 'directly, at your public address', cost: 'Free. The address is yours.', needs: 'A name you own, such as vyre.northwind.example. Vyre asks your router once.', test: '9 December, 38 ms' },
  fwd: { n: 'Vyre relay', phrase: 'through a Vyre relay that cannot read anything', cost: 'Included in your plan.', needs: 'Nothing from you. It carries locked packets and keeps none.', test: 'Today 13:41, 61 ms' },
};

const QUEUE = [`Your answer to ${castName("dana")} Kim at Tidewater Clinic`, `Your note to ${castName("priya")} about the pricing page`, 'Your OK on version 3 of the email'];

const viewLink = () => {
  const s = S.link, W = WAYS[s.way];
  const devs = DEVICES.map((d: Dyn) => {
    const lost = s.drop === 'dropped', away = (s.away && d.id === 'sp') || lost, open = !!(s.open as Dyn)[d.id];
    const sub = lost ? 'Waiting for the Mac since 14:02' : away ? 'Away since 13:10. Nothing is lost.' : d.how;
    return `<div class="sy-row${open ? ' open' : ''}"><button class="sy-main" data-a="dev" data-id="${d.id}">${DEV[d.ic]}<span class="sy-t"><b>${E(d.n)}</b><span>${E(sub)}</span></span>
      <span class="sy-r"><span class="sy-state">${lost ? 'Waiting' : away ? 'Away' : 'Active'}</span><span class="sy-chev">${I.chev}</span></span></button>
      ${open ? `<div class="sy-more"><div class="sy-fact"><span>Reached</span><div><span class="sy-ln">${E(d.how)}. ${E(d.note)}</span></div></div>
        <div class="sy-fact"><span>${away ? 'Since' : 'Now'}</span><div><span class="sy-ln">${lost ? 'Waiting for the Mac since 14:02. Nothing is lost. It catches up when the Mac is back.' : away ? 'Away since 13:10. Nothing is lost. It catches up when it is back.' : 'Here now. Everything is up to date.'}</span></div></div></div>` : ''}</div>`;
  }).join('');
  const drop = s.drop === 'dropped' ? `<div class="sy-drop"><p><span class="am">Lost the Mac at 14:02.</span> Nothing is lost. <button class="sy-w" data-a="queue">3 messages wait</button> and send when it is back.</p>${s.q ? queueList() : ''}</div>`
    : s.drop === 'caught' ? `<div class="sy-drop"><p>Back at 14:09. <button class="sy-w" data-a="queue">3 messages sent</button>, 12 acts read.</p>${s.q ? queueList() : ''}</div>` : '';
  const ways = s.ways ? `<div class="sy-list" style="margin-top:16px">${Object.keys(WAYS).map((k: Dyn) => { const w = WAYS[k], on = s.way === k; return `<div class="sy-row open"><div class="sy-main" style="min-height:48px;padding-top:8px;padding-bottom:0"><span class="sy-t" style="overflow:visible"><b>${w.n}</b></span><span class="sy-r">${on ? '<span class="sy-ok">' + I.check + 'In use</span>' : `<button class="sy-quiet" data-a="way" data-id="${k}">Use this way</button>`}</span></div>
      <div class="sy-more" style="padding-top:0;padding-left:2px"><div class="sy-fact"><span>Costs</span><div><span class="sy-ln">${E(w.cost)}</span></div></div><div class="sy-fact"><span>Needs</span><div><span class="sy-ln">${E(w.needs)}</span></div></div>
      <div class="sy-fact"><span>Last test</span><div><span class="sy-ln">${E((s.tests as Dyn)[k] || w.test)}  ${ib('waytest', 'refresh', 'Test again', `data-id="${k}"`)}</span></div></div></div></div>`; }).join('')}</div>` : '';
  return `<div class="sy-page">
    ${drop}
    <div class="sy-home">${DEV.mini}<div><b>${E(SPACE)} runs on Studio Mac mini</b><span class="s"${s.drop === 'dropped' ? ' style="color:var(--amber)"' : ''}>${s.drop === 'dropped' ? 'Not reachable since 14:02. Its agents keep working.' : s.drop === 'caught' ? 'Back at 14:09. Awake for 14 days' : 'Awake for 14 days'}</span></div><span class="sy-ics" style="margin-left:auto">${ics('link')}</span></div>${tipOf('link')}
    <div class="sy-sec" style="margin-top:26px"><p class="sy-reach">Your phone reaches this Mac <button class="sy-w" data-a="ways" aria-expanded="${s.ways}">${E(W.phrase)}</button>.</p>${ways}</div>
    <div class="sy-sec" style="margin-top:28px"><div class="sy-list">${devs}</div></div>
    <div class="sy-list sy-gap"><div class="sy-row"><div class="sy-main"><span class="sy-t"><b>Space key</b><span class="c2 mono">4F2A 9C1E 07B3 D85A</span></span><span class="sy-r">${ib('copy', s.copied ? 'check' : 'copy', s.copied ? 'Copied' : 'Copy the Space key')}</span></div></div></div></div>`;
};

const queueList = () => `<div class="sy-qs">${QUEUE.map((q: Dyn) => `<span>${E(q)}</span>`).join('')}</div>`;


const gaugeRow = (n: Dyn, val: Dyn, pct: Dyn, small: Dyn) => `<div class="sy-lg"><b>${n}</b><span class="sy-bar"><i style="width:${pct}%"></i></span><span class="v">${val}</span><small>${small}</small></div>`;

const viewStorage = () => {
  const s = S.storage;
  const kept = KEPT.map((k: Dyn) => {
    const open = !!(s.open as Dyn)[k.id];
    return `<div class="sy-row${open ? ' open' : ''}"><button class="sy-main" data-a="${k.open ? 'go' : 'keptopen'}" data-id="${k.id}"><span class="sy-t"><b>${k.n}</b></span><span class="sy-r"><span class="sy-sum" style="color:var(--ink)">${k.size}</span><span class="sy-chev">${I.chev}</span></span></button>
      ${open && k.note ? `<div class="sy-more" style="padding-left:2px"><div class="sy-fact"><span>What it holds</span><div><span class="sy-ln">${k.note}</span></div></div><div class="sy-fact"><span>Last copy</span><div><span class="sy-ln">Today, 02:00. Next copy tonight.</span></div></div></div>` : ''}</div>`;
  }).join('');
  const fails = FAILS.map((f: Dyn) => `<div class="sy-row${(s.open as Dyn)[f.id] ? ' open' : ''}"><button class="sy-main" data-a="failopen" data-id="${f.id}"><span class="sy-t"><b>${f.n}</b><span>${f.when}</span></span><span class="sy-r"><span class="dim hide-s">${f.size}</span><span class="sy-chev">${I.chev}</span></span></button>
      ${(s.open as Dyn)[f.id] ? `<div class="sy-more" style="padding-left:2px"><div class="sy-code">${f.lines.map(E).join('\n')}</div><div class="sy-fact" style="border:0"><span>Kept</span><div><span class="sy-ln">Five minutes around it, ${f.size}, until ${f.until}</span></div></div></div>` : ''}</div>`).join('');
  const packedRow = sRow('packed', 'Compressed logs', 'Older than 30 days', `<div class="sy-pack"><div class="sy-pk"><span>Before</span><span class="t"><i style="width:100%;background:var(--track)"></i></span><b>4.2 GB</b></div><div class="sy-pk"><span>Packed</span><span class="t"><i style="width:7.4%;min-width:6px;background:var(--ink)"></i></span><b>310 MB</b></div></div>
    <div class="sy-fact"><span>Stays</span><div><span class="sy-ln">Every message, decision and result stays readable. A packed part opens again when asked.</span></div></div>
    <div class="sy-acts">${s.packed ? `<span class="sy-ok">${I.check}Opened a packed part from 4 November in 0.4 s</span>` : `<button class="sy-quiet" data-a="unpack">Open a packed part</button>`}</div>`, '4.2 GB to 310 MB');
  const debugRow = sRow('debug', 'Debug log', 'Fixed at 200 MB', `<div class="sy-fact"><span>When full</span><div><span class="sy-ln">The oldest lines go.</span></div></div>
    <div class="sy-fact"><span>Repeats</span><div><span class="sy-ln">Checked mail, nothing new, 43,200 times. A repeated event is stored once with a count.</span></div></div>`, '138 of 200 MB');
  const lightRow = sRow('light', 'Resource use', 'Within budget', `<div class="sy-lite">${gaugeRow('Memory at rest', '310 MB of 400', 77.5, '')}${gaugeRow('Processor at rest', '0.4% of 2%', 20, '')}${gaugeRow('Start', '6 s of 10', 60, '')}${gaugeRow('Growth', '38 MB a day', 76, '')}<div class="sy-fact" style="border:0"><span>Parts</span><div><span class="sy-ln">9 of 34 are loaded. The rest load when used.</span></div></div></div>`, '');
  return `<div class="sy-page"><p class="sy-reach" style="font-size:17px;max-width:none;margin-bottom:6px">${E(SPACE)} holds 13.8 GB on this disk, 96 GB free. Last backup at 03:00.</p>
    ${grp('Data', 'st1')}<div class="sy-list">${kept}</div>
    ${grp('Logs', 'st2')}<div class="sy-list">${packedRow}${debugRow}${fails}${reportRow()}</div>
    ${grp('Retention', 'st3')}${holdSec()}
    ${grp('Performance', 'st4')}<div class="sy-list">${lightRow}</div></div>`;
};


const RT = [
  { k: 'mem', n: 'Idle memory', v: '310 MB', pct: 77.5, bud: 'Budget 400 MB. Vyre stays under it while nothing is happening.' },
  { k: 'cpu', n: 'Idle processor', v: '0.4%', pct: 20, bud: 'Budget 2%. Agents waiting cost almost nothing.' },
  { k: 'start', n: 'Time to start', v: '6 s', pct: 60, bud: 'Budget 10 s, from opening to ready.', over: { v: '11 s', bud: 'Over the 10 s budget.', did: 'Vyre now loads the mail index when it is first used. The next start takes about 7 s, and Vyre checks again then.' } },
  { k: 'disk', n: 'Disk a day', v: '38 MB', pct: 76, bud: 'Budget 50 MB. About 6 years of room on this disk.' },
];

const viewRuntime = () => {
  const over = !!S.runtime.over;
  const rows = RT.map((r: Dyn) => { const o = over && r.over, v = o ? r.over.v : r.v;
    return `<div class="sy-lg"><b>${r.n}</b><span class="sy-bar${o ? ' warn' : ''}"><i style="width:${o ? 100 : r.pct}%"></i></span><span class="v"${o ? ' style="color:var(--amber);font-weight:500"' : ''}>${v}</span><small>${o ? `<span style="color:var(--amber)">${r.over.bud}</span> ${r.over.did}` : r.bud}</small></div>`; }).join('');
  return `<div class="sy-page">
    ${over ? `<div class="sy-drop"><p><span class="am">Time to start went over its budget.</span> Vyre has already acted on it.</p></div>` : ''}
    <div class="sy-sec" style="margin-top:26px"><div class="sy-lite">${rows}</div><div class="sy-row"><div class="sy-main"><span class="sy-t"><b>Parts loaded</b><span>The rest load when used</span></span><span class="sy-r">9 of 34</span></div></div>
      </div></div>`;
};


const INST: Record<string, Dyn> = {
  ready: { h: `Vyre is healthy on ${E(SPACE)} box.`, rows: [['Version', '2.0.3'], ['Awake', '14 days'], ['Disk', '41% free'], ['Last copy', 'Today, 02:00']], u: 'Up to date. <button class="sy-w" data-a="icheck">Check for updates</button>' },
  updated: { h: `Vyre is healthy on ${E(SPACE)} box.`, rows: [['Version', '2.0.3'], ['Awake', '14 days'], ['Disk', '41% free'], ['Last copy', 'Today, 02:00']], u: 'Updated to 2.0.3 at 03:10 last night. <button class="sy-w" data-a="iback">One press to go back.</button>' },
  rolledback: { h: `Vyre is healthy on ${E(SPACE)} box.`, rows: [['Version', '2.0.2'], ['Awake', '14 days'], ['Disk', '41% free'], ['Last copy', 'Today, 02:00']], u: 'Went back to 2.0.2 at 09:05. Nothing was lost. <button class="sy-w" data-a="iagain">Update to 2.0.3 again</button> when you are ready.' },
};

const viewInstall = () => {
  const s = S.install; let body;
  if (s.state === 'first') {
    body = `<div class="sy-sec" style="margin-top:28px">
      <div class="sy-key" style="padding:10px 0 0"><input class="sy-in" data-in="box" value="${E(s.name)}" style="font-family:var(--ui);font-size:15px" spellcheck="false" placeholder="Name this box" aria-label="Name this box"><button class="sy-quiet pri" data-a="icode">${s.code ? 'Waiting for your phone' : 'Sign in'}</button></div>
      ${s.code ? `<div class="sy-codebox"><span class="sy-big">482 916</span><span>Approve this code on your phone.</span></div>` : ''}</div>`;
  } else {
    const d = INST[s.state];
    body = `<div class="sy-sec" style="margin-top:28px"><p class="sy-idea" style="margin-top:0;max-width:30ch">${d.h}</p>
      <div class="sy-list" style="margin-top:20px">${d.rows.map((r: Dyn) => `<div class="sy-row"><div class="sy-main" style="min-height:48px"><span class="sy-t"><b>${r[0]}</b></span><span class="sy-r"><span style="color:var(--ink)">${r[1]}</span></span></div></div>`).join('')}</div>
      <p class="sy-reach" style="margin-top:22px">${d.u}</p>${s.checked ? '<p class="sy-note" style="margin-top:6px">Checked just now. 2.0.3 is the newest.</p>' : ''}</div>`;
  }
  return `<div class="sy-page">${body}</div>`;
};



const HELD = [['Messages', 214], ['Files', 38], ['Records', 12], ['Acts', 41]];

const ERASE = { name: `${CastName("dana")} Kim`, rows: [
  ['Messages', 23, '14 deleted. 9 stay: they are in the Tidewater Group hold, until the case closes.'],
  ['Records', 4, 'Deleted: her row in Leads and three replies.'],
  ['Files', 2, 'Deleted: two email drafts that name her.'],
  ['Invoices', 2, 'Stay. The law keeps tax records for 7 years.'],
  ['Activity', 61, 'Stays. It is the audit record. Her name is replaced by “a former contact”.']] };

const ERASE_ITEMS = [`Reply to ${castName("dana")} Kim, Tidewater Clinic, 9 December`, `Her row in Leads: Tidewater Clinic, ${castName("dana")} Kim, Owner`, 'Draft email “Fewer no-shows at Tidewater Clinic”', 'Three more messages from the last 2 weeks', '14 messages in all, with the rows and files above'];

const sRow = (id: Dyn, title: Dyn, sub: Dyn, body: Dyn, right?: Dyn) => { const o = !!(S.storage.open as Dyn)[id]; return `<div class="sy-row${o ? ' open' : ''}"><button class="sy-main" data-a="keptopen" data-id="${id}"><span class="sy-t" style="overflow:visible"><b style="white-space:normal">${title}</b>${sub ? `<span>${sub}</span>` : ''}</span><span class="sy-r">${right ? `<span class="sy-sum" style="color:var(--ink)">${right}</span>` : ''}<span class="sy-chev">${I.chev}</span></span></button>${o ? `<div class="sy-more" style="padding-left:2px">${body}</div>` : ''}</div>`; };

const holdSec = () => {
  const s = S.storage, n = HELD.reduce((a: Dyn, b: Dyn) => a + b[1], 0);
  const hold = sRow('hold', 'Legal hold', 'Tidewater Group, until the case closes. ' + n + ' things on hold', `
    <div class="sy-fact"><span>Freezes</span><div><span class="sy-ln">${HELD.map((h: Dyn) => h[1] + ' ' + h[0].toLowerCase()).join(', ')}</span></div></div>
    <div class="sy-fact"><span>Set by</span><div><span class="sy-ln">${CastName("jordan")}, on 2 December. Until you say the case is closed.</span></div></div>
    <div class="sy-fact"><span>While held</span><div><span class="sy-ln">Nothing held can be deleted, by a person or an agent.</span>
      ${s.tryDel ? `<span class="sy-ln" style="color:var(--ink)"><b style="font-weight:500">Not deleted.</b>&nbsp;Pricing call notes.docx is one of 38 files on hold for Tidewater Group, set by ${castName("jordan")} on 2 December.</span>` : `<button class="sy-quiet" data-a="trydel">Try to delete a file</button>`}</div></div>`);
  const dana = /dana/i.test(s.ename), some = s.ename.trim().length > 2;
  const er = s.erased ? `<div class="sy-fact" style="flex-direction:column;gap:6px"><p class="sy-reach" style="font-size:16px;font-weight:500;max-width:none;color:var(--ink)">Deleted 20 things about ${castName("dana")} Kim on 12 December, 14:20. 72 stay: 9 on hold, 2 by law, 61 audit acts.</p><span class="sy-ln c3">The receipt is in Activity.</span><div class="sy-acts" style="padding-top:6px">${s.saved ? `<span class="sy-ok">${I.check}Receipt saved to Files</span>` : '<button class="sy-quiet" data-a="rsave">Save the receipt</button>'}</div></div>`
    : dana ? `<div class="sy-lite" style="margin-top:6px">${ERASE.rows.map((r: Dyn) => `<div class="sy-eg"><b>${r[0]}</b><span class="n">${r[1]}</span><span class="w">${r[2]}</span></div>`).join('')}</div>
      <div class="sy-ask"><b>Delete 20 things about ${castName("dana")} Kim?</b><span>72 stay, and the reasons are above. This is held for your OK and cannot be undone.</span>
        ${s.ereview ? `<div class="sy-qs" style="margin:2px 0 4px">${ERASE_ITEMS.map((x: Dyn) => `<span>${E(x)}</span>`).join('')}</div>` : ''}
        <div class="sy-acts" style="padding-top:8px"><button class="sy-quiet" data-a="ereview">${s.ereview ? 'Hide the list' : 'Review'}</button><button class="sy-quiet pri" data-a="erase">Delete 20 things</button></div></div>`
    : some ? `<div class="sy-found" style="padding-top:12px">Vyre holds nothing under “${E(s.ename.trim())}”. Try the name as it is written in Records.</div>` : '';
  const erase = sRow('erase', 'Delete a person’s data', '', `<div class="sy-key" style="padding:4px 0 0"><input class="sy-in" data-in="ename" placeholder="Type a name" value="${E(s.ename)}" style="font-family:var(--ui)" spellcheck="false" autocomplete="off"></div>${er}`);
  const exp = sRow('export', 'Export', 'Everything, as one file', s.xdone ? `<div class="sy-fact" style="flex-direction:column;gap:4px"><span class="sy-ok">${I.check}Exported 13.8 GB on 12 December, 14:21</span><span class="sy-ln c3">${E(SPACE)} 2026-12-17 is in Documents.</span></div>` : `
    <div class="sy-fact"><span>Contains</span><div><span class="sy-ln">Chats and sessions, 1.1 GB</span><span class="sy-ln">Activity and decisions, 84 MB</span><span class="sy-ln">Records, 210 MB, as tables</span><span class="sy-ln">Files, 12.4 GB, as they are</span></div></div>
    <div class="sy-fact"><span>Left out</span><div><span class="sy-ln">Secrets in the Vault. They stay locked here.</span></div></div>
    <div class="sy-fact"><span>Lands</span><div><span class="sy-ln">In Documents on this Mac, about 13.8 GB. The disk has room.</span></div></div>
    <div class="sy-acts"><button class="sy-quiet pri" data-a="xgo">Export 13.8 GB</button></div>`);
  return `<div class="sy-list">${hold}${erase}${exp}</div>`;
};

const reportRow = () => { const s = S.storage;
  return sRow('report', 'Report a problem', 'Something wrong? Vyre gathers the last ten minutes', s.rsent ? `<div class="sy-fact" style="flex-direction:column;gap:4px"><span class="sy-ok">${I.check}Sent to Vyre at 13:47</span><span class="sy-ln c3">Nothing else left this computer. A reply comes by email.</span></div>` : `
    <div class="sy-fact"><span>Covers</span><div><span class="sy-ln">13:36 to 13:46 today</span></div></div>
    <div class="sy-fact"><span>Would send</span><div><span class="sy-ln">The debug log for those minutes, 184 KB</span><span class="sy-ln">12 acts from Activity, without their contents</span><span class="sy-ln">Vyre 2.0.3, the box, and how it is reached</span></div></div>
    <div class="sy-fact"><span>Left out</span><div><span class="sy-ln">Messages, files and records. Secrets are removed: 3 keys and 2 tokens in the log were hidden.</span></div></div>
    <div class="sy-code">13:41:02  Instantly  POST /campaigns/leads  429\n13:41:02  authorization: ••••••••••••\n13:41:05  retry 1 of 3</div>
    <div class="sy-acts"><button class="sy-quiet pri" data-a="rsend">Send to Vyre</button></div>`); };

// Network, Storage, Performance and Computers are drawn from the sample alone, so with a real server each one is the line that opens the screen that does the job.
const elsewhere = (id: string, label: string) => () => `<div class="sy-page">${oldPage(id, label) || `<p class="sy-reach">${lacks(id) ? 'There is nothing to set here.' : `An owner or admin of ${E(SPACE)} looks after this.`}</p>`}</div>`;
const VIEWS: Record<string, Dyn> = SAMPLE ? { ai: viewAI, link: viewLink, storage: viewStorage, runtime: viewRuntime, install: viewInstall }
  : { ai: viewAI, link: elsewhere('network', 'Open address and network'), storage: elsewhere('backups', 'Open backups'), runtime: elsewhere('speed', 'See how fast it is'), install: elsewhere('computers', 'Open computers') };
  return { WAYS, QUEUE, viewLink, queueList, gaugeRow, viewStorage, RT, viewRuntime, INST, viewInstall, HELD, ERASE, ERASE_ITEMS, sRow, holdSec, reportRow, VIEWS };
}
