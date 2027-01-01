// The phone: the whole app in one column. This slice draws Home (the top line, one card per project with the question that waits, the composer). Further screens arrive as views of this same surface.


import { mountAdd } from '../learn/add-only.ts';
import { createMoves } from '../room/emoji-move.ts';
import { olderTalk } from "../fresh.ts";
import { pressIn } from '../../../../lib/words/next-step.ts';
import { readShorter } from '../shorter.ts';
import { phoneFollows } from './follows.ts';
import { growField } from '../grow-field.ts';
import { findPage } from './chat-find.ts';
import { fileLines } from '../shell/file-line.ts';
import { ideas } from '../shell/ideas.ts';
import { homeAsked, homeQuestionHtml } from '../home-question.ts';
import { atList, atNames } from '../at-list.ts';
import { keptWords } from '../kept-words.ts';
import type { Surface, SurfaceCtx } from '../surface.ts';
import { esc } from '../esc.ts';
import { picksAWord } from '../keys.ts';
import { askRename, namesNow } from './chatmenu.ts';
import { listenForSlides } from './archive.ts';
import { phoneChrome } from './chrome.ts';
import type { ShellCtx } from '../shell/types.ts';
import { makeClick } from './click.ts';
import { createPhoneFiles } from './chat-files.ts';
import { CANNOT_KEEP, backWhy, letGo, onArrived, waitingAny } from '../outbox.ts';
import { createAgain, troubleOf } from '../room/again.ts';
import { createCards } from '../room/card.ts';
import { startNew, typedNew } from './new-mail.ts';
import { watched } from './watched.ts';
import { phoneWindow, putMore } from './more.ts';
import { boxOf, catchUp, NO_AI, openHit, openNewChat, retry, sayHello, sendWords } from './send.ts';
import type { RetryResult } from './send.ts';
import { notSentReason, WAITING_LINE } from '../send-why.ts';
import { openTalk } from './talk.ts';
import { VIEWS, bodyOf, emptyData, loadScreen } from './screens.ts';
import type { Ui } from './screens.ts';
import { goneLine, viewLost, whatOf } from './lost.ts';
import { listenForJoins, withJoins } from './joins.ts';
import { phoneReminders } from './remind.ts';
import type { Asks, FindResult } from './types.ts';
import { caretAfter, greets, redrawGate, writeInBox } from './typing.ts';
import { startInBox } from '../begin.ts';
import { atEnd } from '../room/atend.ts';
import { createWriting } from './writing.ts';
import { createPhoneSpot } from './spot.ts';
import { SHUT } from '../provider/shut.ts';
import { skillList } from '../skill-list.ts';
import { boxFor, cardsOf } from './threads.ts';
import { boxFace } from './threads.ts';

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  /** How many times something was opened from here: a page that opens over this screen leaves its address as it was. */
  let opens = 0;
  /** Any press that opens something makes a screen still loading let go of it, even before the new screen is drawn. */
  let epoch = 0;
  let ctx: SurfaceCtx = { ...ctx0, onOpen: (t) => (epoch++, opens++, spot.from(t), ctx0.onOpen(t)) };
  const ac = new AbortController();
  const older = olderTalk(el, '.scr, .at, .ak-body', ac.signal);
  let alive = true;
  let off: () => void = () => undefined;
  const D = emptyData();
  const u: Ui = { ask: { id: '', pick: {}, ev: false, more: false, how: false, say: false, notes: {}, done: '' }, mail: { channel: 'mail', open: '', aopen: '', more: false, live: {}, out: {}, filter: '' }, settings: { part: '', sub: '', choice: '' }, swiped: '', marks: {}, doneOpen: false, lockOpen: false, meOpen: false, navOpen: false, menu: null, draft: ctx0.draft ?? '', note: '', oops: '', open: {}, straightDone: false, q: '', skills: { tab: 'all', item: '' }, huddle: { agenda: false }, door: { id: '', note: '' }, project: { tab: 'overview', piece: '', kind: 'decision', text: '' } };
  const undoCancel: Record<string, () => void> = {};
  const view = (): string => (VIEWS.includes(ctx.view) ? ctx.view : 'home');
  const tokens = (): string[] => (ctx.start ?? []).map(String);

  /** The project's browser and terminals are the work surface's own view: one implementation, mounted in the phone's page. */
  let child: Surface | null = null;
  const mountWork = (): void => {
    el.classList.add('v2', 'v2-phone', 'v2-faces');
    el.dataset['theme'] = ctx.theme;
    if (child) return;
    el.innerHTML = '<div class="sc"><div class="wkmount"></div></div>';
    const into = el.querySelector<HTMLElement>('.wkmount')!;
    child = (ctx as ShellCtx).mountSurface?.('work', into, { ...ctx, view: 'work' }) ?? null;
    if (!child) into.innerHTML = `<p class="wempty">${esc('Browser')}</p>`;
  };

  /** Adding a skill or connector is the panel the computer uses, in the phone's page. */
  const mountAdding = (): void => {
    if (child) return;
    el.innerHTML = '<div class="sc"><div class="kadd-in"></div></div>';
    child = mountAdd(el.querySelector<HTMLElement>('.kadd-in')!, ctx, () => (stopAdding(), render()));
  };
  const stopAdding = (): void => {
    if (!u.skills.adding) return;
    child?.unmount();
    child = null;
    u.skills.adding = false;
  };

  const homeQ = homeAsked();
  const spot = createPhoneSpot({ el, ctx: () => ctx, render: () => render() });
  const cards = createCards(el, () => ctx, () => alive && ((u.away = cards.away()), render()));
  const gate = redrawGate(() => render());
  const chrome = phoneChrome(() => ctx, () => render());
  const greet = greets();
  const joins = listenForJoins(() => ctx, () => render());
  const reminders = phoneReminders(el, () => ctx);
  /** True while the screen is redrawn: a field taken out by a redraw has not been left. */
  let painting = false;
  const moves = createMoves(el, '.thr .chat', () => ctx.now());
  const writing = createWriting(el, { ctx: () => ctx, people: () => D.people, shown: () => D.thread, show: (t) => { D.thread = t; render(); }, refused: (why) => { u.oops = why; render(); }, shut: () => shut(), working: (by) => {
    for (const k of Object.keys(u.open)) if (k.startsWith('atwork:')) delete u.open[k];
    if (by) u.open['atwork:' + by] = true;
    // heard while the screen is being drawn: draw it again once that drawing is done
    if (painting) queueMicrotask(render);
    else render();
  } });
  const files = fileLines({ get ctx() { return ctx; }, renderWall: () => render() });
  const idea = ideas({ get ctx() { return ctx; }, renderWall: () => render(),
    start: (words) => { u.draft = [u.draft, words].filter((x) => x.trim()).join(' '); keep(); render(); el.querySelector<HTMLElement>('[data-in="draft"]')?.focus(); } }, el);
  const askShown = (e: Element | null): string => e?.closest('.ak')?.querySelector('.ak-bar [data-id]')?.getAttribute('data-id') ?? '';
  const follows = phoneFollows(() => ctx.data, () => alive && render());
  /** the chat already looked at for an agent to be offered a shorter name */
  let shortFor = '';
  const offerShorter = (v: string): void => {
    const t = v === 'thread' ? D.thread : null;
    if (!t || t.thread.id === shortFor || !Object.keys(D.people.names).length) return;
    const at = (shortFor = t.thread.id);
    const known = Object.entries(D.people.names).map(([id, name]) => ({ id, name, agent: id.startsWith('agt_'), closed: !!D.people.closed?.includes(id) }));
    void readShorter({ agent: (id) => ctx.data.get('phone.agentRow', { id }), role: () => ctx.data.get('phone.role', {}) }, known, t.thread.who, D.people.me).then((found) => {
      if (!alive || shortFor !== at) return;
      u.shorter = found ? { ...found, thread: at } : null;
      if (found) render();
    });
  };
  /** the screen last drawn */
  let drawnAt = '';
  /** where each list was left, and the place still to be put back while its rows are coming */
  const leftAt = new Map<string, number>();
  let putBack = 0;
  const LISTS = ['home', 'threads', 'find', 'mail'];
  const render = (): void => {
    if (!alive || gate.wait()) return;
    const v = view();
    if (v === 'work') return writing.leave(), mountWork();
    if (v === 'skills' && u.skills.adding) return writing.leave(), mountAdding();
    D.asks = withJoins(D.asks, joins.asks());
    if (v === 'home') (D.fileLine = files.read()), (D.ideas = idea.html()), (D.asked = homeQuestionHtml(homeQ.shown(), 'data-a'));
    const chat = v === 'thread' && D.thread && !lost ? spot.whole(D.thread) : null;
    if (chat && spot.oldOpen()) for (const m of chat.messages) if (m.k === 'old' && m.id) u.open[m.id] = true;
    u.chrome = chat ? chrome.inUse(chat, D.people.me) : '';
    u.follows = follows.line(chat);
    const body = lost ? viewLost(v, lost) : bodyOf(v, chat ? { ...D, thread: chat } : D, u, () => ctx.now());
    if (!body) return;
    el.classList.add('v2', 'v2-phone', 'v2-faces');
    el.dataset['theme'] = ctx.theme;
    // the same sentence is not read out again on the same page; another page may have a Back, or none
    const said = lost && `${place()} ${lost}`;
    if (said && said === lostSaid) return;
    lostSaid = said;
    const before = el.querySelector('.scr, .at, .ak-body');
    // a redraw of the same screen stays where the person scrolled; another screen opens at its top
    if (drawnAt !== place()) putBack = leftAt.get(place()) ?? 0;
    const keep = putBack || (drawnAt === place() ? (before?.scrollTop ?? 0) : 0);
    drawnAt = place();
    // which question the ask showed, so the next one starts at its top
    const asked = askShown(before);
    // a chat stays at its end when a message arrives; one that was not on the screen opens there; a spot still placing its message holds it
    const end = !spot.holding(chat?.thread.id ?? '') && (!before?.classList.contains('thr') || atEnd(before));
    // a redraw while the person types (a message arriving) must not take the cursor away
    const typing = el.ownerDocument.activeElement as HTMLInputElement | null;
    const field = typing && el.contains(typing) ? typing.dataset['in'] : undefined;
    // a fold that was opened with the keyboard keeps the keyboard
    const fold = typing && el.contains(typing) ? typing.dataset['key'] : undefined;
    const caret = field ? [typing!.selectionStart, typing!.selectionEnd] : null;
    const was = field ? typing!.value : '';
    painting = true;
    writing.draw(body, v === 'thread' && !lost ? (D.thread?.thread.id ?? '') : '');
    painting = false;
    moves(v === 'thread' && !lost ? (D.thread?.thread.id ?? '') : '');
    const words = el.querySelector<HTMLTextAreaElement>('textarea[data-in=draft]');
    if (words) growField(words);
    if (field) {
      const again = el.querySelector<HTMLInputElement>(`[data-in="${field}"]`);
      again?.focus();
      const moved = (n: number | null): number | null => (n === null ? null : caretAfter(was, again!.value, n));
      if (again && again.type !== 'date') again.setSelectionRange(moved(caret![0] ?? null), moved(caret![1] ?? null));
    }
    if (fold) el.querySelector<HTMLElement>(`[data-key="${CSS.escape(fold)}"]`)?.focus({ preventScroll: true });
    if (v === 'thread' && !lost && greet(D.thread) && !field) el.querySelector<HTMLTextAreaElement>('[data-in=draft]')?.focus();
    if (u.oops) {
      const line = el.ownerDocument.createElement('p');
      line.className = 'cm-note oops';
      line.setAttribute('role', 'alert');
      line.textContent = u.oops;
      (el.querySelector('.sc') ?? el).append(line);
    }
    const cm = el.querySelector('.cm');
    if (cm) attached.draw(cm);
    // above the message box; a list has none, so there the line stands at its top
    const box = u.note ? el.querySelector('.cm') : null;
    const list = u.note && !box ? el.querySelector('.tl3, .at') : null;
    if (box || list) {
      const line = el.ownerDocument.createElement('p');
      line.className = box ? 'cm-note' : 'wempty';
      line.setAttribute('role', 'status');
      // a next step a press can do is a button here too (lib/words/next-step.ts)
      const press = pressIn(u.note);
      line.textContent = press?.text ?? u.note;
      if (press) {
        const way = el.ownerDocument.createElement('button');
        way.className = 'set-ai';
        way.dataset['a'] = 'next-press';
        way.dataset['to'] = press.kind;
        way.textContent = press.label;
        line.classList.add('no-ai');
        line.append(' ', way);
      }
      if (u.note === NO_AI) {
        const set = el.ownerDocument.createElement('button');
        set.className = 'set-ai';
        set.dataset['a'] = 'me-go';
        set.dataset['to'] = 'ai';
        set.textContent = 'Set up an AI account';
        line.classList.add('no-ai');
        line.append(' ', set);
      }
      // inside the box (or what holds it and the draft line), so it stays above the words and files however tall they are
      if (box) (box.closest('.cm-dock') ?? box).append(line);
      else list!.prepend(line);
    }
    // before the scroll is set: a card adds height at the end of the chat
    if (chat) cards.draw((ctx.id ?? '').split(':')[1] ?? '', cardsOf(chat.messages), D.people?.me ?? '', D.people?.names ?? {}, v === 'thread' && D.thread ? boxFor(D.thread, D.people?.me ?? '', cards.away())?.ask.id : undefined);
    if (v === 'thread' && D.thread && !lost) askRename({ u, D, ctx: () => ctx, render }, ctx.id ?? '');
    const head = el.querySelector<HTMLElement>('.at-top, .rm-top');
    const win = phoneWindow(v);
    if (head && win) putMore(head, win, ctx.older, (kind) => ctx.onOpen({ kind }), (line) => {
      if (line !== 'mail-new') return;
      startNew(u.mail);
      render();
      el.querySelector<HTMLElement>('[data-in=nm-to]')?.focus();
    });
    const s = el.querySelector('.scr, .at, .ak-body');
    if (s) s.scrollTop = v === 'thread' && end ? s.scrollHeight : askShown(s) === asked ? keep : 0;
    older.apply();
    if (s && s.scrollTop >= putBack - 1) putBack = 0;
    spot.drawn(chat?.thread.id ?? '');
    offerShorter(v);
    const vf = (globalThis as unknown as { VyFaces?: { scan?: (e: HTMLElement) => void } }).VyFaces;
    vf?.scan?.(el);
    reminders.draw();
  };

  /** Why the screen in view could not be read; "" while it can. It stands until a read comes through. */
  let lost = '';
  /** The page and sentence last drawn for it; "" when the screen shows something else. */
  let lostSaid = '';
  const showLost = (why: string): void => {
    lost = why;
    render();
  };
  /** The open chat is not this person's to read any more: its words leave the screen, and nothing more is asked about it. */
  const shut = (why = SHUT): void => {
    off();
    off = () => {};
    showLost(why);
  };
  const again = createAgain((ms, fn) => ctx.later(ms, fn), (why) => alive && showLost(why), () => whatOf(view()));
  /** The chat a goal is to be begun in, from the press until its box is there. */
  let goalIn = '';
  /** When this page was asked for. A new try after a lost answer keeps it, so it stays the same request. */
  let askedAt = 0;
  /** While the index is behind, ask again on the surface clock so the warning goes away by itself when reading catches up. */
  let findTick: () => void = () => undefined;
  const armFind = (only: boolean, q: string, at: () => boolean): void => {
    findTick();
    findTick = () => undefined;
    if (!alive || !D.find?.reading) return;
    findTick = ctx.later(1000, () => {
      if (!alive || !at() || view() !== 'find' || u.q !== q) return;
      void findPage(ctx.data, D.chats, q, only, ctx.now()).then((r) => {
        if (!alive || !at() || view() !== 'find' || u.q !== q) return;
        D.find = r;
        render();
        armFind(only, q, at);
      });
    });
  };
  let reads = 0;
  const read = async (): Promise<void> => {
    const my = ++reads;
    if (view() === 'work') return render();
    const at = place();
    const epochAt = epoch;
    /** still on this screen, whether or not something was opened over it since: its live watches keep it true */
    const here = (): boolean => alive && place() === at;
    /** still loading this screen, and nothing was opened over it since */
    const still = (): boolean => here() && epoch === epochAt;
    /** Let go because something was opened, but this is still the page (a chat pressed twice): it is read once more, or it would load for ever. */
    const letGo = (): void => void ctx.later(0, () => { if (here() && my === reads) void load(); });
    if (view() === 'talk') {
      render();
      const goal = ctx.id?.startsWith('project:');
      const to: SurfaceCtx = { ...ctx, now: () => askedAt, onOpen: (t) => ((goalIn = goal ? `thread:${t.id}` : ''), ctx.onOpen(t)) };
      return openTalk({ ctx: () => to, still, failed: (why) => { lost = ''; u.note = why; render(); } });
    }
    // an answer that comes after the person went on belongs to the screen they left: it is dropped, and moves them nowhere
    const mineOnly = new Proxy(D, { set: (d, k, x) => !here() || Reflect.set(d, k, x) });
    const from: SurfaceCtx = { ...ctx, onOpen: (t) => void (here() && ctx.onOpen(t)) };
    const setOff = (fn: () => void): void => {
      if (!still()) return fn();
      const prev = off;
      off = () => { prev(); fn(); };
    };
    try {
      await loadScreen(view(), { ctx: () => from, tokens, D: mineOnly, u, render, setOff, back: wake, shut: (why) => void (still() && shut(why)) });
    } catch (e) {
      if (!still()) return letGo();
      if (troubleOf(e) !== null) throw e;
      return showLost(goneLine(view()));
    }
    if (!still()) return letGo();
    lost = '';
    const box = boxOf(view(), ctx.id ?? '');
    const old = catchUp({ ctx: () => ctx, view, failed: () => undefined, ...mine }, (r) => applyRetry(r));
    if (old) {
      if (!u.draft) u.draft = old;
      const why = box === null ? '' : backWhy(box, D.people.me);
      if (why && u.draft.trim() === old.trim()) u.note = why;
    }
    if (view() === 'find') armFind(D.find?.chats === true, u.q, still);
    render();
    // a chat this person may only read has no box to begin in
    if (goalIn === at && el.querySelector('textarea[data-in=draft]')) writeInBox(el, u, startInBox('goal', u.draft), render);
    goalIn = '';
    pumpHuddle();
    if (!el.firstElementChild) {
      el.classList.add('v2', 'v2-phone', 'v2-faces');
      el.innerHTML = `<div class="sc"><p class="wempty">${esc('Nothing here yet.')}</p></div>`;
    }
  };
  const load = (): Promise<void> => {
    lost = '';
    if (view() === 'talk') askedAt = ctx.now();
    return again.run(read);
  };

  const reloadAsks = async (): Promise<void> => {
    D.asks = (await ctx.data.get('phone.asks', {})) as Asks;
    render();
  };

  /** Who is writing, and what of theirs the chat on screen already shows: for the words that are on their way. */
  const mine = {
    me: (): string => D.people.me,
    had: (text: string): number => (view() === 'thread' ? (D.thread?.messages ?? []).filter((m) => m.k === 'm' && m.by === D.people.me && m.t === text).length : 0),
  };

  /** Unsent words stay with the screen they were typed on. */
  const drafts = keptWords('phone');
  /** The words the host last put in the box, so they are put there once. */
  let handed = ctx0.draft ?? '';
  /** Why words kept for another screen came back, until the person returns to that box. */
  const cameBack = new Map<string, string>();
  const place = (): string => `${ctx.view}:${ctx.id ?? ''}`;
  /** Says, later, whether the person is still where they are now. */
  const staying = (): (() => boolean) => {
    const at = place();
    const n = opens;
    return () => alive && place() === at && opens === n;
  };
  const keep = (): void => void drafts.set(place(), u.draft);
  if (!u.draft) u.draft = drafts.get(place()) ?? '';
  // words that arrived from another screen leave every box that still shows them
  const unhear = onArrived((e) => {
    const here = (v: string, id: string): boolean => [e.thread, e.from].includes(boxOf(v, id) ?? undefined);
    for (const [at, words] of drafts) {
      const [v = '', ...id] = at.split(':');
      if (words.trim() === e.text && here(v, id.join(':'))) drafts.delete(at);
    }
    if (u.draft.trim() === e.text && here(view(), ctx.id ?? '')) (u.draft = ''), render();
    else if (alive) render();
  });
  /** `picked`: an option the agent offered. What is half-written stays in the box. */
  const attached = createPhoneFiles({ ctx: () => ctx, view, place, words: () => u.draft, say: (why) => { u.note = why; }, render: () => alive && render(), failed: () => undefined, me: () => D.people.me, answering: () => homeQ.shown()?.messageId,
    sent: (words) => { if (u.draft.trim() === words) (u.draft = ''), keep(); } });
  const send = (picked?: string): void => {
    if (picked === undefined && attached.send()) return;
    const text = picked ?? u.draft.trim();
    if (!text) return;
    const at = place();
    const still = staying();
    if (picked === undefined) u.draft = '';
    u.note = '';
    keep();
    const boxed = picked === undefined && view() === 'thread' && D.thread && !text.startsWith('/') ? boxFor(D.thread, D.people?.me ?? '', cards.away()) : null;
    if (boxed) {
      // words that did not go out go back into the box, with the line that says why
      const back = (why: string): void => {
        if (place() !== at) (drafts.set(at, text), cameBack.set(at, why));
        else (u.draft = [text, u.draft].filter((x) => x.trim()).join(' '), u.note = why, keep(), render());
      };
      void cards.say(boxed.ask, text).then((held) => (held ? back(held) : alive && render()), (e: unknown) => back(notSentReason(e)));
      return render();
    }
    ctx.onAction({ type: 'say', text });
    const failed = (words: string, why: string): void => {
      if (gate.picking()) return gate.after(() => failed(words, why));
      // what was typed since is kept after the words that did not go
      const both = (typed: string): string => (typed.trim() && typed.trim() !== words ? `${words} ${typed}` : words);
      if (place() !== at) {
        drafts.set(at, both(drafts.get(at) ?? ''));
        cameBack.set(at, why);
        return;
      }
      u.draft = both(u.draft);
      keep();
      u.note = why;
      render();
    };
    // words this browser cannot keep go back into the box until they have arrived
    const unkept = (words: string): void => {
      if (picked !== undefined) return void (u.note = CANNOT_KEEP);
      if (place() !== at) {
        drafts.set(at, words);
        cameBack.set(at, CANNOT_KEEP);
        return;
      }
      u.draft = words;
      u.note = CANNOT_KEEP;
      render();
    };
    const arrived = (words: string): void => {
      if (place() !== at) {
        if (drafts.get(at) === words) (drafts.delete(at), cameBack.delete(at));
        return;
      }
      if (u.draft.trim() === words) u.draft = '';
      keep();
      if (u.note === CANNOT_KEEP) u.note = '';
      render();
    };
    const waiting = (): void => {
      if (view() !== 'home' || place() !== at) return;
      u.note = WAITING_LINE;
      render();
    };
    void sendWords({ ctx: () => ctx, view, failed, unkept, arrived, waiting, still, answering: () => homeQ.shown()?.messageId, ...mine }, text, picked !== undefined).then(() => alive && render());
    render();
  };

  /** Words that came back to the box go in front of what was typed since, with the line that says why. A Home message that arrived opens its chat. */
  const applyRetry = (r: RetryResult): void => {
    if (!alive) return;
    const box = boxOf(view(), ctx.id ?? '');
    const back = box === null ? [] : r.back.filter((b) => b.box === box);
    if (back.length) {
      const words = back.map((b) => b.text).join(' ');
      const typed = u.draft.trim();
      u.draft = typed && typed !== words ? `${words} ${typed}` : words;
      keep();
      u.note = back.at(-1)?.why ?? '';
    }
    if (box !== null && r.waiting.includes(box) && !back.length && view() === 'home') u.note = WAITING_LINE;
    if (r.home.length && view() === 'home') {
      if (u.note === WAITING_LINE) u.note = '';
      render();
      ctx.onOpen({ kind: 'thread', id: `c:${r.home[0] ?? ''}` });
      return;
    }
    render();
  };

  /** The server answered something again, or the page came back to the screen: send what still waits for the line. */
  const wake = (): void => {
    if (!alive || !waitingAny(mine.me())) return;
    void retry({ ctx: () => ctx, view, failed: () => undefined, ...mine }).then((r) => applyRetry(r));
  };

  el.classList.add('v2', 'v2-phone', 'v2-faces');
  // in a chat, the skills of who answers there; everywhere else, of your own Assistant, who gets what you type on Home
  const skills = skillList({
    key: () => `${view()}:${ctx.id ?? ''}`,
    agent: async () => {
      if (view() === 'thread') return String((await ctx.data.get('phone.answering', { thread: D.thread?.thread.id ?? '', agent: '' })) ?? '');
      return ((await ctx.data.get('phone.assistant', {})) as { agentId: string } | null)?.agentId ?? '';
    },
    read: (agentId) => ctx.data.get('phone.skills', { agentId }),
  });
  const offAt = atList(el, (t) => (t as HTMLElement).dataset['in'] === 'draft', atNames(ctx.data), skills);
  const said = () => ({ ctx: () => ctx, view, still: staying(), failed: (_words: string, why: string): void => { u.note = why; render(); } });
  // before the presses are heard: a slide across a row is not a press on it
  listenForSlides(el, () => u.swiped, (id) => { u.swiped = id; }, ac.signal);
  el.addEventListener('click', () => { u.oops = ''; el.querySelector('.oops')?.remove(); }, { signal: ac.signal, capture: true });
  el.addEventListener('click', makeClick({ el, ctx: () => watched(ctx, (why) => { u.oops = why; render(); }), D, u, undoCancel, render, view, reloadAsks, send, files: attached, hit: (to) => void openHit(said(), to), newChat: (project) => void openNewChat(said(), project), hello: () => void sayHello(said()), newTalk: () => (homeQ.away(), render()), earlier: () => void (D.thread && spot.earlier(D.thread)), staying, off: () => off(), setOff: (fn) => (off = fn) }), { signal: ac.signal });
  // the question Home holds above its box, kept true while the app is open
  const unask = ctx.data.watch('phone.homeQuestion', {}, (v) => { homeQ.set(v); if (alive && view() === 'home') render(); });
  ac.signal.addEventListener('abort', unask);
  const win = el.ownerDocument.defaultView;
  win?.addEventListener('online', wake, { signal: ac.signal });
  win?.addEventListener('focus', wake, { signal: ac.signal });
  win?.addEventListener('pageshow', wake, { signal: ac.signal });
  el.ownerDocument.addEventListener('visibilitychange', () => { if (!el.ownerDocument.hidden) wake(); }, { signal: ac.signal });
  // back from Files the chat was never taken down, and a note may be gone
  win?.addEventListener('popstate', () => { follows.again(); render(); }, { signal: ac.signal });
  el.addEventListener(
    'input',
    (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset['in'] === 'find') {
        u.q = t.value;
        void findPage(ctx.data, D.chats, u.q, D.find?.chats === true, ctx.now()).then((r) => {
          if (r.q !== u.q) return; // an answer to words that were typed over since
          D.find = r;
          render();
          armFind(r.chats === true, u.q, () => alive && view() === 'find');
          if (gate.picking()) return;
          const f = el.querySelector<HTMLInputElement>('input[data-in=find]');
          f?.focus();
          f?.setSelectionRange(f.value.length, f.value.length);
        });
        return;
      }
      if (typedNew(u.mail, t.dataset['in'], t.value)) return;
      if (t.dataset['in'] === 'cmname') {
        if (u.menu) u.menu.text = t.value;
        return;
      }
      if (t.dataset['in'] === 'bdin') {
        u.project.text = t.value;
        return;
      }
      if (t.dataset['in'] === 'mday') {
        if (u.ask.missed) u.ask.missed.day = t.value;
        return;
      }
      if (t.dataset['in'] === 'note') {
        u.ask.notes[t.dataset['id'] ?? u.ask.id] = t.value;
        const q = D.asks?.asks.find((x) => x.id === t.dataset['id']);
        if (q?.words) {
          // one choice or one's own words, not both; the button follows what is written
          if (!q.multi && t.value.trim()) delete u.ask.pick[q.id];
          render();
        }
        return;
      }
      if (t.dataset['in'] !== 'draft') return;
      const box = boxOf(view(), ctx.id ?? '');
      if (u.draft.trim() && !t.value.trim() && box !== null) letGo(box, mine.me());
      u.draft = t.value;
      keep();
      growField(t as unknown as HTMLTextAreaElement);
      el.querySelector('.cm')?.classList.toggle('has', !!u.draft.trim() || attached.any());
      // the face follows a name as it is typed; the box itself is not redrawn under the cursor
      if (view() === 'thread' && D.thread) {
        const was = el.querySelector<HTMLElement>('.cm .cm-f[data-a=tag]');
        const next = boxFace(D.thread, u.draft, D.people);
        if ((/data-k="([^"]*)"/.exec(next)?.[1] ?? '') !== (was?.dataset['k'] ?? '')) {
          was?.remove();
          el.querySelector('.cm .cx-tools')?.insertAdjacentHTML('afterbegin', next); // standard-ok: the app's own face drawing, names go through esc()
        }
      }
    },
    { signal: ac.signal },
  );
  // once the person moves the list themselves, the old place is no longer wanted
  for (const t of ['wheel', 'touchstart', 'pointerdown']) el.addEventListener(t, () => { putBack = 0; }, { signal: ac.signal, passive: true });
  el.addEventListener('compositionstart', () => gate.start(), { signal: ac.signal });
  el.addEventListener('compositionend', () => gate.end(), { signal: ac.signal });
  // a word you can press is a span with role=button: Enter and Space press it, as on a button
  el.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if ((e.key === 'Enter' || e.key === ' ') && t.getAttribute?.('role') === 'button' && t.dataset['a']) (e.preventDefault(), t.click());
  }, { signal: ac.signal });
  // under the title, Enter and leaving the name both save it and put the sheet away
  const leftName = (t: EventTarget | null): void => {
    if (painting || !u.menu?.title || (t as HTMLElement | null)?.dataset?.['in'] !== 'cmname') return;
    el.querySelector<HTMLElement>('[data-a="cmx"]')?.click();
  };
  el.addEventListener('focusout', (e) => {
    if (!(e.relatedTarget instanceof Element && e.relatedTarget.closest('.bs'))) leftName(e.target);
  }, { signal: ac.signal });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || picksAWord(e)) return;
    if (u.menu?.step === 'rename' && (e.target as HTMLElement).dataset['in'] === 'cmname') el.querySelector<HTMLElement>('[data-a="cmsave"]')?.click();
    else leftName(e.target);
  }, { signal: ac.signal });
  el.addEventListener('mousedown', (e) => {
    if (u.menu?.title && (e.target as Element).closest('.bs') && !(e.target as Element).closest('input')) e.preventDefault();
  }, { signal: ac.signal });
  // a keyboard on the glass has no Shift+Enter within reach: there Enter is a new line and the button sends
  const onGlass = (): boolean => !!win?.matchMedia('(pointer: coarse)').matches && !win.matchMedia('(any-pointer: fine)').matches;
  el.addEventListener(
    'keydown',
    (e) => {
      // an Enter that only picks a word, as in Japanese or Chinese, sends nothing
      if (e.key === 'Enter' && !e.shiftKey && !picksAWord(e) && !onGlass() && (e.target as HTMLElement).dataset['in'] === 'draft') (e.preventDefault(), send());
    },
    { signal: ac.signal },
  );
  /** While a huddle runs, the next spoken line arrives every 2.5 s on the shared clock (live, speech arrives as it is said). */
  let cancelHud: () => void = () => undefined;
  const pumpHuddle = (): void => {
    cancelHud();
    const hd = D.huddle;
    if (!alive || view() !== 'huddle' || !hd || hd.ended || hd.said >= hd.lines.length || ctx.start?.includes('done')) return;
    cancelHud = ctx.later(2500, () => {
      void ctx.data.act('phone.huddleStep', { id: ctx.id ?? 'calls' }).then(pumpHuddle);
    });
  };
  void load();
  joins.start();
  reminders.start();

  return {
    update(next: Partial<SurfaceCtx>): void {
      const before = place();
      const rows = el.querySelector('.scr, .at, .ak-body');
      if (rows && drawnAt === before && LISTS.includes(view())) leftAt.set(before, rows.scrollTop);
      // leaving a chat closes its menu as a press outside it does: a name half typed is saved, and nothing comes back on return
      if (u.menu && `${next.view ?? ctx.view}:${('id' in next ? next.id : ctx.id) ?? ''}` !== before) {
        if (namesNow(u.menu)) el.querySelector<HTMLElement>('[data-a="cmx"]')?.click();
        u.menu = null;
      }
      ctx = { ...ctx, ...next };
      if (view() === 'work' && child) {
        child.update({ ...next, view: 'work' });
        return;
      }
      const handing = next.draft && next.draft !== handed ? next.draft : '';
      if (next.draft !== undefined) handed = next.draft;
      if (handing && view() === 'home') before === place() ? (u.draft = handing) : drafts.set(place(), handing);
      if (before !== place()) {
        stopAdding();
        findTick();
        findTick = () => undefined;
        gate.drop();
        if (goalIn !== place()) goalIn = '';
        drafts.set(before, u.draft);
        cameBack.delete(before);
        u.draft = drafts.get(place()) ?? '';
        u.swiped = '';
        u.marks = {};
        u.note = cameBack.get(place()) ?? '';
        cameBack.delete(place());
        off();
        off = () => undefined;
        void load();
        joins.start();
      } else render();
    },
    say(text: string): boolean {
      const t = String(text || '').trim();
      if (!t || !(D.home || D.thread)) return false;
      u.draft = t;
      send();
      return true;
    },
    hint: () => 'Ask or start anything',
    unmount(): void {
      alive = false;
      again.stop();
      child?.unmount();
      cards.stop();
      files.stop();
      idea.stop();
      writing.stop();
      child = null;
      cancelHud();
      findTick();
      findTick = () => undefined;
      joins.stop();
      chrome.stop();
      reminders.stop();
      ac.abort();
      offAt();
      unhear();
      off();
      for (const c of Object.values(undoCancel)) c();
      el.innerHTML = '';
      el.classList.remove('v2', 'v2-phone', 'v2-faces');
      delete el.dataset['theme'];
    },
  };
}
