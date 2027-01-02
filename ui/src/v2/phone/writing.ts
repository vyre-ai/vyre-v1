// The reply being written in the open chat of the phone, what the agents are doing, and the Stop button beside the message box. What is heard and what is said of it are the computer chat's own (room/turns.ts,
// room/work.ts). The chat on screen is redrawn by changing only what changed, so a button held while words arrive still does its job.
import { ifShut } from '../provider/shut.ts';
import { esc } from '../esc.ts';
import { morph } from '../morph.ts';
import { atEnd } from '../room/atend.ts';
import { guestMay } from '../room/guest.ts';
import { createLive, rowsOf } from '../room/turns.ts';
import { h, materialize, type VNode } from '../room/vnode.ts';
import { dockView, holdFollow, keepTime, type LeftRun, type WorkRun } from '../room/dock.ts';
import { runOf } from '../room/runs.ts';
import { mdNodes } from '../md.ts';
import { POLL_MS } from '../room/watches.ts';
import { writingDots } from '../room/work.ts';
import { holdFold } from '../room/fold.ts';
import { COLOURS, recipe } from '../faces/shapes.ts';
import { NOTHING_RUNS } from '../room/send-now.ts';
import { isDoing, waiting as waitsFor } from '../room/rows.ts';
import type { WorkTruth } from '../room/work-truth.ts';
import type { LiveNow, Moved, Running } from '../room/queries.ts';
import type { SurfaceCtx } from '../surface.ts';
import { I } from './icons.ts';
import { isAgent, keepNames, named, nameOf, who } from './threads.ts';
import type { People } from './threads.ts';
import type { Thread } from './types.ts';
import { NOT_DONE } from './watched.ts';
import { createWorkSheet, sheetPanel } from './work-sheet.ts';

export interface WritingHost {
  ctx(): SurfaceCtx;
  people(): People;
  /** The chat on screen, and a newer reading of it to show. */
  shown(): Thread | null;
  show(t: Thread): void;
  refused(why: string): void;
  /** the server no longer lets this person read the chat */
  shut(): void;
  /** Which agent is writing in the chat on screen, "" for none: told only when it changes. */
  working(by: string): void;
}

export interface Writing {
  /** Puts the screen's markup on the page. `chat` is the open chat's thread id, "" on every other screen. */
  draw(html: string, chat: string): void;
  /** The chat is no longer on screen and the page is someone else's: nothing is drawn or listened to. */
  leave(): void;
  stop(): void;
}

