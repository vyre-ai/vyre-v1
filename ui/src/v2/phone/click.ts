// Every press on the phone, by its data-a name. The surface hands over what the handlers may touch.
import { moveAgain } from '../room/emoji-move.ts';
import { markChosen } from '../room/cos-note.ts';
import { opensAs } from '../md.ts';
import { addAbsent } from '../room/absent.ts';
import { takeBack } from '../room/kept-read.ts';
import { startInBox } from '../begin.ts';
import { writeInBox } from './typing.ts';
import { mailLeave, mailSend, mailUnsend } from './mail-send.ts';
import { dropNew, sendNew } from './new-mail.ts';
import { copyContext } from '../copy-context.ts';
import type { SurfaceCtx } from '../surface.ts';
import type { Data, Ui } from './screens.ts';
import type { AskUi } from './ask.ts';
import type { FindResult, Mail, ProjectState, Thread } from './types.ts';
import type { PauseState } from '../pause.ts';
import { dayOf, endOf, weekOn } from '../missed.ts';
import { noteDraft } from '../start.ts';
import type { MailUi } from './mail.ts';
import type { SkillsUi } from './skills.ts';
import { makeClickMore } from './click2.ts';
import { makeChatMenuClick } from './chatmenu.ts';
import { askBack, archiveProject, archiveRow, listKeys } from './archive.ts';
import { keepNames, nameOf } from './threads.ts';
import { pressWay } from './ways.ts';
import { openReportProblem } from "../../States/report-event.ts";

export interface Host {
  el: HTMLElement;
  ctx(): SurfaceCtx;
  D: Data;
  u: Ui;
  undoCancel: Record<string, () => void>;
  render(): void;
  view(): string;
  reloadAsks(): Promise<void>;
  /** Sends the box, or the option of a reply that was pressed. */
  send(picked?: string): void;
  /** The files waiting on the message box: chosen with the plus, taken off one at a time. */
  files: { pick(camera?: boolean): Promise<void>; drop(i: number): void };
  /** A search result that has to be looked up before it opens. */
  hit(to: { kind?: unknown; id?: unknown }): void;
  /** Under Home's greeting: their own words go to their Assistant. */
  hello(): void;
  /** "Start something new": the question above Home's box is put away */
  newTalk(): void;
  /** One page of older messages in the open chat. */
  earlier(): void;
  /** A new chat in a project: it opens, or the screen says why not. */
  newChat(project: string): void;
  /** Says, later, whether the person is still where they are now. */
  staying(): () => boolean;
  off(): void;
  setOff(fn: () => void): void;
}
void (null as unknown as [AskUi, MailUi, SkillsUi, FindResult, Mail]);

export function makeClick(h: Host): (e: MouseEvent) => void {
  const more = makeClickMore(h);
  const menu = makeChatMenuClick(h);
  const first = makeClickFirst(h);
  return (e) => {
    first(e);
    menu(e);
    more(e);
  };
}

