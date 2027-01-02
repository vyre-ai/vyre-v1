// The chat's own menu on the phone: a sheet with what can be done to this chat, one question before anything is taken away, and Undo after.
import { esc as E } from '../esc.ts';
import { chatAddress } from '../message-link.ts';
import { actsFor, askFor, callFor, doneFor, factsOf, mayRename, pickFor, reportFromHere, type Call, type ChatAct, type ChatFacts } from '../chatmenu/chatmenu.ts';
import { placeRows, type Places } from '../room/runs-on.ts';
import { I } from './icons.ts';
import type { Host } from './click.ts';
import { shape } from '../shape.ts';
import { panelHtml, type PanelAbout } from './chat-panel.ts';
import { limitCall } from '../files-open.ts';
import { chromeIdOf } from './chrome.ts';
import { bottomSheet } from './sheet.ts';

export interface MenuUi {
  /** The screen it was opened on; it is drawn nowhere else. */
  at: string;
  facts: ChatFacts | null;
  step: '' | ChatAct | 'done' | 'runs';
  /** Where this chat runs, when there is more than one place to choose; never for a chat with other people. */
  runs?: ReturnType<typeof placeRows>;
  text: string;
  err: string;
  busy: boolean;
  done?: ReturnType<typeof doneFor>;
  /** Opened by pressing the title: the name stands at the top, ready to change. */
  title?: boolean;
  /** The agents in the chat, listed in the panel behind the title. */
  agents?: string[];
  /** The work screen with this chat's Chrome and terminals, when it has one. */
  chrome?: string;
  /** After an Undo that went through, on a list: the row comes back. */
  undone?: () => Promise<void>;
}

const row = (a: string, d: string, label: string, danger = false, sub = ''): string => `<button class="rw${danger ? ' cm-bad' : ''}" data-a="${a}" ${d}><span class="rw-t"><b>${E(label)}</b>${sub ? `<small>${E(sub)}</small>` : ''}</span></button>`;

function body(m: MenuUi, about: PanelAbout): { title: string; html: string } {
  const f = m.facts;
  if (!f) return { title: 'Chat', html: m.err ? '' : shape('rows', 3) };
  if (m.step === 'done' && m.done) {
    const undo = m.done.undo ? '<button class="ak-else" data-a="cmundo">Undo</button>' : '';
    const then = m.done.then ? `<button class="ak-else" data-a="cmthen">${E(m.done.then.label)}</button>` : '';
    return { title: f.name || 'Chat', html: `<p class="hint big" role="status">${E(m.done.words)}</p>${then}${undo}<button class="ak-go" data-a="cmx">Done</button>` };
  }
  if (m.step === 'runs') {
    const list = (m.runs ?? []).map((r, i) => row('cmrun', `data-i="${i}" aria-pressed="${r.on}"${r.off ? ' disabled' : ''}`, r.name, false, [r.on ? 'Chosen' : '', r.note].filter(Boolean).join(' \u00b7 '))).join('');
    return { title: 'Runs on', html: list };
  }
  const k = m.step === '' || m.step === 'done' ? null : m.step;
  if (k === 'rename') return { title: 'Rename', html: `<div class="fld"><input data-in="cmname" value="${E(m.text)}" data-old="${E(f.name)}" autocomplete="off" aria-label="Name"><button class="go2" data-a="cmsave">Save</button></div>` };
  const pick = k ? pickFor(k, f) : null;
  if (pick) return { title: pick.title, html: `<p class="hint">${E(pick.words)}</p>${pick.list.map((p) => row('cmwho', `data-id="${E(p.id)}"${p.how ? ` data-how="${p.how}"` : ''}`, p.label, false, p.sub)).join('')}` };
  const q = k ? askFor(k, f) : null;
  if (q) return { title: q.title, html: `<p class="hint big">${E(q.words)}</p><button class="ak-go" data-a="cmyes">${E(q.yes)}</button><button class="ak-else" data-a="cmx">Cancel</button>` };
  const chrome = m.chrome ? row('chromeopen', `data-id="${E(m.chrome)}"`, 'Browser and terminal') : '';
  if (m.title) return { title: '', html: panelHtml(f, m.agents ?? [], m.text, about) + chrome };
  const lines = (): string => actsFor(f).map((a) => row('cmact', `data-k="${a.k}"`, a.label, a.danger === true)).join('');
  const at = m.runs?.find((r) => r.on);
  const runs = at ? row('cmruns', '', 'Runs on', false, at.name === 'Automatic' ? [at.name, at.note.replace('Now: ', 'now ')].join(', ') : at.name) : '';
  return { title: f.name || 'Chat', html: chrome + runs + row('cmlink', '', 'Copy link') + row('copyctx', '', 'Copy context') + lines() + row('cmreport', '', 'Report a problem') };
}

