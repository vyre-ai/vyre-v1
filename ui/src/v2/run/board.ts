// The board and a group's column: the head sentence, the standing-trouble notes, what waits, the 24-hour row, the list of automations, the agents, and the add card.
import { CastName, castName } from '../cast.ts';
import type { Agent, Loop, Understood } from './types.ts';
import type { State } from './views.ts';
import { connectButton, face, ib, loopById, nRun, numbers, pacedLine, proj, runLine } from './views.ts';
import { E, I, Nn, agName, nn, parse } from './words.ts';

/* ---------- the head sentence and the notes ---------- */

export const statusLine = (S: State): string => {
  const n = nRun(S);
  const np = S.b.loops.length - n;
  const f = S.board.fail;
  if (f === 'limit') return `${n} running, ${np} paused. Nothing is lost.`;
  if (f === 'slept') return `${n} running. 3 runs missed while this Mac slept; ran once at 08:12.`;
  if (f === 'cause') return `${n} running. 3 stopped for one reason at 02:10 and ran again.`;
  if (f === 'broke') return `${n - 1} running, 1 stopped. Nothing was sent twice.`;
  const w = (S.board.rest ?? []).filter((x) => !x.done).length;
  if (w) return `${n} running, ${w} waiting.`;
  return `${n} running${np ? `, ${np} paused` : ''}.${S.b.loops.some((l) => l.kept && l.failed) ? '' : ' All fine.'}`;
};

export interface Note {
  s: string;
  d: string;
  b: Array<[string, string, number]>;
  ok?: 1;
}
export const NOTE: Record<string, Note> = {
  limit: {
    s: 'Paused. Your Claude Work reached its limit at 14:02. It resumes at 19:00, or run this one on ChatGPT Plus.',
    d: 'Waiting: Writes the daily report. Nothing is lost.',
    b: [['switch', 'Use ChatGPT Plus', 1]],
  },
  slept: {
    s: '3 runs missed while this Mac slept; ran once at 08:12.',
    d: 'Your Mac slept from 01:10 to 08:11. Inbox check, Bounce cleanup and Spend check each ran once on waking. Nothing was skipped.',
    b: [['showslept', 'Details', 0]],
    ok: 1,
  },
  cause: {
    get s() { return `3 ${nn(3)} stopped for one reason. ${CastName("rook")} fixed it at 02:31; all three ran again.`; },
    d: 'Instantly renamed a field at 02:10. Nothing was sent twice.',
    b: [['repair', 'Details', 0]],
    ok: 1,
  },
  broke: {
    s: 'Stopped. Spend check failed twice: Meta refused the login.',
    get d() { return `${CastName("otto")} already signed in again from the Vault and was refused again. Nothing was sent or changed, and yesterday’s numbers are still here.`; },
    b: [
      ['retry', 'Retry', 1],
      ['askotto', `Ask ${castName("otto")}`, 0],
    ],
  },
};
const CAUSE = ['fu', 'rw', 'wh'];

const lk = (S: State, id: string): string => `<button class="rn-lk" data-a="loop" data-id="${E(id)}">${E(loopById(S, id)?.n ?? id)}</button>`;
const slept3 = (S: State): string => `<p class="d">${['ic', 'bc', 'sc'].map((id) => lk(S, id)).join(', ')}.</p>`;
const repairBlock = (S: State): string => `<div class="rn-rep"><div class="rn-uses"><span>Before</span><span class="rn-ft">The three ${nn(3)} read the address from a field called Email.</span></div>
  <div class="rn-uses"><span>After</span><span class="rn-ft">Instantly now calls it Work email. ${CastName("rook")} changed the three ${nn(3)} to read Work email, and tried each once.</span></div>
  <div class="rn-uses"><span>Waited</span><span class="rn-ft">${CAUSE.map((id) => `${lk(S, id)}<span class="rn-wt2"> waited 21 min, then ran.</span>`).join('<br>')}</span></div></div>`;

const noteBlock = (S: State): string => {
  const f = S.board.fail;
  const n = f ? NOTE[f] : undefined;
  if (!n) return '';
  const open = S.board.repair;
  if (n.ok)
    return `<div class="rn-note"><div class="rn-nt"><div class="rn-nh"><p>${E(n.s)}</p><button class="rn-ib rn-nc${open ? ' open' : ''}" data-a="repair" title="Details" aria-label="Details" aria-expanded="${open}">${I.chev}</button></div>${open ? `<p class="d">${E(n.d)}</p>${f === 'cause' ? repairBlock(S) : slept3(S)}` : ''}</div></div>`;
  return `<div class="rn-note"><div class="rn-nt"><p class="am">${E(n.s)}</p><p class="d">${E(n.d)}</p><div class="rn-acts">${n.b.map((x) => `<button class="rn-btn${x[2] ? ' pri' : ''}" data-a="${x[0]}">${E(x[1])}</button>`).join('')}</div></div></div>`;
};

