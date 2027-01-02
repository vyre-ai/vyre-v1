// The three views of Automations as markup: the board, a group's column, and one automation's own page. Pure functions of the state; every value from data goes through E().
import { startsHtml } from './starts.ts';
import type { Picks, StartEdit, Trigger } from './starts.ts';
import { CastName, castName } from '../cast.ts';
import { faceSvg, normState } from '../faces/draw.ts';
import type { Board, Fail, HistRow, Loop, Project, RestItem, Step } from './types.ts';
import { versionsHtml } from './versions.ts';
import type { Versions } from './versions.ts';
import { alertsHtml } from './alerts.ts';
import type { AlertState } from './alerts.ts';
import { E, I, P, PRESET, wtLine, agName, assistantOf, knownAgent, plainOf, stepsSentence, wordsOf, WORD } from './words.ts';
import { oneRunHtml } from './one-run.ts';
import type { OneRun } from './one-run.ts';
import { stepEditHtml, stepAddHtml, draftLine } from './step-edit.ts';
import type { StepEdit, StepAdd } from './step-edit.ts';
import { homeWords } from "../../../../client/src/computer-words.ts";
const AGENTS = ['mira', 'otto', 'sage', 'rook'];

/** Everything the person has open or typed; the data itself is in `b`. Kept inside one mount. */
export const connectButton = (S: State): string => (S.board.note && S.board.connect === S.board.note ? ' <button class="rn-tb" data-a="connectai">Connect</button>' : '');

export interface State {
  b: Board;
  /** Can this person open the page of the app as it was? Changing steps is done there. */
  add?: StepAdd;
  /** The past run that is open under its row. */
  one?: OneRun;
  /** The step that is open for changing. */
  edit?: StepEdit;
  start?: StartEdit;
  /** What starts the open automation, as saved or as waiting to go live. */
  versions?: Versions;
  alerts?: AlertState;
  starts?: { id: string; triggers: Trigger[]; picks: Picks; address?: string; hook?: string };
  /** May this person change the steps of the automation on this page? */
  canChange?: boolean;
  /** A saved change that is not live yet. */
  draft?: { rev: number; stale?: boolean; busy?: boolean; note?: string };
  paused: Record<string, boolean>;
  running: Record<string, boolean>;
  asked: Record<string, string>;
  askOpen: Record<string, boolean>;
  askText: Record<string, string>;
  board: {
    open: Record<string, boolean>;
    subs: Record<string, boolean>;
    step: Record<string, boolean>;
    test: Record<string, boolean>;
    testLines: Record<string, string[]>;
    testState: Record<string, 'running' | 'passed' | 'stopped'>;
    undo: { l: string; i: number; x: Step } | null;
    out: Record<string, string>;
    fail: Fail;
    add: boolean;
    addText: string;
    sel: { l: string; i: number } | null;
    note: string;
    /** The note that offers Connect (an AI account is what is missing); any other note has no button. */
    connect?: string;
    repair: boolean;
    rest: RestItem[] | null;
  };
  project: Record<string, { open: Record<string, boolean> }>;
  page: {
    runOpen: Record<string, boolean>;
    failed: Record<string, boolean>;
    who: Record<string, string>;
    sleep: Record<string, string>;
    tab: Record<string, string>;
    whoOpen: Record<string, boolean>;
    spendOpen: Record<string, boolean>;
  };
  menu: { k: string; n: number } | null;
  copied: string | null;
  paced: boolean;
}

const who0 = (): string => {
  const two = `${CastName("jordan")} and ${castName("mira")}`;
  return `Shared with {${two}|${two}|Everyone in ${castName("northwind")}|Only ${castName("jordan")}}. Everyone else can read.`;
};
const SLEEP0 = `If ${homeWords().this} was sleeping: {run once on waking|run once on waking|skip it|run each missed time}.`;
export { who0, SLEEP0 };

export const face = (k: string, s = 22, state = 'idle'): string =>
  `<span class="vf v2-faces" data-agent="${E(k)}" data-size="${s}" data-state="${E(state)}" style="--s:${s}px">${AGENTS.includes(k) || knownAgent(k) ? faceSvg(k, s, normState(state)) : ''}</span>`;