export function viewChatMenu(m: MenuUi | null, at: string, about: PanelAbout = { people: { me: '', names: {} }, messages: [] }): string {
  if (!m || m.at !== at) return '';
  const b = body(m, about);
  const err = m.err ? `<p class="hint rb" role="alert">${E(m.err)}</p>` : '';
  // the panel has no heading of its own: the name stands there, and the grip closes it
  const head = b.title
    ? `<div class="bs-g"><i></i></div><div class="bs-h"><b>${E(b.title)}</b><button class="dn ic-only" data-a="cmx" aria-label="Close" title="Close">${I.x}</button></div>`
    : '<button class="bs-g" data-a="cmx" aria-label="Close" title="Close"><i></i></button>';
  return bottomSheet({ close: 'cmx', label: b.title ? 'Chat options' : 'About this chat', inside: `${head}<div class="bs-body"${m.busy ? ' aria-busy="true"' : ''}>${err}${b.html}</div>` });
}

/** The agents a chat's own row names, whether as members or as its agents. */
const agentsOf = (row: unknown): string[] => {
  const t = (row ?? {}) as { members?: { kind: string; id: string }[]; agents?: { agentId: string }[] };
  return [...new Set([...(t.agents ?? []).map((a) => a.agentId), ...(t.members ?? []).filter((x) => x.kind === 'agent').map((x) => x.id)])];
};

/** Whether the title of this chat may be pressed to rename it; asked once for each chat that is opened. */
export function askRename(h: Pick<Host, 'u' | 'D' | 'ctx' | 'render'>, at: string): void {
  if (!at || h.u.asked === at) return;
  h.u.asked = at;
  void h.ctx().data.get('chatmenu.chat', { threadId: at.split(':')[1] ?? '' }).then((row) => {
    const f = factsOf(row, h.D.people);
    if (!f.threadId || !mayRename(f)) return;
    h.u.renamable = at;
    h.render();
  }, () => undefined);
}