const restingBlock = (S: State): string => {
  const live = (S.board.rest ?? []).filter((x) => !x.done);
  if (!live.length) return '';
  return `<div class="rn-rest">${live.map((x) => `<div class="rn-rl"><span class="${x.am ? 'am' : ''}"><b>${E(x.n)}:</b> ${E(x.t)}</span><span class="rn-sa">${x.acts.map((a) => `<button class="rn-tb" data-a="rest" data-k="${E(x.id)}" data-v="${E(a[0])}">${E(a[1])}</button>`).join('')}</span></div>`).join('')}</div>`;
};
/* ---------- the board ---------- */

export const readout = (S: State, sel: { l: string; i: number } | null): string => {
  if (!sel) return '';
  const l = loopById(S, sel.l);
  const t = l?.ticks[sel.i];
  if (!l || !t) return '';
  return `<time${t.bad ? ' class="am"' : ''}>${E(t.day)} ${E(t.t)}</time><b>${E(l.tl)}</b><span>${E(t.text)}</span>`;
};

/** Marks on the 24-hour row sit at these clock times; the position of a mark is the tick's own `x`. */
const GRID: Array<[string, number, boolean]> = [
  ['18:00', 4.25 / 24, true],
  ['00:00', 10.25 / 24, true],
  ['06:00', 16.25 / 24, true],
  ['12:00', 22.25 / 24, true],
  ['15:00', 1.25 / 24, false],
  ['21:00', 7.25 / 24, false],
  ['03:00', 13.25 / 24, false],
  ['09:00', 19.25 / 24, false],
];

const timeline = (S: State, loops: Loop[], sel: { l: string; i: number } | null): string => {
  const lines = GRID.map(([, x, maj]) => `<i class="rn-gl${maj ? ' maj' : ''}" style="left:${(x * 100).toFixed(4)}%"></i>`).join('');
  const labs = GRID.filter(([m]) => ['18:00', '00:00', '06:00'].includes(m))
    .map(([m, x]) => `<span style="left:${(x * 100).toFixed(4)}%">${m}</span>`)
    .join('');
  const slept = S.board.fail === 'slept' && S.b.slept;
  let h = `<div class="rn-tl"><div class="rn-tr rn-head"><span class="rn-lab"></span><div class="rn-trk rn-hrs">${labs}<span class="rn-nowl" style="left:100%">now</span></div></div>`;
  let lastP: string | null = null;
  for (const l of loops) {
    if (l.p !== lastP) {
      lastP = l.p;
      const p = proj(S, l.p);
      h += `<div class="rn-tr rn-grp"><button class="rn-lab rn-gn" data-a="proj" data-id="${E(p.id)}" title="${E(p.n)}">${E(p.n)}</button><div class="rn-trk"></div></div>`;
    }
    const pz = S.paused[l.id];
    h +=
      `<div class="rn-tr${pz ? ' paused' : ''}"><button class="rn-lab rn-ln" data-a="loop" data-id="${E(l.id)}" title="${E(l.n)}. Open it">${E(l.tl)}</button><div class="rn-trk">${lines}${l.idle && !l.ticks.length ? `<span class="rn-idle">${E(l.idle)}</span>` : ''}` +
      (slept ? `<i class="rn-sl" style="left:${(slept.from * 100).toFixed(2)}%;width:${((slept.to - slept.from) * 100).toFixed(2)}%"></i>` : '') +
      l.ticks
        .map(
          (t, i) =>
            `<button class="rn-tk${t.bad ? ' bad' : ''}${sel && sel.l === l.id && sel.i === i ? ' on' : ''}" style="left:${(t.x * 100).toFixed(3)}%" data-a="tick" data-l="${E(l.id)}" data-i="${i}" aria-pressed="${!!sel && sel.l === l.id && sel.i === i}" aria-label="${E(l.tl)}, ${E(t.day)} ${E(t.t)}. ${E(t.text)}"></button>`,
        )
        .join('') +
      `<i class="rn-nw"></i></div></div>`;
  }
  return h + '</div>';
};