const loopById = (S: State, id: string): Loop | undefined => S.b.loops.find((l) => l.id === id);
export const proj = (S: State, id: string): Project =>
  S.b.projects.find((p) => p.id === id) ?? { id, n: id, num: '', lead: '' };
export const nRun = (S: State): number => S.b.loops.filter((l) => !S.paused[l.id]).length;
export const fixedOne = (S: State): Loop | undefined => S.b.loops.find((l) => l.fixed);

export const ib = (a: string, icon: string, tip: string, id?: string, extra = ''): string =>
  `<button class="rn-ib" data-a="${a}"${id ? ` data-id="${E(id)}"` : ''} title="${E(tip)}" aria-label="${E(tip)}"${extra}>${icon}</button>`;

export const numbers = (l: Loop): string => {
  const n = l.nums;
  if (!n) return '';
  const per = l.id === 'ar' ? 'quarter' : 'month';
  const r = n[0] === 1 ? 'once' : n[0] + ' times';
  return `Ran ${r} this ${per}, ${n[1]} needed approval, ${n[2]} failed.`;
};


export const pacedLine = (S: State): string =>
  S.paced
    ? `<p class="rn-ln1">Background work has moved to ${castName("northwind")}’s key: your own plan is at 85% for the week. <button class="rn-tb" data-a="share">Usage</button></p>`
    : '';

export const runLine = (r: HistRow): string =>
  `<div class="rn-run"><span class="rn-rt">${E(r[0])}</span><span class="rn-rr${r[2] === 'bad' || r[2] === 'fix' ? ' am' : ''}">${E(r[1])}</span></div>`;

/* ---------- one automation as its own page ---------- */

export const ensureSteps = (l: Loop): NonNullable<Loop['steps']> => {
  if (l.steps) return l.steps;
  l.steps = { list: [{ t: plainOf(l.n).replace(/\.$/, ''), ex: 1, s: '–', mk: 'Exact' }] };
  return l.steps;
};
export const sumText = (l: Loop): string => {
  let t = l.sum ?? (l.kept || /^(When|Every|Mira|Checks on)/.test(l.n) ? l.n : `${l.when}, ${agName(l.a)} ${l.n.charAt(0).toLowerCase() + l.n.slice(1)}.`);
  if (t.includes('@wait')) {
    const x = l.steps?.list[0];
    t = t.replace('@wait', x ? plainOf(x.t).replace(/^Wait /i, '').toLowerCase() : '2 days');
  }
  return t;
};

/** A sentence whose pressable words open a small menu of the other choices. */
export const sentence = (S: State, t: string, key: string): string => {
  let i = -1;
  return t
    .split(WORD)
    .map((p, k) => {
      if (k % 2 === 0) return E(p);
      i++;
      const parts = p.split('|');
      const cur = parts[0] ?? '';
      const opts = parts.slice(1);
      if (opts.length < 2) return E(cur);
      const open = !!S.menu && S.menu.k === key && S.menu.n === i;
      return `<span class="rn-ww"><button class="rn-w" data-a="word" data-k="${E(key)}" data-n="${i}" aria-expanded="${open}">${E(cur)}</button>${open ? `<span data-closes='.rn-w[aria-expanded="true"]' class="rn-menu" role="menu">${opts.map((o) => `<button class="${o === cur ? 'cur' : ''}" role="menuitemradio" aria-checked="${o === cur}" data-a="pick" data-k="${E(key)}" data-n="${i}" data-v="${E(o)}">${E(o)}</button>`).join('')}</span>` : ''}</span>`;
    })
    .join('');
};

const didDo = (x: Step, n: number): string => {
  const t = plainOf(x.t);
  if (/^Wait/i.test(t)) return t.replace(/^Wait/i, 'Waited') + '.';
  if (/^If/i.test(t)) return `Checked it: ${n} matched. Went on.`;
  if (/^Otherwise/i.test(t)) return 'Not needed.';
  if (/^For each/i.test(t)) return `Went through ${n} leads and added a note to each.`;
  if (/^Ask (Mira|Otto|Sage|Rook)/i.test(t)) {
    const w = t.split(' ')[1];
    return /report/.test(t) ? `${w} wrote the report.` : /note/.test(t) ? `${w} wrote ${n} short notes.` : /changed/.test(t) ? `${w} named the ad that moved most.` : /sort/.test(t) ? `${w} sorted it.` : `${w} decided.`;
  }
  if (/^Sign in/i.test(t)) return 'Signed in with the login from the Vault.';
  if (/^(Read|Compare|Count)/i.test(t)) return 'Read it. Found what it needs.';
  if (/^Send|^Tell/i.test(t)) return 'Sent it.';
  return 'Done.';
};

