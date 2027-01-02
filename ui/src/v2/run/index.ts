// Automations: the board of what runs, waits and why; a group's column; one automation's own page. Ported from prototypes/next-run (round 7 to 19, 73, 90, 102).
// State lives inside mount(). Every effect goes through ctx.data.act; every value from data is escaped by E() before it enters markup.
import { makeStarts, picksNeeded, readPicks } from './starts.ts';
import type { Trigger } from './starts.ts';
import { makeActions } from './actions.ts';
import { makeClick } from './click.ts';
import { makeDrag } from './drag.ts';
import type { Host } from './host.ts';
import { makeOneRun } from './one-run.ts';
import { makeSay } from './say.ts';
import { makeStepEdit } from './step-edit.ts';
import { makeVersions } from './versions.ts';
import { makeAlerts } from './alerts.ts';
import type { Surface, SurfaceCtx } from '../surface.ts';
import { DATA_TOKENS, applyTokens, emptyState } from './tokens.ts';
import { when } from '../files/view.ts';
import type { PastRun } from './queries.ts';
import type { Board, HistRow, Loop, Step } from './types.ts';
import { fixedOne, loopById, viewLoop } from './views.ts';
import { viewBoard, viewProject } from './board.ts';
import { Nn, agName, nameAgents } from './words.ts';