const loopRow = (S: State, l: Loop, st: { open: Record<string, boolean> }): string => {
  const open = !!st.open[l.id];
  const pz = !!S.paused[l.id];
  const busy = !!S.running[l.id];
  const lastTxt = pz ? 'Paused' : busy ? 'Running' : l.last;
  const head = `<button class="rn-main" data-a="row" data-id="${E(l.id)}" aria-expanded="${open}">
    <span class="rn-who">${face(l.a, 22, pz ? 'resting' : busy ? 'working' : 'idle')}</span>
    <span class="rn-t"><b${l.long ? ' class="wrap"' : ''}><span class="rn-nm">${E(l.n)}</span></b><span>${l.whenHtml ?? E(l.when)}</span></span>
    <span class="rn-last"><span${(l.fixed || l.stuck) && !pz ? ' class="am"' : ''}>${E(lastTxt)}</span></span>
    <span class="rn-next">${pz ? (S.board.fail === 'limit' && l.id === 'dr' ? 'Resumes 19:00' : 'Paused') : E(l.next)}</span><span class="rn-chev">${I.chev}</span></button>`;
  if (!open) return `<div class="rn-row${pz ? ' paused' : ''}" data-id="${E(l.id)}">${head}</div>`;
  const hist = l.hist.length
    ? l.hist.slice(0, l.nh || 5).map(runLine).join('')
    : !l.kept ? `<div class="rn-run"><span class="rn-rr dim">No runs yet. The first one is ${E((l.next || '').toLowerCase())}.</span></div>`
    /* a kept loop's list holds no past runs: say none only when it has never run */
    : l.last === 'Not run yet' ? '<div class="rn-run"><span class="rn-rr dim">No runs yet.</span></div>' : '';
  const ask = S.asked[l.id] ? `<div class="rn-okl">${I.check}<span>${E(S.asked[l.id])}</span></div>` : '';
  const more = `<div class="rn-more">
    ${numbers(l) ? `<p class="rn-num">${E(numbers(l))}</p>` : ''}
    ${hist}
    <div class="rn-acts">${ib('loop', I.open, 'Open', l.id)}${ib('pause', pz ? I.play : I.pause, pz ? 'Resume' : 'Pause', l.id)}${ib('runnow', I.run, busy ? 'Running' : 'Run', l.id, busy ? ' disabled' : '')}</div>${ask}</div>`;
  return `<div class="rn-row open${pz ? ' paused' : ''}" data-id="${E(l.id)}">${head}${more}</div>`;
};

const groupList = (S: State, loops: Loop[]): string => {
  let h = '';
  let lastP: string | null = null;
  for (const l of loops) {
    if (l.p !== lastP) {
      lastP = l.p;
      const p = proj(S, l.p);
      h += `<div class="rn-ph"><button class="rn-pn" data-a="proj" data-id="${E(p.id)}"><b>${E(p.n)}</b><span>${E(p.num)}</span>${I.chev}</button></div>`;
    }
    h += loopRow(S, l, S.board);
  }
  return h;
};

const mark = (n: string): string => `<b class="rn-an">${E(n)}</b>`;
export const undBlock = (u: Understood | null): string => {
  if (!u) return '';
  if (u.wt) {
    const ev = u.ev ?? '';
    return `<div class="rn-wt">When ${E(ev)} in ${mark(u.app1 ?? '')}, ${face(u.a, 20, 'idle')} ${E(agName(u.a))} ${E(u.what)} in ${mark(u.app2 ?? '')}.</div>
   <div class="rn-und"><div class="rn-fact"><span>When</span><div>${E(ev.charAt(0).toUpperCase() + ev.slice(1))} in ${E(u.app1)}</div></div><div class="rn-fact"><span>Then</span><div class="rn-by">${face(u.a, 20, 'idle')}${E(agName(u.a))} ${E(u.what)} in ${E(u.app2)}</div></div>
   <div class="rn-fact"><span>Needs</span><div>${E(u.app1)} and ${E(u.app2)} are both learned. Nothing to set up.</div></div></div>`;
  }
  return `<div class="rn-und"><div class="rn-fact"><span>Watches</span><div>${E(u.w)}</div></div><div class="rn-fact"><span>When</span><div>${E(u.when)}</div></div>
   <div class="rn-fact"><span>Tells you</span><div>${E(u.tell)}</div></div><div class="rn-fact"><span>Runs it</span><div class="rn-by">${face(u.a, 20, 'idle')}${E(agName(u.a))}</div></div></div>`;
};