export function createWriting(el: HTMLElement, host: WritingHost): Writing {
  const doc = el.ownerDocument;
  let at = '';
  let drawn = '';
  let line: LiveNow | null = null;
  /** the commands that go on in the background of the chat */
  let running: Running[] = [];
  /** whose work stands open over the chat */
  let work: string | null = null;
  let leaveFrom = 0;
  const sheet = createWorkSheet(doc, {
    close(fromY) {
      leaveFrom = fromY;
      work = null;
      repaint();
    },
  });
  // the seconds on the lines above the box move without the chat being drawn again
  const offTime = keepTime(el, () => host.ctx().now(), (ms, fn) => host.ctx().later(ms, fn));
  /** Stop is not offered until it is known who asks: a guest may not stop. */
  let may = false;
  let off: (() => void)[] = [];
  const nameIn = (id: string): string => nameOf(id, host.people());
  let told = '';
  const tell = (by: string): void => {
    if (by === told) return;
    told = by;
    host.working(by);
  };

  /** The reply while its words arrive. What the agent is doing is not in the chat: it stands above the box (../room/dock.ts). */
  const rowOf = (l: LiveNow): HTMLElement => {
    const row = doc.createElement('div');
    row.className = 'ms live';
    row.dataset['key'] = 'live:' + l.by;
    row.dataset['by'] = l.by;
    row.setAttribute('role', 'status');
    const head = doc.createElement('div');
    head.className = 'ms-m';
    // the face says who it is only while one agent is in the chat
    const many = new Set([...(host.shown()?.thread.who.filter(isAgent) ?? []), l.by]).size > 1;
    head.innerHTML = who(l.by, 22, 'thinking', host.people()) + (many ? `<b>${esc(nameIn(l.by))}</b>` : ''); // standard-ok: the face is the app's own drawing and the name goes through esc()
    head.append(materialize(doc, writingDots()));
    const body = doc.createElement('div');
    body.className = 'ms-t';
    body.append(materialize(doc, h('div', { cls: 'md livet' }, mdNodes(l.words ?? '', { emoji: true, name: named(host.people()), streaming: true }))));
    row.append(head, body);
    return row;
  };

  /** Each agent at work, as the lines above the box and the view over the chat draw it. */
  const atWork = (): WorkRun[] =>
    rowsOf(line).map((l) => runOf(l, { name: nameIn(l.by), face: h('span', { cls: 'wk-mine', data: { by: l.by } }), colour: COLOURS[recipe(l.by).colour]?.body ?? 'currentColor', mayStop: may }, host.ctx().now())).map((r) => ({ ...r, mayMove: true }));

  const leftRunning = (): LeftRun[] =>
    running.map((r) => ({ id: r.id, name: r.by ? nameIn(r.by) : 'A command', face: r.by ? h('span', { cls: 'wk-mine', data: { by: r.by } }) : null, began: r.began, secs: Math.max(0, Math.round((host.ctx().now() - r.began) / 1000)), mayStop: r.mayStop && may }));

  /** What the work log says of this chat, null until it is read. */
  let truth: WorkTruth | null = null;

  /** "Juno is waiting for your answer", under the last reply, in the computer chat's words. A question card on screen says it itself, and an agent whose reply is arriving is not waiting. */
  const waitingLine = (root: ParentNode, runs: WorkRun[]): VNode | null => {
    const row = truth?.rows.find((r) => r.kind === 'agent' && r.state === 'needs_you');
    const by = row?.agentId;
    if (!row || !by || runs.some((r) => r.by === by)) return null;
    if (row.waitsFor?.kind !== 'signin' && root.querySelector('[data-askcard]')) return null;
    const words = row.waitsFor ? waitsFor(row.waitsFor) : 'Needs you';
    return h('div', { cls: 'ph-waits', data: { key: 'ph-waits' }, attrs: { role: 'status' } }, h('span', { cls: 'wk-mine', data: { by, state: 'needs' } }), h('b', null, isDoing(nameIn(by), words)));
  };

  /** One part of the work, drawn into `home`: changed where it stands, added before `before`, or taken away. */
  const place = (home: Element, cls: string, part: VNode | null, before: Element | null): void => {
    const was = home.querySelector(`:scope > .${cls}:not(.wk-leaving)`); // a sheet on its way out is not the real one
    if (!part) return was?.remove();
    const now = materialize(doc, part) as HTMLElement;
    for (const face of Array.from(now.querySelectorAll('.wk-mine') as ArrayLike<HTMLElement>)) face.innerHTML = who(face.dataset['by'] ?? '', 22, face.dataset['state'] === 'needs' ? 'needs' : 'thinking', host.people()); // standard-ok: the app's own face drawing
    if (was) morph(was, now);
    else home.insertBefore(now, before);
  };

  /** Puts the replies being written and the Stop button into `root`: the page, or markup about to be put on it. */
  const paint = (root: ParentNode): void => {
    const chat = root.querySelector('.thr .chat');
    const old = new Map(Array.from(chat?.querySelectorAll<HTMLElement>(':scope > .ms.live') ?? [], (row) => [row.dataset['by'], row]));
    const all = rowsOf(line);
    for (const l of all.filter((r) => r.words)) {
      const now = rowOf(l);
      const was = old.get(l.by);
      if (was) morph(was, now);
      else chat?.append(now);
      old.delete(l.by);
    }
    for (const row of old.values()) row.remove();
    const box = root.querySelector('.cm');
    const runs = atWork();
    if (chat) place(chat, 'ph-waits', waitingLine(root, runs), null);
    const open = runs.find((r) => r.id === work);
    // the work the sheet was open for has ended: it stays shut until the work line is tapped again
    if (work && !open) {
      work = null;
      sheet.stop();
    }
    /** focus was inside the sheet that is closing now, so it goes back to that agent work line */
    let restore = false;
    let closedId: string | undefined;
    const screen = root.querySelector('.sc');
    if (screen) {
      const was = screen.querySelector(':scope > .wk-panel:not(.wk-leaving)');
      closedId = was?.getAttribute('data-id') ?? undefined;
      restore = !!was && root === el && !!doc.activeElement && was.contains(doc.activeElement);
      place(screen, 'wk-panel', open ? sheetPanel(open) : null, null);
      if (open && !was && root === el) {
        screen.querySelector(':scope > .wk-leaving')?.remove();
        const panel = screen.querySelector(':scope > .wk-panel:not(.wk-leaving)');
        if (panel) {
          sheet.enter(panel);
          panel.querySelector<HTMLElement>('.wk-sheet')?.focus({ preventScroll: true });
        }
      } else if (!open && was && root === el) sheet.leave(was, screen, leaveFrom);
      if (root === el) leaveFrom = 0;
    }
    if (!box) return;
    if (box.parentElement?.classList.contains('cm-dock')) place(box.parentElement, 'wk-dock', dockView(runs, open?.id ?? null, leftRunning()), box);
    if (restore && !open && root === el) {
      const lines = Array.from(screen?.querySelectorAll<HTMLElement>('.wk-open') ?? []);
      (lines.find((b) => b.dataset['id'] === closedId) ?? lines[0])?.focus({ preventScroll: true });
    }
    const on = !!line && may;
    box.classList.toggle('working', on);
    const button = box.querySelector('.stp');
    if (!on) return button?.remove();
    if (button) return;
    const stop = doc.createElement('button');
    stop.type = 'button';
    stop.className = 'stp';
    stop.dataset['a'] = 'stop';
    stop.setAttribute('aria-label', 'Stop');
    stop.title = 'Stop';
    stop.innerHTML = I.stop; // standard-ok: a fixed drawing
    box.querySelector('.snd')?.before(stop);
  };

  // the lines above the box come, go and open a row by themselves: the end of the chat and a question over the box keep clear of them
  const Watch = doc.defaultView?.ResizeObserver;
  const sized = Watch ? new Watch(() => {
    const scroller = el.querySelector('.at.thr');
    const end = !!scroller && atEnd(scroller);
    const dock = el.querySelector<HTMLElement>('.cm-dock');
    if (dock) el.style.setProperty('--dock', dock.offsetHeight + 'px');
    if (scroller && end) scroller.scrollTop = scroller.scrollHeight;
  }) : null;
  const measure = (): void => {
    sized?.disconnect();
    const dock = el.querySelector('.cm-dock');
    if (dock) sized?.observe(dock);
  };

  /** Something about the reply changed: only its own parts are touched, and a reader at the end stays there. */
  const repaint = (): void => {
    if (!at || drawn !== at) return;
    const scroller = el.querySelector('.at.thr');
    const end = !!scroller && atEnd(scroller);
    const stayAtEnd = holdFollow(el);
    paint(el);
    stayAtEnd();
    sheet.reapply();
    if (scroller && end) scroller.scrollTop = scroller.scrollHeight;
  };

  const live = createLive(
    nameIn,
    (l) => {
      line = l;
      repaint();
      tell(l?.by ?? '');
    },
    async (thread) => {
      const was = host.shown();
      if (!was || thread !== at) return;
      const read = (await host.ctx().data.get('phone.thread', { id: `${was.project.id}:${thread}` })) as Thread;
      const shown = host.shown();
      if (thread === at && shown) host.show({ ...keepNames(read, shown), ...(shown.absent ? { absent: shown.absent } : {}) });
    },
    (ms, fn) => host.ctx().later(ms, fn),
  );

  /** What runs in the background now. A guest is refused it, so it is asked only once it is known that this is none. */
  const readRunning = async (thread: string): Promise<void> => {
    if (!may) return;
    const all = (await host.ctx().data.get('room.running', { thread }).catch(() => null)) as Running[] | null;
    if (!all || at !== thread || JSON.stringify(all) === JSON.stringify(running)) return;
    running = all;
    repaint();
  };

  /** Listens to one chat, as the computer chat does: the words as they come, what was already being written when it opened, and a gentle re-read where nothing pushes. */
  const follow = (thread: string): void => {
    if (thread === at) return;
    sheet.stop();
    for (const o of off.splice(0)) o();
    live.reset();
    [at, line, may, running] = [thread, null, false, []];
    work = null;
    truth = null;
    tell('');
    if (!thread) return;
    const ctx = host.ctx();
    const here = (): boolean => at === thread;
    let writing = false;
    let looked = false;
    const read = (v: unknown): void => {
      if (!here()) return;
      const all = Array.isArray(v) ? (v as { by: string; text: string }[]) : [];
      writing = all.length > 0;
      live.read(all.map((t) => ({ by: t.by, text: nameIn(t.by) + ' is writing' + (t.text ? ': ' + t.text : '') })));
    };
    const stream = ctx.data.stream('session.turns', { thread }, { frame: (f) => {
      if (!here()) return;
      live.frame(f, thread);
      // a command an agent left running shows as soon as its answer is there
      if ((f as { type?: string } | null)?.type === 'end') void readRunning(thread);
    }, state: () => undefined });
    let cancel = (): void => undefined;
    // where every change is heard of, one look after opening finds what came while the page was still connecting; after that it asks only while
    // somebody is shown as writing, since a reply can end without this page being told
    const tick = (): void => {
      cancel = ctx.later(POLL_MS, () => {
        if (!here()) return;
        if (line || running.length) void readRunning(thread);
        if (looked && ctx.data.follows && !writing) return tick();
        looked = true;
        void ctx.data.get('room.live', { thread }).then(
          (v) => {
            if (!here()) return;
            if (v) read(v);
            tick();
          },
          (e: unknown) => {
            if (!here()) return;
            const was = host.shown();
            if (was) ifShut(e, () => ctx.data.get('phone.thread', { id: `${was.project.id}:${thread}` }), () => {
              if (here()) host.shut();
            });
            tick();
          },
        );
      });
    };
    tick();
    const readWork = (v: unknown): void => {
      const w = v as WorkTruth | null;
      if (!here() || JSON.stringify(w) === JSON.stringify(truth)) return;
      truth = w;
      repaint();
    };
    // a chat that cannot say what is at work says nothing of it: the chat itself is not held up
    void ctx.data.get('room.work', { thread }).then(readWork, () => undefined);
    off = [() => stream.close(), ctx.data.watch('room.live', { thread }, read), ctx.data.watch('room.work', { thread }, readWork), () => cancel()];
    void ctx.data
      .get('session.me')
      .catch(() => null)
      .then((me) => {
        if (!here()) return;
        may = (me as { guest?: boolean } | null)?.guest !== true || guestMay('stop', 'reply');
        repaint();
        void readRunning(thread);
      });
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (work && at) sheet.down(e);
  };

  const press = (e: Event): void => {
    if (work && at && el.querySelector('.wk-sheet') && (e.target as Element | null)?.closest('[data-a="back"]')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      sheet.stop();
      work = null;
      repaint();
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a="stop"], [data-act^="work-"], [data-act="queued-move"], [data-act="bg-stop"]');
    if (!b || !at) return;
    const act = b.dataset['act'];
    if (act === 'work-open' || act === 'work-close') {
      work = act === 'work-open' && work !== b.dataset['id'] ? (b.dataset['id'] ?? null) : null;
      return repaint();
    }
    const { data } = host.ctx();
    const thread = at;
    const agent = b.dataset['agent'] ? { agent: b.dataset['agent'] } : {};
    const send = async (): Promise<void> => {
      if (act === 'queued-move') {
        const out = (await data.act('room.background', { thread, ...agent })) as Moved;
        // moved: its own line with Stop says so
        if (out.how !== 'moved' && at === thread) host.refused(NOTHING_RUNS);
        return readRunning(thread);
      }
      if (act === 'bg-stop') {
        await data.act('room.running.stop', { run: b.dataset['id'] ?? '' });
        return readRunning(thread);
      }
      await data.act('room.stop', { thread, ...agent });
    };
    // a refusal is said on the screen, as for every other press on the phone
    void send().catch((err: unknown) => host.refused((err as { sentence?: string }).sentence ?? NOT_DONE));
  };
  const onKey = (e: KeyboardEvent): void => {
    if (!work || !at) return;
    const box = el.querySelector<HTMLElement>('.wk-sheet');
    if (!box) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      sheet.stop();
      work = null;
      repaint();
      return;
    }
    if (e.key === 'Tab') sheet.keepTab(box, e);
  };
  el.addEventListener('click', press);
  el.addEventListener('pointerdown', onPointerDown);
  doc.addEventListener('keydown', onKey);

  return {
    draw(html: string, chat: string): void {
      follow(chat);
      // the words of an ended answer give way to the saved message in this same drawing
      if (chat) live.saved((host.shown()?.messages ?? []).flatMap((m) => (m.k === 'm' && m.id ? [{ id: m.id, by: m.by, text: m.t }] : [])));
      if (chat && drawn === chat && el.querySelector('.at.thr')) {
        const next = doc.createElement('template');
        next.innerHTML = html; // standard-ok: every value is escaped with esc() where the markup is built
        const settle = holdFold(el);
        paint(next.content);
        const stayAtEnd = holdFollow(el);
        morph(el, next.content);
        stayAtEnd();
        sheet.reapply();
        settle();
        // a box that was typed in does not follow the words it is drawn with
        const box = el.querySelector<HTMLTextAreaElement>('textarea[data-in="draft"]');
        const words = box?.defaultValue ?? '';
        if (box && box.value !== words) box.value = words;
      } else {
        el.innerHTML = html; // standard-ok: every value is escaped with esc() where the markup is built
        paint(el);
        measure();
      }
      drawn = chat;
    },
    leave(): void {
      sized?.disconnect();
      follow('');
      drawn = '';
    },
    stop(): void {
      follow('');
      sized?.disconnect();
      offTime();
      el.removeEventListener('click', press);
      el.removeEventListener('pointerdown', onPointerDown);
      doc.removeEventListener('keydown', onKey);
    },
  };
}