/** Whether the sheet has a name field open: under the title, or the Rename step. */
export const namesNow = (m: MenuUi): boolean => m.title === true || m.step === 'rename';

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function makeChatMenuClick(h: Host): (e: MouseEvent) => void {
  const { u, render } = h;
  const here = (): string => h.ctx().id ?? '';

  const open = async (title = false): Promise<void> => {
    const m: MenuUi = { at: here(), facts: null, step: '', text: '', err: '', busy: false, ...(title ? { title } : {}) };
    u.menu = m;
    render();
    try {
      const chat = await h.ctx().data.get('chatmenu.chat', { threadId: m.at.split(':')[1] ?? '' });
      m.facts = factsOf(chat, h.D.people);
      m.agents = agentsOf(chat);
      if (!m.facts.threadId) m.err = 'This chat could not be read.';
      if (!m.facts.threadId) m.facts = null;
      const shown = h.D.thread;
      // your one chat with an agent carries the agent's name; a thread of it has a way back and may be renamed
      if (m.facts) m.facts.oneChat = shown?.thread.id === m.facts.threadId && !!shown.of && !shown.of.back;
      if (m.facts) m.text = m.facts.name;
      if (shown) m.chrome = chromeIdOf(shown, h.D.people.me);
    } catch (e) {
      m.err = words(e);
    }
    render();
    await places(m);
  };

  /** Read after the menu is up, so a slow answer holds nothing back. A refused read leaves the line out. */
  const places = async (m: MenuUi): Promise<void> => {
    if (!m.facts) return;
    const [got, space] = (await Promise.all([
      h.ctx().data.get('room.places', { thread: m.facts.threadId }).catch(() => null),
      h.ctx().data.get('room.space', {}).catch(() => null),
    ])) as [Places | null, { name: string } | null];
    if (u.menu !== m || !got || !Array.isArray(got.options) || !got.private || got.options.length < 2) return;
    m.runs = placeRows(got, space?.name, '');
    render();
  };

  const move = async (m: MenuUi, i: number): Promise<void> => {
    const to = m.runs?.[i];
    if (m.busy || !to || !m.facts) return;
    m.busy = true;
    m.err = '';
    try {
      await h.ctx().data.act('room.place.set', { thread: m.facts.threadId, ...to.pick });
    } catch (e) {
      m.err = words(e);
    }
    // what the server says afterwards is what stays on screen
    await places(m);
    m.busy = false;
    render();
  };

  const send = async (c: Call): Promise<unknown> => await h.ctx().data.act('chatmenu.' + c.act, c.input);

  const run = async (m: MenuUi, k: ChatAct, value = '', how = ''): Promise<void> => {
    if (m.busy || !m.facts) return;
    const facts = m.facts;
    m.busy = true;
    m.err = '';
    render();
    try {
      const answer = await send(callFor(k, facts, value, how));
      m.done = doneFor(k, facts, value, answer);
      m.step = 'done';
      const shown = h.D.thread;
      if (k === 'rename' && shown?.thread.id === facts.threadId) h.D.thread = { ...shown, thread: { ...shown.thread, n: value } };
    } catch (e) {
      m.err = words(e);
    }
    m.busy = false;
    render();
  };

  /** The name in the field under the title, saved once. */
  const saving = new Set<MenuUi>();
  const saveName = async (m: MenuUi): Promise<boolean> => {
    const name = m.text.trim();
    const facts = m.facts;
    // only a name field that is on the screen, and not one Save is already sending
    if (!namesNow(m) || !facts || !name || name === facts.name || m.busy || saving.has(m)) return true;
    saving.add(m);
    try {
      await send(callFor('rename', facts, name));
      m.facts = { ...facts, name };
      const shown = h.D.thread;
      if (shown && m.at === here()) h.D.thread = { ...shown, thread: { ...shown.thread, n: name } };
    } catch (e) {
      m.err = words(e);
      u.oops = m.err;
      return false;
    } finally {
      saving.delete(m);
    }
    render();
    return true;
  };

  const link = async (m: MenuUi): Promise<void> => {
    const address = m.facts ? chatAddress(m.facts.threadId) : '';
    const copy = h.ctx().copy;
    m.err = '';
    try {
      if (!address || !copy) throw new Error('There is no address to give yet.');
      await copy(address);
      m.done = { words: 'Link copied.', closes: false };
      m.step = 'done';
    } catch (e) {
      m.err = words(e);
    }
    render();
  };

  const close = (): void => {
    // a press outside the sheet keeps the typed name, as leaving the title does
    if (u.menu && namesNow(u.menu)) void saveName(u.menu);
    const gone = u.menu?.done?.closes === true;
    u.menu = null;
    render();
    if (gone) h.ctx().onOpen({ kind: 'back' });
  };

  const limitFiles = async (m: MenuUi): Promise<void> => {
    const files = m.facts?.project?.files;
    if (m.busy || !files?.mayLimit) return;
    m.busy = true;
    m.err = '';
    render();
    try {
      await send({ act: 'limitProject', input: limitCall(files.recordId) });
      // a member's own answer is read again the next time the panel opens
      files.limited = true;
      files.mayLimit = false;
    } catch (e) {
      m.err = words(e);
    }
    m.busy = false;
    render();
  };

  const undo = async (m: MenuUi): Promise<void> => {
    if (m.busy || !m.done?.undo) return;
    m.busy = true;
    try {
      await send(m.done.undo);
      await m.undone?.();
      if (u.menu === m) u.menu = null;
    } catch (e) {
      m.err = words(e);
      m.busy = false;
    }
    render();
  };

  const also = async (m: MenuUi): Promise<void> => {
    const then = m.done?.then;
    if (m.busy || !then) return;
    m.busy = true;
    m.err = '';
    try {
      await send(then.call);
      for (const c of then.more ?? []) await send(c);
      m.done = { words: then.words, closes: false };
    } catch (e) {
      m.err = words(e);
    }
    m.busy = false;
    render();
  };

  return (e: MouseEvent): void => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    if (!b || !h.el.contains(b)) return;
    const a = b.dataset['a'];
    if (a === 'chatmenu') return void open();
    if (a === 'retitle') return void open(true);
    const m = u.menu;
    if (!m) return;
    const step = m.step === 'done' || m.step === 'runs' ? '' : m.step;
    if (a === 'cmx') return close();
    // Chrome opens over the chat, so the menu goes with it; after this press is done with, or the button is gone before it is read
    // so does Copy context: its note says what happened, and the menu would stand over it
    if (a === 'chromeopen' || a === 'copyctx') return queueMicrotask(close);
    if (a === 'cmruns') {
      m.step = 'runs';
      return render();
    }
    if (a === 'cmrun') return void move(m, Number(b.dataset['i']));
    if (a === 'cmlink') return void link(m);
    if (a === 'cmreport') {
      close();
      return reportFromHere();
    }
    if (a === 'cmundo') return void undo(m);
    if (a === 'cmfiles') return void limitFiles(m);
    if (a === 'cmthen') return void also(m);
    if (a === 'cmyes' && step) return void run(m, step);
    if (a === 'cmwho' && step) return void run(m, step, b.dataset['id'] ?? '', b.dataset['how'] ?? '');
    if (a === 'cmsave' && m.text.trim()) return void run(m, 'rename', m.text.trim());
    if (a === 'cmact' && m.facts) {
      // a name half typed is saved first, then the line that was pressed
      if (m.title) {
        return void saveName(m).then((saved) => {
          if (!saved || u.menu !== m) return;
          m.title = false;
          if (b.isConnected) b.click();
          else h.el.querySelector<HTMLElement>(`[data-a="cmact"][data-k="${b.dataset['k']}"]`)?.click();
        });
      }
      const k = b.dataset['k'] as ChatAct;
      m.err = '';
      if (k === 'makeagent') {
        close();
        return void h.ctx().onOpen({ kind: 'team', id: 'new', view: `chat:${m.facts.threadId}` });
      }
      if (k !== 'rename' && !askFor(k, m.facts) && !pickFor(k, m.facts)) return void run(m, k);
      m.step = k;
      m.text = m.facts.name;
      render();
    }
  };
}