/** One past run as the line the page draws: when, what came of it, and whether it went wrong. */
const pastLine = (r: PastRun, now: number): HistRow => {
  const said = r.withAgent ? `${agName(r.withAgent)} is working on it` : r.summary ?? (r.status === 'succeeded' ? 'Ran' : r.status === 'failed' ? 'Did not finish' : r.status === 'stopped' ? 'Stopped' : r.status === 'waiting' ? (r.waitReason === 'approval' ? 'Waits for your OK' : 'Waiting') : 'Running now');
  return r.status === 'failed' ? [when(r.at, now), said, 'bad'] : [when(r.at, now), said];
};

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx: SurfaceCtx = { ...ctx0 };
  const S = emptyState({ projects: [], loops: [], agents: [], templates: [], fail: null });
  const applied = new Set<string>();
  const ac = new AbortController();
  let off: () => void = () => undefined;
  let alive = true;
  let loaded = false;

  /* one automation's own page: asked for by name, or an old address that names one and no page */
  const onOne = (): boolean => ctx.view === 'loop' || (!ctx.view && !!ctx.id);

  const render = (): void => {
    if (!loaded) return;
    el.classList.add('v2', 'v2-run');
    el.dataset['theme'] = ctx.theme;
    const top = el.scrollTop;
    /* a live update redraws the page; the box somebody is typing in keeps the cursor */
    const at = el.ownerDocument?.activeElement as HTMLInputElement | null | undefined;
    const typing = at?.dataset && 'se' in at.dataset && el.contains(at) ? { k: at.dataset['k'] ?? '', from: at.selectionStart, to: at.selectionEnd } : null;
    el.innerHTML = ctx.view === 'project' ? viewProject(S, ctx.id ?? 'calls') : onOne() ? viewLoop(S, ctx.id ?? 'fu') : viewBoard(S); // standard-ok: the view functions escape every value from data with E()
    const vf = (globalThis as unknown as { VyFaces?: { scan?: (e: HTMLElement) => void } }).VyFaces;
    if (vf?.scan) vf.scan(el);
    el.scrollTop = top;
    if (!typing) return;
    const box = Array.from(el.querySelectorAll<HTMLInputElement>('[data-se]')).find((x) => x.dataset['k'] === typing.k);
    box?.focus();
    if (typeof typing.from === 'number') box?.setSelectionRange(typing.from, typing.to);
  };
  const R = (): void => {
    if (alive) render();
  };
  /* before a shared one is turned on, the page says what it will be able to read */
  const readsOf = async (): Promise<void> => {
    const l = onOne() ? loopById(S, ctx.id ?? '') : undefined;
    if (!l?.shared || !l.paused || l.reads) return;
    try {
      l.reads = ((await ctx.data.get('run.reads', { id: l.id })) as { reads: string[] }).reads;
      R();
    } catch {
      /* the lists could not be read: the page says nothing about them, and turning it on still asks the product */
      S.board.note = 'What it would read could not be shown. Try again before turning it on.';
      R();
    }
  };
  const h: Host = {
    el,
    ctx: () => ctx,
    tokens: () => (ctx.start ?? []).map(String),
    S,
    emit: (a) => ctx.onAction(a),
    open: (x) => ctx.onOpen(x),
    act: (a, input) => ctx.data.act(a, input),
    R,
    lost: (what) => {
      S.board.note = what;
      R();
    },
  };
  const a = makeActions(h);
  const drag = makeDrag(h, a);

  const takeBoard = (b: Board): void => {
    S.b = b;
    S.board.fail = b.fail;
    S.board.rest = b.rest ? b.rest.map((x) => ({ ...x })) : null;
    S.paced = S.paced || !!b.paced;
    for (const l of b.loops) if (l.paused) S.paused[l.id] = true;
    if (!S.board.sel) S.board.sel = b.sel ?? null;
    if (ctx.view !== 'project' && !S.board.sel && S.board.fail !== 'limit') {
      const f = fixedOne(S);
      if (f) S.board.sel = { l: f.id, i: 0 };
    }
  };

  /* who keeps each one, by name and face; without it the page says only what it knows */
  const agentsOf = async (): Promise<void> => {
    try {
      nameAgents(((await ctx.data.get('run.agents', {})) as { agents: Array<{ id: string; name: string; assistantOf?: string }> }).agents);
    } catch {
      nameAgents([]); // not readable: the rows still draw, with no name claimed
    }
  };

  /* a kept automation's own steps and past runs, read when its page is shown; the board's rows carry neither */
  const details = new Map<string, { steps: Step[]; hist: HistRow[]; runIds: string[] }>();
  const withDetail = (loops: Loop[]): Loop[] =>
    loops.map((l) => {
      const d = details.get(l.id);
      return d && l.steps ? { ...l, steps: { ...l.steps, list: d.steps }, hist: d.hist, runIds: d.runIds } : l;
    });
  /* the open page's runs stay true: one that starts, ends or gets a question shows without a reload */
  let following = '';
  let unfollow: () => void = () => undefined;
  const leave = (): void => {
    unfollow();
    unfollow = () => undefined;
    following = '';
  };
  const follow = (id: string): void => {
    if (following === id) return;
    leave();
    following = id;
    unfollow = ctx.data.watch('run.runs', { id }, (v) => {
      const d = details.get(id);
      const runs = (v as { runs: PastRun[] } | null)?.runs;
      if (!alive || !d || !runs) return;
      const next = { steps: d.steps, hist: runs.map((x) => pastLine(x, ctx.now())), runIds: runs.map((x) => x.id) };
      if (JSON.stringify(next) === JSON.stringify(d)) return;
      details.set(id, next);
      S.b = { ...S.b, loops: withDetail(S.b.loops) };
      R();
    });
  };
  /* the names of what a start points at, and the address a web request goes to */
  const startsNames = async (id: string, triggers: Trigger[]): Promise<void> => {
    const got = async (): Promise<boolean> => {
      let more = false;
      for (const from of picksNeeded(triggers)) {
        const picks = await readPicks(h, from);
        if (picks && S.starts?.id === id) S.starts.picks = { ...S.starts.picks, [from]: picks };
        more ||= !!picks;
      }
      /* the address is not everyone's to see: without it the line is left out */
      const url = triggers.some((t) => t.key === 'webhook') ? await ctx.data.get('run.webhook', { id }).then((r) => (r as { url: string }).url, () => undefined) : undefined;
      if (url && S.starts?.id === id) S.starts.address = url;
      return more || !!url;
    };
    if ((await got()) && alive) R();
  };
  const detailOf = async (): Promise<void> => {
    const l = onOne() ? loopById(S, ctx.id ?? '') : undefined;
    if (!l?.kept) return;
    /* pressing on to another page while this is read must not put this one's rights or waiting change there */
    const asked = ctx.id;
    try {
      const [s, r] = (await Promise.all([ctx.data.get('run.steps', { id: l.id }), ctx.data.get('run.runs', { id: l.id })])) as [{ steps: Step[]; canEdit: boolean; rev?: number; stale?: boolean; triggers?: Trigger[] }, { runs: PastRun[] }];
      if (!alive) return;
      const here = ctx.id === asked;
      if (here) {
        S.canChange = s.canEdit;
        if (s.triggers) S.starts = { id: l.id, triggers: s.triggers, picks: S.starts?.id === l.id ? S.starts.picks : {} };
        else delete S.starts;
        if (s.triggers) void startsNames(l.id, s.triggers);
        if (s.rev === undefined) delete S.draft;
        else S.draft = s.stale ? { rev: s.rev, stale: true } : { ...(S.draft ?? {}), rev: s.rev, stale: false };
      }
      const now = ctx.now();
      details.set(l.id, { steps: s.steps, hist: r.runs.map((x) => pastLine(x, now)), runIds: r.runs.map((x) => x.id) });
      S.b = { ...S.b, loops: withDetail(S.b.loops) };
      R();
      follow(l.id);
    } catch {
      S.board.note = 'Its steps and past runs could not be read.';
      R();
    }
  };

  const one = makeOneRun(h, () => ctx.id ?? '', detailOf);

  const edit = makeStepEdit(h, () => ctx.id ?? '', detailOf);
  const starts = makeStarts(h, () => ctx.id ?? '', detailOf);
  const versions = makeVersions(h, () => ctx.id ?? '', detailOf);

  const load = async (): Promise<void> => {
    try {
      const state = h.tokens().filter((x) => DATA_TOKENS.includes(x));
      const b = (await ctx.data.get('run.board', { state })) as Board;
      if (!alive) return;
      await agentsOf();
      takeBoard(b);
      await applyTokens(h, a, applied);
      loaded = true;
      render();
      void readsOf();
      void detailOf();
      off = ctx.data.watch('run.board', {}, (v) => {
        if (!alive) return;
        const nb = v as Board;
        const next = { projects: nb.projects, loops: withDetail(nb.loops), agents: nb.agents };
        // what the person just did is already on screen: draw again only when the data says something else (a redraw would drop the focus)
        if (JSON.stringify(next) === JSON.stringify({ projects: S.b.projects, loops: S.b.loops, agents: S.b.agents })) return;
        S.b = { ...S.b, ...next };
        R();
        void agentsOf().then(R);
        void readsOf(); // the new rows carry no lists: ask again
        void detailOf(); // it may have run since
      });
    } catch {
      if (!alive) return;
      el.classList.add('v2', 'v2-run');
      el.innerHTML = '<div class="rn-page"><p class="rn-lead">Automations could not be read. Nothing was changed.</p></div>';
    }
  };

  const opts = { signal: ac.signal };
  const alerts = makeAlerts(h, () => ctx.id ?? '');
  el.addEventListener('click', makeClick(h, a, one, edit, starts, versions, alerts), opts);
  const typed = (e: Event): void => {
    const t = e.target as HTMLInputElement | null;
    if (t?.dataset && 'se' in t.dataset) edit.type(t.dataset['k'] ?? '', t.value);
    else if (t?.dataset && 'sf' in t.dataset) starts.type(t.dataset['k'] ?? '', t.value);
  };
  el.addEventListener('input', typed, opts);
  el.addEventListener('change', typed, opts);
  el.addEventListener('input', drag.input, opts);
  el.addEventListener('keydown', drag.keydown, opts);
  el.addEventListener('pointerdown', drag.pointerdown, opts);
  el.addEventListener('mouseover', drag.mouseover, opts);
  el.classList.add('v2', 'v2-run');
  el.setAttribute('aria-busy', 'true');
  void load().then(() => el.removeAttribute('aria-busy'));

  return {
    update(next: Partial<SurfaceCtx>): void {
      const before = `${ctx.view}:${ctx.id ?? ''}`;
      ctx = { ...ctx, ...next };
      if (before !== `${ctx.view}:${ctx.id ?? ''}`) {
        S.board.note = '';
        leave();
        one.stop();
        delete S.one;
        delete S.edit;
        delete S.start;
        delete S.starts;
        delete S.versions;
        alerts.close();
        delete S.alerts;
        delete S.draft;
        S.canChange = false;
      }
      if (!loaded) return;
      void applyTokens(h, a, applied).then(() => {
        if (alive) render();
        void readsOf();
        void detailOf();
      });
      if (before !== `${ctx.view}:${ctx.id ?? ''}`) el.scrollTop = 0;
    },
    say: makeSay(h, a),
    hint(): string {
      const l = onOne() && loaded ? loopById(S, ctx.id ?? 'fu') : undefined;
      return l ? 'Ask or change ' + l.tl : 'Ask or change ' + Nn(2);
    },
    unmount(): void {
      alive = false;
      ac.abort();
      off();
      leave();
      a.stopTests();
      one.stop();
      el.innerHTML = '';
      el.classList.remove('v2', 'v2-run');
      delete el.dataset['theme'];
      el.removeAttribute('aria-busy');
    },
  };
}