const addCard = (S: State): string => {
  const b = S.board;
  const u = parse(b.addText);
  return `<div class="rn-add">${b.addText ? `<p class="rn-q">${E(b.addText)}</p>` : ''}
    <div data-und>${undBlock(u)}</div>
    ${u ? '' : `<div class="rn-tl2">${S.b.templates.map((x, i) => `<button class="rn-ti" data-a="usetpl" data-i="${i}"><span>${E(x)}</span><span class="rn-tu">Use</span></button>`).join('')}</div>`}
    <div class="rn-acts"><button class="rn-btn plain" data-a="addx">Cancel</button>${u ? `<button class="rn-btn pri" data-a="addgo">Start</button>` : ''}</div></div>`;
};

const agentsSec = (S: State): string => {
  const b = S.board;
  return (
    `<div class="rn-sec rn-ag"><div class="rn-ph"><div class="rn-pn static"><b>Agents</b></div></div>` +
    S.b.agents
      .map((a: Agent) => {
        const n = a.subs.length;
        const open = !!b.subs[a.k];
        return `<div class="rn-arow${open ? ' open' : ''}"><div class="rn-am"><button class="rn-who" data-a="agent" data-k="${E(a.k)}" aria-label="${E(agName(a.k))}" title="${E(agName(a.k))}">${face(a.k, 26, 'idle')}</button>
      <span class="rn-t"><b>${E(agName(a.k))}</b><span>Session since ${E(a.since)}, context ${a.ctx}%</span></span>
      ${n ? `<button class="rn-sb" data-a="subs" data-id="${E(a.k)}" aria-expanded="${open}">${n} subagent${n > 1 ? 's' : ''}<span class="rn-chev">${I.chev}</span></button>` : `<span class="rn-sb none">No subagents</span>`}</div>
      ${open ? `<div class="rn-subs">${a.subs.map((s) => `<div class="rn-sub1"><span class="rn-st">${E(s[0])}</span><span class="dim">${E(s[1])}</span><span class="dim">${E(s[2])}</span><span class="dim">${s[3]}% full</span></div>`).join('')}</div>` : ''}</div>`;
      })
      .join('') +
    '</div>'
  );
};

export const viewBoard = (S: State): string => {
  const b = S.board;
  return `<div class="rn-page"><div class="rn-top"><div><p class="rn-lead" data-status>${E(statusLine(S))}</p></div>
    ${ib('addopen', I.plus, 'New ' + nn(1))}</div>
    ${b.note ? `<div class="rn-okl top">${I.check}<span>${E(b.note)}${connectButton(S)}</span></div>` : ''}
    ${pacedLine(S)}
    ${noteBlock(S)}
    ${restingBlock(S)}
    ${b.add ? addCard(S) : ''}
    <div class="rn-sec">${timeline(S, S.b.loops, b.sel)}<div class="rn-read" data-read>${readout(S, b.sel)}</div></div>
    <div class="rn-sec rn-list">${groupList(S, S.b.loops)}</div>
    ${agentsSec(S)}
    <p class="rn-foot">${ib('ledger', I.list, 'Activity')}</p><div class="rn-padb"></div></div>`;
};

/* ---------- a group's column ---------- */

export const viewProject = (S: State, id: string): string => {
  const st = (S.project[id] ??= { open: {} });
  const ls = S.b.loops.filter((l) => l.p === id);
  const rows = ls
    .map((l) => {
      const open = !!st.open[l.id];
      const pz = !!S.paused[l.id];
      return `<div class="rn-prow${open ? ' open' : ''}${pz ? ' paused' : ''}"><button class="rn-pm" data-a="prow" data-id="${E(l.id)}" aria-expanded="${open}"><span class="rn-pt"><b>${E(l.n)}</b><span>${E(l.when)}</span></span>
      <span class="rn-pl${(l.fixed || l.stuck) && !pz ? ' am' : ''}">${E(pz ? 'Paused' : l.last)}</span></button>
      ${open ? `<div class="rn-pmore">${l.hist.slice(0, 3).map(runLine).join('')}
      <div class="rn-uses">${l.a ? `<button class="rn-ln" data-a="agent" data-k="${E(l.a)}">${face(l.a, 18, 'idle')}<span>${E(agName(l.a))} ${l.kept ? 'keeps it working' : 'runs it'}</span></button>` : ''}${l.vault ? `<button class="rn-ln" data-a="vault">${I.key}<span>Login in the Vault</span></button>` : ''}</div></div>` : ''}</div>`;
    })
    .join('');
  return `<div class="rn-ppage"><h2 class="rn-ph2">${Nn(2)}</h2><div class="rn-plist">${rows || '<p class="rn-hint">Nothing runs here yet.</p>'}</div></div>`;
};

