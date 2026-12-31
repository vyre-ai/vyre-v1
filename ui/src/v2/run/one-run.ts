// One past run of a kept automation, opened under its row: each step, what became of it, what it was given and what it answered, and running it again or stopping it.
import { E, I, P, agName, fieldWords } from './words.ts';
import { isRawId, rawIdsIn, withoutRawIds } from '../../../../lib/id-shapes.ts';
import { refused } from '../settings/refused.ts';
import type { Host } from './host.ts';
import type { RunDetail, RunStep, StepIo } from './queries.ts';
import type { Step } from './types.ts';

export interface OneRun {
  automationId: string;
  runId: string;
  detail: RunDetail | null;
  failed?: boolean;
  /** The step whose values are open. */
  open?: string;
  io: Record<string, StepIo | 'reading' | 'unread'>;
  /** Run again was pressed once: the page has said what it will do and waits for the second press. */
  sure?: boolean;
  busy?: boolean;
  note?: string;
}

const LIVE = new Set(['queued', 'running', 'waiting']);

/** What one step came to, in a person's words; `bad` marks the one that stopped the run. */
export function stepSaid(s: RunStep | undefined, running: boolean): { text: string; bad: boolean } {
  if (!s) return { text: running ? 'Not reached yet.' : 'Not reached.', bad: false };
  if (s.state === 'failed') return { text: s.why ?? 'Stopped here.', bad: true };
  const said: Record<RunStep['state'], string> = { succeeded: 'Done.', skipped: 'Not needed.', waiting: 'Waiting.', running: 'Running now.', pending: 'Not reached yet.', stopped: 'Stopped here.', failed: '' };
  return { text: said[s.state], bad: false };
}

const CUT = 400;
const empty = (v: unknown): boolean => v === '' || v === null || v === undefined || (typeof v === 'object' && Object.keys(v as object).length === 0);
const shown = (v: unknown): string => {
  const s = typeof v === 'string' ? v : v === null || v === undefined ? 'nothing' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : typeof v === 'number' ? String(v) : JSON.stringify(v);
  const plain = rawIdsIn(s).length ? withoutRawIds(s) : s; // a person is told who or what, never the code
  return plain.length > CUT ? plain.slice(0, CUT) + '…' : plain;
};

/** A step's input or answer as label and value lines. The labels are the field names said as words. */
export function valueLines(v: unknown): Array<[string, string]> {
  if (empty(v)) return [];
  if (typeof v !== 'object' || Array.isArray(v)) return [['', shown(v)]];
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]): Array<[string, string]> => {
    // how an AI step is run (one answer, or a task): the engine's word, of no use to a person
    if (empty(x) || (k === 'mode' && (x === 'task' || x === 'answer'))) return [];
    if (typeof x !== 'string' || !isRawId(x)) return [[fieldWords(k), shown(x)]];
    return x.startsWith('agt_') ? [['agent', agName(x)]] : [];
  });
}

const lines = (label: string, v: unknown): string => {
  const rows = valueLines(v);
  if (!rows.length) return '';
  return `<span class="rn-iok">${label}</span>${rows.map(([k, x]) => `<span class="rn-iol">${k ? `<b>${E(k)}</b> ` : ''}${E(x)}</span>`).join('')}`;
};

const ioHtml = (io: StepIo | 'reading' | 'unread' | undefined): string => {
  if (io === undefined) return '';
  if (io === 'reading') return '<div class="rn-io"><span>Reading.</span></div>';
  if (io === 'unread') return '<div class="rn-io"><span>What it was given could not be read.</span></div>';
  const body = lines('Given', io.input) + lines('Answered', io.output);
  const notes = `${io.hidden ? '<span class="rn-iok">Anything that looks like a key is hidden.</span>' : ''}${io.truncated ? '<span class="rn-iok">Only the start is shown.</span>' : ''}`;
  return `<div class="rn-io">${body || '<span>Nothing was kept for this step.</span>'}${notes}</div>`;
};

/** The steps in the order the automation lists them; one that is gone from it since the run is still shown, after them. */
const inOrder = (steps: readonly Step[], rows: readonly RunStep[]): Array<{ id: string; title: string; row: RunStep | undefined }> => {
  const by = new Map(rows.map((r) => [r.step, r]));
  const out = steps.map((s) => ({ id: s.id ?? '', title: s.t, row: by.get(s.id ?? '') }));
  const known = new Set(out.map((x) => x.id));
  for (const r of rows) if (!known.has(r.step) && !known.has(r.step.split('#')[0] ?? '')) out.push({ id: r.step, title: 'A step that was changed since', row: by.get(r.step) });
  return out;
};

