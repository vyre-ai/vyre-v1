// What the person can do to one automation: test it, pause it, run it, retry it, save its steps.
import type { SurfaceCtx } from '../surface.ts';
import type { TestRun } from './queries.ts';
import type { Loop } from './types.ts';
import { loopById, readsLine } from './views.ts';
import { refused } from '../settings/refused.ts';
import { said } from './one-run.ts';
import type { Host } from './host.ts';
import type { Actions } from './host.ts';

export function makeActions(h: Host): Actions {
  const { el, emit, open, act, R, lost } = h;
  const S = h.S;
  const c = (): SurfaceCtx => h.ctx();
  void [el, emit, open, act, R, lost, S, c];
  /* one watch per automation being tested; it ends when the run is over, the result is closed, or the page goes */
  const testing = new Map<string, () => void>();
  const stopTest = (id: string): void => {
    testing.get(id)?.();
    testing.delete(id);
  };
  const followTest = (id: string, runId: string): void => {
    const off = c().data.watch('run.testSteps', { runId }, (v) => {
      const t = v as TestRun | null;
      if (!S || !t || testing.get(id) !== off) return;
      const steps = loopById(S, id)?.steps?.list ?? [];
      S.board.testLines[id] = steps.map((x) => t.lines[x.id ?? ''] ?? (t.state === 'running' ? '' : 'Not reached.'));
      S.board.testState[id] = t.state;
      if (t.state !== 'running') stopTest(id);
      R();
    });
    testing.set(id, off);
  };
  const runTest = async (id: string): Promise<void> => {
    if (!S) return;
    stopTest(id);
    delete S.board.testLines[id];
    delete S.board.testState[id];
    try {
      const r = (await act('run.test', { id })) as { lines?: string[]; runId?: string };
      if (r.lines) S.board.testLines[id] = r.lines;
      else S.board.testState[id] = 'running';
      emit({ type: 'test', id });
      S.board.test[id] = true;
      if (r.runId) followTest(id, r.runId);
    } catch {
      S.board.test[id] = true; // no lines: the view says nothing was run
    }
  };
  const stopTests = (): void => [...testing.keys()].forEach(stopTest);

  const saveSteps = (l: Loop): void => {
    void act('run.save', { id: l.id, patch: { steps: l.steps } }).catch(() => lost('That change was not saved.'));
  };

  /* a shared one is never turned on before the person was told what it will read */
  const tellReads = async (l: Loop): Promise<void> => {
    try {
      l.reads = ((await c().data.get('run.reads', { id: l.id })) as { reads: string[] }).reads;
    } catch {
      lost('What it would read could not be shown, so it was not turned on. Try again.');
      return;
    }
    if (!l.reads.length) return doPause(l.id, false);
    lost(`${readsLine(l.reads)} Press again to turn it on.`);
  };

  /* a refused Turn on says what is missing, in the product's own words; an AI account is one press away */
  const sayWhy = async (id: string, fallback: string): Promise<void> => {
    /* a reason that can not be read leaves the plain line */
    const b = (await c().data.get('run.blocked', { id }).catch(() => null)) as { line: string; ai: boolean } | null;
    if (!b || !S) return lost(fallback);
    const line = `${b.line} Nothing was turned on.`;
    S.board.connect = b.ai ? line : '';
    lost(line);
  };

  const doPause = (id: string, to: boolean): void => {
    if (!S) return;
    const l = loopById(S, id);
    if (!to && l?.shared && !l.reads) {
      void tellReads(l);
      return;
    }
    S.board.note = '';
    S.paused[id] = to;
    emit({ type: to ? 'pause' : 'resume', id });
    R();
    void act('run.pause', { id, paused: to }).catch((e: unknown) => {
      if (S) S.paused[id] = !to;
      const said = refused('Could not change that. Nothing was changed.', e);
      if (to || said.endsWith('Your role does not allow that.')) lost(said);
      else void sayWhy(id, said);
    });
  };

  const doRun = async (id: string): Promise<void> => {
    if (!S) return;
    S.running[id] = true;
    emit({ type: 'run', id });
    R();
    try {
      const r = (await act('run.runNow', { id })) as { hist: [string, string] };
      const l = loopById(S, id);
      /* a kept one's runs are the product's: its own page turns to them and reads the new one */
      if (l?.kept) S.page.tab[id] = 'runs';
      else if (l && r?.hist) l.hist.unshift(r.hist);
      if (l && r?.hist) l.last = r.hist[1];
    } catch (e) {
      lost(said(e, 'It did not start.'));
    }
    if (S) S.running[id] = false;
    R();
  };

  const doRetry = async (id: string): Promise<void> => {
    if (!S) return;
    emit({ type: 'retry', id });
    try {
      const r = (await act('run.retry', { id })) as { tick?: Loop['ticks'][number]; hist?: [string, string]; line: string };
      const l = loopById(S, id);
      if (l && r.tick) {
        l.stuck = false;
        l.ticks.push(r.tick);
        S.board.sel = { l: id, i: l.ticks.length - 1 };
      }
      if (l && r.hist) {
        l.hist.unshift(r.hist);
        l.last = r.hist[1];
      }
      S.board.note = r.line;
    } catch {
      S.board.note = 'It did not run again. Nothing was changed.';
    }
    S.page.failed[id] = false;
    if (S.board.fail === 'broke') S.board.fail = null;
    R();
  };

  return { runTest, stopTest, stopTests, saveSteps, doPause, doRun, doRetry };
}

/** Move step `from` to `to` in an automation, if both places exist. */
export function moveStep(l: Loop, from: number, to: number): void {
  const ls = l.steps?.list;
  if (!ls || to < 0 || to >= ls.length) return;
  const x = ls.splice(from, 1)[0];
  if (x) ls.splice(to, 0, x);
}