export const runsOf = (S: State, l: Loop): Array<[string, string, string]> => {
  const f = !!S.page.failed[l.id];
  const r: Array<[string, string, string]> = l.runs
    ? l.runs.map((x) => [x[0], x[1], x[2]])
    : l.hist.slice(0, 5).map((x): [string, string, string] => [
        x[0],
        x[1],
        x[2] === 'bad' ? 'failed' : /held|needs approval|waits for your OK|asked the price/i.test(x[1]) ? 'held' : '',
      ]);
  if (f && r[0]) r[0] = [r[0][0], 'Stopped at step 2. Instantly said too many calls at once.', 'failed'];
  return r;
};

const runDetail = (S: State, l: Loop, r: [string, string, string], ri: number): string => {
  const st = ensureSteps(l);
  const failed = r[2] === 'failed';
  const n = [4, 2, 5, 3, 1][ri] ?? 2;
  const rows = st.list
    .map((x, i) => {
      const stopped = failed && i === 1;
      const after = failed && i > 1;
      const txt =
        l.id === 'fu' && ri === 0 && i === 1 && !failed
          ? 'Woke at 02:00, outside 9:00 to 17:00 clinic time. Nothing sent. Sent 4 at 09:00.'
          : after
            ? 'Not reached.'
            : stopped
              ? 'Instantly said too many calls at once. Tried twice, then stopped. Nothing was sent twice.'
              : didDo(x, n);
      return `<div class="rn-rs"><span class="rn-sn">${i + 1}</span><span class="rn-rst"><span>${E(plainOf(x.t))}</span><span class="${stopped ? 'am' : ''}">${E(txt)}</span></span></div>`;
    })
    .join('');
  const bt = l.batch && ri === 0 ? `<p class="rn-bn" style="margin:8px 0 0 32px">${E(l.batch.head.replace('Last run: ', 'This run made '))}.</p>` : '';
  const fx = failed
    ? `<div class="rn-acts" style="margin-left:32px"><button class="rn-btn pri" data-a="pretry" data-id="${E(l.id)}">Retry</button><button class="rn-btn" data-a="agent" data-k="${E(l.a)}">Ask ${E(agName(l.a))}</button></div>`
    : '';
  return `<div class="rn-rd">${rows}${bt}${fx}</div>`;
};

/** L59: money is shown only when real money was spent, as one total that opens by tool. */
const spendLine = (S: State, l: Loop): string => {
  if (!l.spend) return '';
  const o = !!S.page.spendOpen[l.id];
  return `<div class="rn-sph"><button class="rn-sp" data-a="spend" data-id="${E(l.id)}" aria-expanded="${o}">${E(l.spend.total)} this month<span class="rn-chev">${I.chev}</span></button>${o ? l.spend.by.map((x) => `<div class="rn-spr"><span>${E(x[0])}</span><span>${E(x[1])}</span></div>`).join('') : ''}</div>`;
};

/** What turning a shared one on lets it read. It names the lists and claims nothing about anything else. */
export const readsLine = (reads: string[]): string => {
  const all = reads.length > 1 ? `${reads.slice(0, -1).join(', ')} and ${reads[reads.length - 1]}` : (reads[0] ?? '');
  return `Turning it on lets it read ${all} records with your access. By itself it cannot add or change records, make tasks, call web addresses or open files.`;
};

/** Who keeps it: the agent, or the plain fact that none does and who then hears of a failure. */
const keptBy = (l: Loop): string => {
  if (!l.kept) return '';
  /* the list's rule: the agent it names, else its owner's Assistant */
  const k = l.a || assistantOf(l.owner ?? '');
  if (!k) return '<p class="rn-ln1">No agent keeps it. If it fails, its owner is told.</p>';
  if (!knownAgent(k)) return '<p class="rn-ln1">The agent that kept it is not available. If it fails, its owner is told.</p>';
  return `<div class="rn-uses"><button class="rn-ln" data-a="agent" data-k="${E(k)}">${face(k, 18, 'idle')}<span>${E(agName(k))} keeps it working</span></button></div>`;
};