function makeClickFirst(h: Host): (e: MouseEvent) => void {
  const { el, D, u, undoCancel, render, view, reloadAsks, send } = h;
  void [view, reloadAsks, send];
  const kindOf = (id: string): string | undefined => D.asks?.asks.find((x) => x.id === id)?.kind;
  /** One answer at a time. The next question comes up under the same finger, so its buttons rest a moment first. */
  const answer = (sent: Promise<unknown>, landed: (r: unknown) => void): void => {
    const rest = (): void => void h.ctx().later(600, () => {
      u.ask.hold = false;
      render();
    });
    const asked = u.ask.id;
    u.ask.hold = true;
    u.ask.err = '';
    render();
    void sent.then((r) => {
      landed(r);
      // another question opened meanwhile stays on screen
      if (u.ask.id === asked) u.ask.id = '';
      return reloadAsks();
    }).then(rest, (e: unknown) => {
      u.ask.err = e instanceof Error ? e.message : String(e);
      u.ask.sent = '';
      render();
      rest();
    });
  };
  return (e: MouseEvent): void => {
      // a thing named in a reply is drawn by the shared markdown, which marks it data-act
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-act="emoji"],[data-act="open-ref"],[data-act="pick-option"]');
      if (b?.dataset['act'] === 'emoji') return moveAgain(b);
      if (b?.dataset['act'] === 'pick-option') return send(b.dataset['text'] ?? '');
      if (b?.dataset['act'] === 'open-ref') {
        const to = b.dataset['id'] ?? '';
        const kind = opensAs(to);
        if (kind) h.ctx().onOpen({ kind, id: to, ...(b.dataset['title'] ? { title: b.dataset['title'] } : {}) });
        return;
      }
      if (!b || !el.contains(b)) return;
      const id = b.dataset['id'] ?? '';
      switch (b.dataset['a']) {
        case 'tag': {
          // the list of who can be called is the box's own @ list
          const box = el.querySelector<HTMLTextAreaElement>('textarea[data-in=draft]');
          if (!box) break;
          box.value = box.value && !/\s$/.test(box.value) ? `${box.value} @` : `${box.value}@`;
          box.focus();
          box.setSelectionRange(box.value.length, box.value.length);
          box.dispatchEvent(new Event('input', { bubbles: true }));
          break;
        }
        case 'earlier':
          h.earlier();
          break;
        case 'chromeopen':
          h.ctx().onOpen({ kind: 'work', id });
          break;
        case 'goal':
        case 'room':
          h.ctx().onOpen({ kind: b.dataset['a'] === 'goal' ? 'goal' : 'project', id });
          break;
        case 'ask':
          h.ctx().onOpen({ kind: 'ask', id, view: b.dataset['job'] ?? '' });
          break;
        case 'asks':
          h.ctx().onOpen({ kind: 'asks' });
          break;
        case 'chats':
          h.ctx().onOpen({ kind: 'chats' });
          break;
        case 'mail':
          h.ctx().onOpen({ kind: 'mail' });
          break;
        case 'search':
          h.ctx().onOpen({ kind: 'find' });
          break;
        case 'me':
          u.meOpen = !u.meOpen;
          render();
          break;
        case 'next-press': {
          u.note = '';
          render();
          if (b.dataset['to'] === 'report') return openReportProblem();
          return void h.ctx().onOpen({ kind: 'settings' });
        }
        case 'me-go': {
          const to = b.dataset['to'] ?? '';
          u.meOpen = false;
          if (to === 'report') {
            render();
            openReportProblem();
            break;
          }
          // a project by its name: the sentence is started in the box, and the Assistant makes it
          if (to === 'newproject') {
            writeInBox(el, u, 'Start a project called ', render);
            break;
          }
          render();
          h.ctx().onOpen(to === 'members' ? { kind: 'settings', view: 'members' } : to === 'ai' ? { kind: 'settings', id: 'ai' } : { kind: to });
          break;
        }
        // the face or name on a message: who they are, what they do and who sees them
        case 'whois':
          h.ctx().onOpen({ kind: 'team', id: b.dataset['id'] ?? '' });
          break;
        case 'begin': {
          const way = b.dataset['b'] ?? '';
          if (way === 'team') {
            h.ctx().onOpen({ kind: 'team' });
            break;
          }
          // an agent named on Home opens your chat with them, the way every door does
          if (way === 'meet') {
            h.ctx().onOpen({ kind: 'agent', id: b.dataset['id'] ?? '' });
            break;
          }
          if (way === 'start') {
            h.hello();
            break;
          }
          if (way === 'files') {
            h.ctx().onOpen({ kind: 'files' });
            break;
          }
          writeInBox(el, u, startInBox(way, u.draft), render);
          break;
        }
        case 'hq-new':
          h.newTalk();
          break;
        case 'folder-line':
          h.ctx().onOpen({ kind: 'files', id: b.dataset['id'] ?? '' });
          break;
        case 'msgfile':
        case 'file-line':
          h.ctx().onOpen({ kind: 'file', id: b.dataset['id'] ?? '' });
          break;
        case 'space':
          u.navOpen = !u.navOpen;
          if (u.navOpen) u.meOpen = false;
          render();
          break;
        case 'nav-go': {
          const to = b.dataset['to'] ?? '';
          u.navOpen = false;
          render();
          h.ctx().onOpen({ kind: to });
          break;
        }
        case 'send':
          send();
          break;
        case 'plus':
          void h.files.pick();
          break;
        case 'photo':
          void h.files.pick(true);
          break;
        case 'dropfile':
          h.files.drop(Number(b.dataset['k']));
          break;
        case 'thread':
        case 'thread-note':
          h.ctx().onOpen({ kind: 'thread', id: b.dataset['a'] === 'thread-note' ? `${(h.ctx().id ?? '').split(':')[0]}:${id}` : id });
          break;
        case 'note-open': {
          const line = D.thread?.messages.find((m) => m.k === 'note' && m.id === id);
          if (line?.k === 'note' && line.open) h.ctx().onOpen({ ...line.open });
          break;
        }
        case 'unkeep': {
          const undone = takeBack(h.ctx().data, D.thread?.kept ?? {}, id);
          render();
          void undone.then((wrong) => {
            u.note = wrong;
            render();
          });
          break;
        }
        case 'addabsent': {
          const a = D.thread?.absent;
          if (!a?.mayAdd) break;
          b.setAttribute('disabled', '');
          void addAbsent(h.ctx().data, a, D.people.me ?? '', (k) => nameOf(k, D.people)).then(() => {
            u.note = '';
            if (D.thread?.thread.id === a.thread) D.thread = { ...D.thread, absent: null };
            render();
          }, (e: unknown) => {
            b.removeAttribute('disabled');
            u.note = (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));
            render();
          });
          break;
        }
        case 'ask-again': {
          const thread = h.ctx().id ?? '';
          b.setAttribute('disabled', '');
          void h.ctx().data.act('room.ask-again', { rule: b.dataset['id'] ?? '' })
            .then(() => h.ctx().data.get('phone.thread', { id: thread }))
            .then((t) => {
              u.note = '';
              if (h.ctx().id === thread) D.thread = keepNames(t as Thread, D.thread);
              render();
            }, (e: unknown) => {
              b.removeAttribute('disabled');
              u.note = (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));
              render();
            });
          break;
        }
        case 'wait':
        case 'way':
        case 'retry': {
          // Continue and Install run the turn again; the other buttons are done once pressed.
          if (b.dataset['a'] !== 'retry' && !pressWay(h, b)) break;
          const thread = h.ctx().id ?? '';
          // read before the screen is drawn again: that puts the button back as written, without the turn a wait line added
          const turn = b.dataset['turn'] ?? '';
          const key = 'r' + turn;
          if (u.open[key]) break;
          u.open[key] = true;
          const back = (): void => { u.open[key] = false; render(); };
          render();
          // the failure goes when it is tried again: read the chat at once rather than at the next change
          void h.ctx().data.act('phone.retry', { turn })
            // a press the server dropped starts nothing and says nothing: the button comes back
            .then(() => void h.ctx().later(20_000, back))
            .then(() => h.ctx().data.get('phone.thread', { id: thread }))
            .then((t) => {
              u.note = '';
              if (h.ctx().id === thread) D.thread = keepNames(t as Thread, D.thread);
              render();
            }, (e: unknown) => {
              u.note = (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));
              back();
            });
          break;
        }
        case 'goalstart': {
          const at = h.ctx().id ?? '';
          const { data } = h.ctx();
          b.setAttribute('disabled', '');
          void data.act('phone.goalStart', { id })
            .then(() => (view() === 'project' ? data.get('phone.project', { id: at }) : data.get('phone.pause', { project: id })))
            .then((x) => {
              u.note = '';
              if (h.ctx().id === at && view() === 'project') D.project = x as ProjectState;
              else if (h.ctx().id === at && D.thread) D.thread = { ...D.thread, drafts: noteDraft(D.thread.drafts ?? {}, id, x as PauseState | null) };
              render();
            }, (e: unknown) => {
              u.note = (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));
              render();
            });
          break;
        }
        case 'askowner': {
          const c = h.ctx();
          const person = b.dataset['person'] ?? '';
          const still = h.staying();
          b.setAttribute('disabled', '');
          void c.data.act('phone.chatStart', { personId: person, key: `phone:ask:${person}:${c.now()}` })
            .then(async (made) => {
              const thread = (made as { threadId: string }).threadId;
              await c.data.act('phone.askLicense', { thread });
              if (still()) c.onOpen({ kind: 'chat', id: thread });
            })
            .catch((e: unknown) => {
              u.note = (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));
              render();
            });
          break;
        }
        case 'rowarch':
        case 'rowback':
          void (view() === 'home' ? archiveProject : archiveRow)(h, id, b.dataset['a'] === 'rowback');
          break;
        case 'chatgo':
          h.ctx().onOpen({ kind: 'chat', id });
          break;
        case 'foldthreads':
        case 'archlist': {
          const keys = listKeys(view() === 'find' ? 'chats' : view() === 'home' ? 'home' : (D.threads?.project.id ?? ''));
          const k = b.dataset['a'] === 'foldthreads' ? keys.fold : keys.arch;
          u.open[k] = !u.open[k];
          render();
          break;
        }
        case 'done':
          u.doneOpen = !u.doneOpen;
          render();
          break;
        case 'cos-mark': {
          const idea = b.dataset['idea'] ?? '';
          const mark = b.dataset['mark'] ?? '';
          void h.ctx().data.act('room.look.mark', { idea, mark }).then(() => { markChosen(u.open, idea, mark); render(); }).catch(() => null); // standard-ok: unmarked, the press can be made again
          break;
        }
        case 'more': {
          const k = b.dataset['key'] ?? '';
          u.open[k] = !u.open[k];
          render();
          break;
        }
        case 'shorter': {
          const to = u.shorter;
          if (!to) break;
          u.shorter = null; // at once: a second press does not rename twice
          render();
          const { data } = h.ctx();
          const at = h.ctx().id ?? '';
          void data
            .act('phone.rename', { id: to.id, name: to.to })
            .then(async () => {
              D.people = { ...D.people, names: { ...D.people.names, [to.id]: to.to } };
              const t = await data.get('phone.thread', { id: at });
              if (h.ctx().id === at) D.thread = keepNames(t as Thread, D.thread);
              render();
            })
            .catch((err: unknown) => {
              u.shorter = to;
              u.oops = (err as { sentence?: string }).sentence ?? 'That did not work. Try again.';
              render();
            });
          break;
        }
        case 'copyctx': {
          const c = h.ctx();
          void copyContext({ anchor: b, copy: c.copy, later: (ms, fn) => c.later(ms, fn), page: async () => String((await c.data.get('phone.brief', { id: c.id ?? '' })) ?? '') });
          break;
        }
        case 'back':
          h.ctx().onOpen({ kind: 'back' });
          break;
        case 'ui': {
          const f = b.dataset['f'] as 'ev' | 'more' | 'how';
          u.ask[f] = !u.ask[f];
          render();
          break;
        }
        case 'pick':
          const i = Number(b.dataset['i']);
          if (D.asks?.asks.find((x) => x.id === id)?.multi) {
            const had = u.ask.many?.[id] ?? [];
            (u.ask.many ??= {})[id] = had.includes(i) ? had.filter((n) => n !== i) : [...had, i];
          } else {
            u.ask.pick[id] = i;
            // one choice or one's own words, not both
            if (D.asks?.asks.find((x) => x.id === id)?.words) u.ask.notes[id] = '';
          }
          render();
          break;
        case 'say':
          u.ask.say = true;
          render();
          el.querySelector<HTMLInputElement>('input[data-in=note]')?.focus();
          break;
        case 'sayno':
          u.ask.say = false;
          render();
          break;
        case 'saysend': {
          const text = (u.ask.notes[id] ?? '').trim();
          if (!text || u.ask.hold) break;
          h.ctx().onAction({ type: 'say', id, text });
          u.ask.sent = id;
          // the words stay in the box until the server has them
          answer(h.ctx().data.act('phone.reply', { id, text }), () => {
            u.ask.notes[id] = '';
            u.ask.say = false;
          });
          break;
        }
        case 'start':
          h.ctx().onAction({ type: 'start', id });
          void h.ctx().data.act('phone.goalStart', { id }).then(() => {
            D.starts = D.starts?.filter((x) => x.start !== id) ?? [];
            render();
          }, (e: unknown) => {
            u.note = (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));
            render();
          });
          break;
        case 'mdate':
        case 'mclose': {
          const goal = D.starts?.find((x) => x.id === id)?.missed;
          if (!goal || u.ask.hold) break;
          u.ask.missed = { id: goal, step: b.dataset['a'] === 'mdate' ? 'date' : 'close', day: weekOn(h.ctx().now()), min: dayOf(h.ctx().now()) };
          render();
          break;
        }
        case 'mback':
          u.ask.missed = null;
          render();
          break;
        case 'msave':
        case 'mend': {
          const m = u.ask.missed;
          if (!m || u.ask.hold) break;
          const field = el.querySelector<HTMLInputElement>('input[data-in=mday]');
          const saving = b.dataset['a'] === 'msave';
          const deadline = saving ? endOf(m.day) : 0;
          if (field && !field.checkValidity()) return void field.reportValidity();
          if (deadline === null) break;
          u.ask.sent = id;
          answer(saving ? h.ctx().data.act('phone.goalExtend', { id: m.id, deadline }) : h.ctx().data.act('phone.goalClose', { id: m.id }), () => {
            u.ask.done = saving ? 'It has a new date and goes on.' : 'It is closed.';
            u.ask.missed = null;
            D.starts = D.starts?.filter((x) => x.id !== id) ?? [];
          });
          break;
        }
        case 'pinok':
        case 'approve': {
          if (u.ask.hold) break;
          // one press on the card is the yes it shows: a choice left on the request's own page does not count
          if (b.dataset['a'] === 'pinok') {
            delete u.ask.pick[id];
            u.ask.id = id;
          }
          const start = D.starts?.find((x) => x.id === id);
          if (start) {
            h.ctx().onAction({ type: 'start', id: start.start });
            u.ask.sent = id;
            answer(h.ctx().data.act('phone.goalStart', { id: start.start! }), () => {
              u.ask.done = start.done;
              D.starts = D.starts?.filter((x) => x.id !== id) ?? [];
            });
            break;
          }
          const a = D.asks?.asks.find((x) => x.id === id);
          const choice = u.ask.pick[id] ?? Math.max(0, (a?.ch ?? []).findIndex((c) => c[2]));
          const no = choice === a?.no;
          const rows = a?.multi ? (u.ask.many?.[id] ?? []) : [u.ask.pick[id] ?? -1];
          const picks = rows.flatMap((i) => a?.keys?.[i] ?? []);
          const text = a?.words ? (u.ask.notes[id] ?? '').trim() : '';
          if (a?.keys && !picks.length && !text) break;
          h.ctx().onAction({ type: no ? 'reject' : 'approve', id, choice });
          u.ask.sent = id;
          answer(h.ctx().data.act(a?.kind === 'work' && !a.only ? 'phone.decide' : 'phone.approve', { id, choice, kind: a?.kind, ...(a?.only ? { key: a.only.key } : {}), ...(a?.keys ? { key: 'answer', picks, text } : {}), no, ...(no ? { note: u.ask.notes[id] ?? '' } : {}) }), (r) => {
            u.ask.done = (r as { done: string }).done;
            u.ask.ev = u.ask.more = u.ask.how = false;
            u.ask.notes[id] = '';
          });
          break;
        }
        case 'later': {
          const a = D.asks?.asks.find((x) => x.id === id);
          if (!a?.later || u.ask.hold) break;
          u.ask.sent = id;
          // a question is put off with its own word; a warning is refused
          const put = a.keys || a.kind === 'answer' ? h.ctx().data.act('phone.approve', { id, kind: a.kind, key: 'dismiss', note: a.later }) : h.ctx().data.act('phone.reject', { id, kind: a.kind, ...(a.kind === 'unblock' ? { note: a.later } : {}) });
          answer(put, () => {
            u.ask.done = 'Done.';
          });
          break;
        }
        case 'askaside':
          if (u.ask.hold) break;
          u.ask.sent = id;
          answer(h.ctx().data.act('phone.askAside', { ask: id }), () => {
            u.ask.done = 'Set aside. It waits on Home.';
          });
          break;
        case 'askback':
          void askBack(h, id);
          break;
        case 'asidelist':
          u.open['aside'] = !u.open['aside'];
          render();
          break;
        case 'asksee': {
          const chat = D.asks?.asks.find((x) => x.id === id)?.see;
          if (chat) h.ctx().onOpen({ kind: 'chat', id: chat });
          break;
        }
        case 'askread': {
          const to = D.asks?.asks.find((x) => x.id === id)?.open;
          if (to?.kind === 'link') globalThis.open(to.id, '_blank', 'noopener');
          else if (to) h.ctx().onOpen({ kind: to.kind, id: to.id });
          break;
        }
        case 'askskip': {
          const list = D.asks?.asks ?? [];
          const next = list[(list.findIndex((x) => x.id === u.ask.id) + 1) % (list.length || 1)];
          if (!next || u.ask.hold) break;
          u.ask.id = next.id;
          u.ask.skipped = true;
          u.ask.say = u.ask.ev = u.ask.more = u.ask.how = false;
          u.ask.missed = null;
          u.ask.err = '';
          render();
          break;
        }
        case 'nextask':
          u.ask.id = '';
          u.ask.say = false;
          render();
          break;
        case 'loopopen':
          h.ctx().onOpen({ kind: 'loop', id });
          break;
        case 'fopen': {
          const f = D.find?.groups.flatMap((g) => g.items)[Number(b.dataset['n'])];
          const to = f?.open as { kind?: unknown; id?: unknown } | undefined;
          // an agent or a person has a screen of its own while the chat is found: it says so, and Back leaves it
          if (to?.kind === 'goal' || to?.kind === 'imported') h.hit(to);
          else if (f) h.ctx().onOpen(f.open);
          break;
        }
        case 'mtab': {
          const channel = (b.dataset['k'] as 'mail' | 'texts') ?? 'mail';
          const q = channel === 'texts' ? 'phone.texts' : 'phone.mail';
          u.mail.channel = channel;
          u.mail.open = u.mail.aopen = '';
          u.mail.filter = '';
          u.mail.more = false;
          h.off();
          void h.ctx().data.get(q, {}).then((x) => {
            // the other tab was pressed since, or another screen is open
            if (view() !== 'mail' || u.mail.channel !== channel) return;
            D.mail = x as Mail;
            h.off();
            h.setOff(h.ctx().data.watch(q, {}, (y) => {
              D.mail = y as Mail;
              render();
            }));
            render();
          });
          break;
        }
        case 'mopen':
          u.mail.open = u.mail.open === id ? '' : id;
          render();
          break;
        case 'maopen':
          u.mail.aopen = u.mail.aopen === id ? '' : id;
          render();
          break;
        case 'mmore':
          u.mail.more = true;
          render();
          break;
        case 'mfilter':
          u.mail.filter = (b.dataset['k'] ?? '') as MailUi['filter'];
          render();
          break;
        case 'mnew-send':
          void sendNew(h);
          break;
        case 'mnew-drop':
          dropNew(u.mail);
          render();
          break;
        case 'msend':
          void mailSend(h, undoCancel, id);
          break;
        case 'munsend':
          void mailUnsend(h, undoCancel, id);
          break;
        case 'mleave':
          mailLeave(h, id);
          break;
        case 'munleave':
          void h.ctx().data.act('phone.mailUnleave', { id });
          break;
        case 'bsx':
          if (view() === 'settings') {
            u.settings.part = u.settings.sub = u.settings.choice = '';
            render();
          } else h.ctx().onOpen({ kind: 'back' });
          break;
        case 'setp':
          if (b.dataset['p'] === 'customize' || b.dataset['p'] === 'activity') h.ctx().onOpen({ kind: b.dataset['p'] });
          else {
            u.settings.part = b.dataset['p'] ?? '';
            u.settings.sub = u.settings.choice = '';
            render();
          }
          break;
        case 'setc':
          u.settings.choice = b.dataset['c'] ?? '';
          render();
          break;
        case 'setsub':
          u.settings.sub = b.dataset['s'] ?? '';
          render();
          break;
        case 'setback':
          if (u.settings.choice) u.settings.choice = '';
          else u.settings.sub = '';
          render();
          break;
        case 'setpick': {
          const cid = b.dataset['c'] ?? '';
          const value = b.dataset['v'] ?? '';
          h.ctx().onAction({ type: 'setting', id: cid, value });
          u.settings.choice = '';
          void h.ctx().data.act('phone.setSetting', { id: cid, value });
          break;
        }
        case 'settg': {
          const tid = b.dataset['t'] ?? '';
          const cur = (b.textContent ?? '').trim();
          const value = cur === 'on' ? 'off' : 'on';
          h.ctx().onAction({ type: 'setting', id: tid, value });
          void h.ctx().data.act('phone.setSetting', { id: tid, value });
          break;
        }
        case 'setact':
          h.ctx().onAction({ type: 'settingsAct', id });
          void h.ctx().data.act('phone.settingsAct', { id });
          break;
        case 'switchspace':
          // the Space you are in: there is nowhere to go, so the sheet closes
          if (D.account?.spaces.find((s) => s.id === id)?.current) {
            h.ctx().onOpen({ kind: 'back' });
            return;
          }
          if (D.account?.spaces.find((s) => s.id === id)?.here) {
            h.ctx().onAction({ type: 'open-space', id, here: true });
            return;
          }
          void h.ctx().data.act('phone.switchSpace', { id }).then(() => h.ctx().onAction({ type: 'space', id }), () => undefined);
          break;
        case 'newspace':
          h.ctx().onOpen({ kind: 'space', view: 'new' });
          break;
        case 'acct-go':
          h.ctx().onOpen({ kind: b.dataset['to'] === 'skills' ? 'skills' : 'settings', id: b.dataset['to'] ?? '' });
          break;
        case 'customize':
          h.ctx().onOpen({ kind: 'customize' });
          break;
        case 'settings':
          h.ctx().onOpen({ kind: 'settings' });
          break;
        case 'away': {
          const on = !(D.account?.away ?? false);
          h.ctx().onAction({ type: 'away', value: on });
          void h.ctx().data.act(on ? 'phone.setAway' : 'phone.clearAway', on ? { away: true } : {}).then(() => h.ctx().data.get('phone.away', {})).then((a) => {
            if (D.account) D.account = { ...D.account, away: on };
            D.away = a as Data['away'];
            render();
          }, () => undefined);
          break;
        }
        case 'look':
          h.ctx().onAction({ type: 'look-mode', mode: b.dataset['to'] });
          render();
          break;
        case 'report':
          openReportProblem();
          break;
        case 'signout':
          // the app signs out by itself
          h.ctx().onAction({ type: 'signout' });
          break;
        case 'lkx':
          u.lockOpen = !u.lockOpen;
          render();
          break;
        case 'lkok':
          h.ctx().onAction({ type: 'approve', id, choice: 0 });
          void h.ctx().data.act(kindOf(id) === 'work' ? 'phone.decide' : 'phone.approve', { id, choice: 0, kind: kindOf(id) }).then(undefined, (e: unknown) => {
            u.ask.err = e instanceof Error ? e.message : String(e);
            render();
          });
          break;
        case 'lkrej':
          h.ctx().onAction({ type: 'reject', id });
          void h.ctx().data.act(kindOf(id) === 'work' ? 'phone.rejectWork' : 'phone.reject', { id, kind: kindOf(id) }).then(undefined, (e: unknown) => {
            u.ask.err = e instanceof Error ? e.message : String(e);
            render();
          });
          break;
        case 'lkopen':
          h.ctx().onOpen({ kind: 'ask', id });
          break;
        case 'lkhome':
          h.ctx().onOpen({ kind: 'home' });
          break;
        case 'cuopen':
          h.ctx().onOpen({ kind: 'ask', id });
          break;
        case 'cuundo':
          h.ctx().onAction({ type: 'undo', id });
          // "Undone" only after a yes; a refusal says why
          void h.ctx().data.act('phone.undoDone', { id }).then(async () => {
            D.undone.add(id);
            u.note = '';
            render();
            const c = await h.ctx().data.get('phone.catchup', {});
            if (c) D.catchup = c as Data['catchup'];
            render();
          }).catch((e: unknown) => {
            u.note = (e as { sentence?: string }).sentence ?? (e instanceof Error ? e.message : String(e));
            render();
          });
          break;
        case 'curead':
          h.ctx().onAction({ type: 'read' });
          void h.ctx().data.act('phone.catchRead', { ...(D.catchup?.id ? { id: D.catchup.id } : {}) });
          break;
        case 'newthread':
          h.newChat(id);
          break;
        default:
          break;
      }
    };
}