export function oneRunHtml(o: OneRun, steps: readonly Step[]): string {
  if (o.failed) return '<div class="rn-rd"><p class="rn-ln1">This run could not be read.</p></div>';
  const d = o.detail;
  if (!d) return '<div class="rn-rd"><p class="rn-ln1">Reading this run.</p></div>';
  const running = LIVE.has(d.status);
  const rows = inOrder(steps, d.steps)
    .map((x, i) => {
      const said = d.withAgent && x.row?.state === 'waiting' ? { text: `${agName(d.withAgent)} is working on it.`, bad: false } : stepSaid(x.row, running);
      const open = o.open === x.id;
      const inner = `<span class="rn-sn">${i + 1}</span><span class="rn-rst"><span>${E(x.title)}</span><span class="${said.bad ? 'am' : ''}">${E(said.text)}</span></span>`;
      return x.row
        ? `<button class="rn-rs" data-a="onestep" data-k="${E(x.id)}" aria-expanded="${open}">${inner}<span class="rn-chev">${I.chev}</span></button>${open ? ioHtml(o.io[x.id]) : ''}`
        : `<div class="rn-rs">${inner}</div>`;
    })
    .join('');
  const test = d.test ? '<p class="rn-ln1">This was a test. Nothing was sent or changed.</p>' : '';
  const why = d.status !== 'succeeded' && !d.steps.some((s) => s.state === 'failed') && d.summary ? `<p class="rn-ln1">${E(d.summary)}</p>` : '';
  const closed = d.closed ? '<p class="rn-ln1">This run read something you may not see, so its reasons are not shown.</p>' : '';
  const approval = d.status === 'waiting' && d.waitReason === 'approval' && !d.withAgent ? '<p class="rn-ln1">It waits for an OK. Answer it in Needs you.</p>' : '';
  const acts = d.test
    ? ''
    : running
      ? `<button class="rn-btn" data-a="stoprun"${o.busy ? ' disabled' : ''}>Stop this run</button>`
      : o.sure
        ? `<span class="rn-ln1">It runs again from the start, with the steps as they are now. Anything it sends is sent again.</span><button class="rn-btn pri" data-a="again"${o.busy ? ' disabled' : ''}>Run it again</button><button class="rn-btn plain" data-a="notagain">Cancel</button>`
        : `<button class="rn-btn" data-a="again">${P('<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3"/>')}${d.status === 'succeeded' ? 'Run again' : 'Start over'}</button>`;
  const resume = !o.sure && (d.status === 'failed' || d.status === 'stopped') ? `<button class="rn-btn pri" data-a="resume"${o.busy ? ' disabled' : ''}>Carry on from where it stopped</button>` : '';
  return `<div class="rn-rd">${test}${why}${closed}${rows}${approval}${acts || resume ? `<div class="rn-acts">${resume}${acts}</div>` : ''}${o.note ? `<p class="rn-ln1" role="status">${E(o.note)}</p>` : ''}</div>`;
}

/** Opening, reading and acting on one run. `after` reads the automation's runs again once one was started or stopped. */
export function makeOneRun(h: Host, automationId: () => string, after: () => Promise<void>): { press(what: string, key: string): void; stop(): void } {
  let off: (() => void) | null = null;
  const stop = (): void => {
    off?.();
    off = null;
  };
  const openRun = (id: string, runId: string): void => {
    stop();
    const o: OneRun = { automationId: id, runId, detail: null, io: {} };
    h.S.one = o;
    h.R();
    off = h.ctx().data.watch('run.one', { runId }, (v) => {
      if (h.S.one !== o) return;
      const d = v as RunDetail | null;
      if (!d && !o.detail) o.failed = true;
      else if (d) {
        const moved = o.detail && o.detail.status !== d.status;
        o.detail = d;
        o.failed = false;
        if (moved) void after();
      }
      h.R();
    });
  };
  const openStep = async (o: OneRun, step: string): Promise<void> => {
    if (o.open === step) {
      delete o.open;
      return h.R();
    }
    o.open = step;
    o.io[step] = 'reading';
    h.R();
    try {
      o.io[step] = (await h.ctx().data.get('run.io', { runId: o.runId, step })) as StepIo;
    } catch {
      o.io[step] = 'unread';
    }
    h.R();
  };
  const again = async (o: OneRun): Promise<void> => {
    if (!o.sure) {
      o.sure = true;
      return h.R();
    }
    o.busy = true;
    h.R();
    try {
      const r = (await h.act('run.again', { id: o.automationId, runId: o.runId })) as { runId: string };
      await after();
      if (h.S.one === o) openRun(o.automationId, r.runId);
    } catch (e) {
      o.busy = false;
      o.sure = false;
      o.note = said(e, 'It did not run again.');
      h.R();
    }
  };
  const resume = async (o: OneRun): Promise<void> => {
    if (o.busy) return;
    o.busy = true;
    h.R();
    try {
      const r = (await h.act('run.resume', { runId: o.runId })) as { runId: string };
      await after();
      if (h.S.one === o) openRun(o.automationId, r.runId);
    } catch (e) {
      o.busy = false;
      o.note = said(e, 'It did not carry on.');
      h.R();
    }
  };
  const stopRun = async (o: OneRun): Promise<void> => {
    o.busy = true;
    h.R();
    try {
      await h.act('run.stopRun', { runId: o.runId });
      await after();
    } catch (e) {
      o.note = said(e, 'It was not stopped.');
    }
    o.busy = false;
    h.R();
  };
  return {
    stop,
    press(what, key) {
      const o = h.S.one;
      if (what === 'onerun') {
        if (o?.runId === key) {
          stop();
          delete h.S.one;
          return h.R();
        }
        return openRun(automationId(), key);
      }
      if (!o) return;
      if (what === 'onestep') void openStep(o, key);
      else if (what === 'again') void again(o);
      else if (what === 'notagain') {
        o.sure = false;
        h.R();
      } else if (what === 'stoprun') void stopRun(o);
      else if (what === 'resume') void resume(o);
      else if (what === 'needsyou') h.open({ kind: 'needs' });
    },
  };
}

/** The product's own sentence when it has one that a person can read, else what did not happen. */
export const said = (e: unknown, what: string): string => {
  const sentence = (e as { sentence?: unknown } | null)?.sentence;
  return typeof sentence === 'string' && sentence ? `${what} ${sentence}` : refused(`${what} Nothing was changed.`, e);
};