/* the line above the steps once Test was pressed. A kept automation is tested by the product, on a made-up example */
const testSaid = (S: State, l: Loop): string => {
  const state = S.board.testState[l.id];
  if (state === 'running') return 'Testing. Nothing is sent or changed.';
  if (state) return `${state === 'stopped' ? 'The test stopped.' : 'Tested with a made-up example.'} Nothing was sent or changed.`;
  return S.board.testLines[l.id] ? `Tested on ${castName("record")}. Nothing was sent or changed.` : 'The test did not run. Nothing was changed.';
};

export const viewLoop = (S: State, id: string): string => {
  const l = loopById(S, id);
  /* never another one in its place: a person could pause or change the wrong automation */
  if (!l) return `<div class="rn-lp"><p class="rn-ln1">${S.b.loops.length ? 'This automation is not here.' : 'Nothing runs here yet.'}</p></div>`;
  const st = ensureSteps(l);
  const pz = !!S.paused[l.id];
  const ts = !!S.board.test[l.id];
  const lines = S.board.testLines[l.id] ?? [];
  const failedNow = !!S.page.failed[l.id];
  const stepRows = st.list
    .map((x, i) => {
      const k = l.id + i;
      const open = !!S.board.step[k];
      const who = wordsOf(x.t)[0]?.cur ?? st.who ?? '';
      const mk = x.ex ? (x.made ? 'Exact, made today' : (x.mk ?? 'Exact')) : who;
      const mkEl = x.ex ? `<span>${E(mk)}</span>` : `<button class="ag" data-a="step" data-k="${E(k)}" aria-expanded="${open}">${E(mk)}</button>`;
      const same = x.same ?? 0;
      const offer =
        !x.ex && open
          ? `<div class="rn-lx"><span>${same >= 20 ? `It has run the same way ${same} times: ${E(x.rule)}.` : `It has run the same way ${same} times. At 20 it can be made exact.`}</span>${same >= 20 ? `<button class="rn-btn" data-a="exact" data-id="${E(l.id)}" data-i="${i}">Automate</button>` : ''}</div>`
          : '';
      const wd = ts && lines[i] ? `<div class="rn-wd2">${E(lines[i])}</div>` : '';
      if (l.kept) {
        const inner = `<span class="rn-sn">${i + 1}</span><span class="rn-lt">${E(x.t)}</span><span class="rn-lm"><span class="rn-kind">${E(x.ex ? 'Exact' : 'Uses AI')}</span></span>`;
        const id = x.id ?? '';
        const at = S.edit?.step === id && S.edit.automationId === l.id ? S.edit : null;
        const row = S.canChange && id ? `<button class="rn-lr rn-kept" data-a="editstep" data-k="${E(id)}" aria-expanded="${!!at}">${inner}</button>` : `<div class="rn-lr rn-kept">${inner}</div>`;
        return `<div class="rn-lstep" data-i="${i}">${row}${at ? stepEditHtml(at) : ''}${S.add && id && S.add.after === id && S.add.automationId === l.id ? stepAddHtml(S.add) : ''}${wd}</div>`;
      }
      return `<div class="rn-lstep" data-i="${i}"><div class="rn-lr"><button class="rn-grip" data-a="grip" data-id="${E(l.id)}" data-i="${i}" aria-label="Move step ${i + 1}. Up and down arrows move it." title="Move step ${i + 1}">${I.grip}</button><span class="rn-sn">${i + 1}</span><span class="rn-lt">${sentence(S, x.t, l.id + ':' + i)}</span><span class="rn-lm">${mkEl}<button class="rn-rm" data-a="rm" data-id="${E(l.id)}" data-i="${i}" aria-label="Remove step ${i + 1}" title="Remove step ${i + 1}">${P('<path d="M4 4l8 8M12 4l-8 8"/>')}</button></span></div>${wd}${offer}</div>`;
    })
    .join('');
  const un = S.board.undo && S.board.undo.l === l.id ? `<div class="rn-un" style="padding-left:0"><span>Removed “${E(plainOf(S.board.undo.x.t))}”.</span>${ib('undo', I.undoi, 'Undo', l.id)}</div>` : '';
  const runs = runsOf(S, l);
  const runRows = runs
    .map((r, i) => {
      const k = l.id + 'r' + i;
      const open = !!S.page.runOpen[k];
      const word = r[2] === 'failed' ? '<span class="am">Failed</span>' : r[2] === 'held' ? '<span class="am">Needs approval</span>' : '';
      if (l.kept) {
        const inner = `<span class="rn-rt">${E(r[0])}</span><span class="rn-rtx">${E(r[1])}</span><span class="rn-rw">${word}</span>`;
        const run = l.runIds?.[i];
        const at = run && S.one?.runId === run ? S.one : null;
        return `<div class="rn-lrun${at ? ' open' : ''}">${run ? `<button class="rn-lrb" data-a="onerun" data-k="${E(run)}" aria-expanded="${!!at}">${inner}<span class="rn-chev">${I.chev}</span></button>` : `<div class="rn-lrb">${inner}</div>`}${at ? oneRunHtml(at, st.list) : ''}</div>`;
      }
      return `<div class="rn-lrun${open ? ' open' : ''}"><button class="rn-lrb" data-a="runopen" data-k="${E(k)}" aria-expanded="${open}"><span class="rn-rt">${E(r[0])}</span><span class="rn-rtx">${E(r[1])}</span><span class="rn-rw">${word}</span><span class="rn-chev">${I.chev}</span></button>${open ? runDetail(S, l, r, i) : ''}</div>`;
    })
    .join('') || (l.kept && l.runIds ? '<p class="rn-ln1">Not run yet.</p>' : '');
  const atEnd = S.add && S.add.after === '' && S.add.automationId === l.id ? stepAddHtml(S.add) : '';
  const change = l.kept && S.canChange ? atEnd || '<p class="rn-ln1"><button class="rn-tb" data-a="addstep" data-k="">Add a step</button></p>' : '';
  const who = S.page.who[l.id] ?? who0();
  const tab = S.page.tab[l.id] ?? 'steps';
  /* the line under a first press says the same and more, so it stands alone */
  const will = pz && l.shared && l.reads?.length && !S.board.note.startsWith(readsLine(l.reads)) ? `<p class="rn-ln1">${E(readsLine(l.reads))}</p>` : '';
  const notice = pz && l.next === 'Not on yet'
    ? `<p class="rn-ln1">Not on yet. <button class="rn-tb" data-a="pause" data-id="${E(l.id)}">Turn on</button>.</p>`
    : pz
    ? `<p class="rn-ln1">Paused. <button class="rn-tb" data-a="pause" data-id="${E(l.id)}">Resume</button>.</p>`
    : failedNow
      ? `<div class="rn-fnote"><p class="am">Stopped at step 2 today at 09:00. Instantly said too many calls at once, and ${castName("mira")} tried twice. Nothing was sent twice.</p><div class="rn-acts"><button class="rn-btn pri" data-a="pretry" data-id="${E(l.id)}">Retry</button><button class="rn-btn" data-a="agent" data-k="${E(l.a)}">Ask ${E(agName(l.a))}</button></div></div>`
      : '';
  const now = l.kept && !pz ? `<div class="rn-acts"><button class="rn-btn" data-a="runnow" data-id="${E(l.id)}"${S.running[l.id] ? ' disabled' : ''}>${I.run}${S.running[l.id] ? 'Starting' : 'Run now'}</button></div>` : '';
  const sent = S.board.out[l.id];
  const addrBlock = l.addr
    ? `<div class="rn-fact2"><span>Address</span><span class="rn-addr">${E(l.addr)}</span>${ib('copy', S.copied === l.id ? I.check : I.copyi, S.copied === l.id ? 'Copied' : 'Copy', l.id)}${l.out ? `<button class="rn-btn" data-a="sendtest" data-id="${E(l.id)}">Send test</button>` : ''}</div>${l.out && sent ? `<div class="rn-okl">${I.check}<span>${E(sent)}</span></div>` : ''}`
    : '';
  return `<div class="rn-lp${pz ? ' paused' : ''}">
    <div class="rn-lh">
      ${l.script ? `<p class="rn-script">${E(l.script)}</p>` : ''}
      <p class="rn-ls">${sentence(S, sumText(l), l.id + ':s')}</p>
      ${l.ev ? '' : `<p class="rn-ls2">${sentence(S, S.page.sleep[l.id] ?? SLEEP0, l.id + ':z')}</p>`}
      ${l.failed ? `<p class="rn-ln1"><span class="am">Stopped last time:</span> ${E(l.failed)}.</p>` : ''}
      ${keptBy(l)}${numbers(l) ? `<p class="rn-ln1">${E(numbers(l))}</p>` : ''}${spendLine(S, l)}${pacedLine(S)}${S.board.fail === 'slept' && l.missed ? '<p class="rn-ln1 rn-miss">3 runs missed while this Mac slept; ran once at 08:12.</p>' : ''}${S.board.fail === 'cause' && l.cause ? `<p class="rn-ln1 rn-miss">Stopped at 02:10 because Instantly renamed a field. ${CastName("rook")} fixed it at 02:31 and this ran again.</p>` : ''}${will}${notice}${S.board.note ? `<p class="rn-ln1" role="status">${E(S.board.note)}${connectButton(S)}</p>` : ''}${now}</div>
    <div class="rn-tabs" role="tablist"><button class="rn-tab${tab === 'steps' ? ' on' : ''}" role="tab" aria-selected="${tab === 'steps'}" data-a="ptab" data-id="${E(l.id)}" data-v="steps">Steps</button><button class="rn-tab${tab === 'runs' ? ' on' : ''}" role="tab" aria-selected="${tab === 'runs'}" data-a="ptab" data-id="${E(l.id)}" data-v="runs">Runs</button>${l.kept ? `<button class="rn-tab${tab === 'versions' ? ' on' : ''}" role="tab" aria-selected="${tab === 'versions'}" data-a="ptab" data-id="${E(l.id)}" data-v="versions">Versions</button>` : ''}${l.kept ? `<button class="rn-tab${tab === 'settings' ? ' on' : ''}" role="tab" aria-selected="${tab === 'settings'}" data-a="ptab" data-id="${E(l.id)}" data-v="settings">Settings</button>` : ''}
      <span class="rn-sa">${tab === 'versions' || tab === 'settings' ? '' : tab === 'steps' ? (ts ? ib('testx', I.xi, 'Close', l.id) : ib('test', I.play, 'Test', l.id)) : ib('ledger', I.list, 'Activity')}${l.kept ? '' : ib('who', I.people, 'Shared with', l.id)}${ib('pause', pz ? I.run : I.pause, pz ? 'Resume' : 'Pause', l.id)}</span></div>
    ${S.page.whoOpen[l.id] ? `<p class="rn-who2">${sentence(S, who, l.id + ':w')}</p>` : ''}
    ${
      tab === 'settings'
        ? `<div class="rn-lsec">${alertsHtml(S.alerts?.id === l.id ? S.alerts : undefined, !!S.canChange)}</div>`
        : tab === 'versions'
        ? `<div class="rn-lsec">${versionsHtml(S.versions?.id === l.id ? S.versions : undefined, !!S.canChange)}</div>`
        : tab === 'steps'
        ? `<div class="rn-lsec"><p class="rn-ss1">${E(stepsSentence(st))}</p>
      ${ts ? `<div class="rn-tn"><span>${testSaid(S, l)}</span>${ib('test', I.run, 'Test again', l.id)}</div>` : ''}
      ${l.kept && S.draft ? draftLine(!!S.draft.busy, S.draft.note ?? '', S.draft.stale) : ''}${l.kept && S.starts?.id === l.id ? startsHtml({ triggers: S.starts.triggers, picks: S.starts.picks, canChange: !!S.canChange, ...(S.start?.automationId === l.id ? { edit: S.start } : {}), ...(S.starts.address ? { address: S.starts.address } : {}), ...(S.starts.hook ? { hook: S.starts.hook } : {}) }) : ''}<div class="rn-lsteps" data-steps>${stepRows}</div>${un}${change}</div>`
        : `<div class="rn-lsec"><div class="rn-lruns">${runRows}</div>${addrBlock}</div>`
    }
    <div class="rn-padb"></div></div>`;
};

export { loopById, PRESET, wtLine };