// The chat's own menu on the phone: a sheet with what can be done to this chat, one question before anything is taken away, and Undo after.
import { esc as E } from '../esc.ts';
import { actsFor, askFor, callFor, doneFor, factsOf, JOIN_LABEL, mayRename, offersJoin, pickFor, type Call, type ChatAct, type ChatFacts } from '../chatmenu/chatmenu.ts';
import { channelError, createInput, joinableFrom, newPick, rightsFrom, slugOf, VISIBILITY, type ChannelPick, type ChannelRights, type Visibility } from '../chatmenu/channel.ts';
import { I } from './icons.ts';
import type { Host } from './click.ts';
import { shape } from '../shape.ts';

export interface MenuUi {
  /** The screen it was opened on; it is drawn nowhere else. */
  at: string;
  facts: ChatFacts | null;
  step: '' | ChatAct | 'done' | 'channels' | 'newchannel';
  text: string;
  err: string;
  busy: boolean;
  done?: ReturnType<typeof doneFor>;
  /** Opened by pressing the title: the name stands at the top, ready to change. */
  title?: boolean;
  rights?: ChannelRights;
  pick?: ChannelPick;
}

const row = (a: string, d: string, label: string, danger = false): string => `<button class="rw${danger ? ' cm-bad' : ''}" data-a="${a}" ${d}><span class="rw-t"><b>${E(label)}</b></span></button>`;

function body(m: MenuUi): { title: string; html: string } {
  const f = m.facts;
  if (!f) return { title: 'Chat', html: m.err ? '' : shape('rows', 3) };
  if (m.step === 'done' && m.done) {
    const undo = m.done.undo ? '<button class="ak-else" data-a="cmundo">Undo</button>' : '';
    return { title: f.name || 'Chat', html: `<p class="hint big" role="status">${E(m.done.words)}</p>${undo}<button class="ak-go" data-a="cmx">Done</button>` };
  }
  const field = (label: string): string => `<input data-in="cmname" value="${E(m.text)}" autocomplete="off" aria-label="${label}" placeholder="${label}">`;
  const pk = m.pick;
  if (m.step === 'channels' && pk) {
    const list = !pk.list ? (m.err ? '' : shape('rows', 3)) : pk.list.length ? pk.list.map((c) => row('cmchan', `data-id="${E(c.channelId)}"`, c.name)).join('') : '<p class="hint">No channels to join.</p>';
    return { title: 'Channels', html: list + (pk.make ? '<button class="ak-go" data-a="cmnew">New channel</button>' : '') };
  }
  if (m.step === 'newchannel' && pk) {
    const who = VISIBILITY.map((v) => `<button class="rw" data-a="cmvis" data-k="${v.k}" aria-pressed="${pk.visibility === v.k}"><span class="rw-t"><b>${E(v.label)}</b><span>${E(v.words)}</span></span></button>`).join('');
    return { title: 'New channel', html: `<div class="fld">${field('Name')}</div>${who}<button class="ak-go" data-a="cmcreate">Create channel</button>` };
  }
  const k = m.step === '' || m.step === 'done' || m.step === 'channels' || m.step === 'newchannel' ? null : m.step;
  if (k === 'rename') return { title: f.channelId ? 'Rename channel' : 'Rename', html: `<div class="fld"><input data-in="cmname" value="${E(m.text)}" autocomplete="off" aria-label="Name"><button class="go2" data-a="cmsave">Save</button></div>` };
  const pick = k ? pickFor(k, f) : null;
  if (pick) return { title: pick.title, html: `<p class="hint">${E(pick.words)}</p>${pick.list.map((p) => row('cmwho', `data-id="${E(p.id)}"`, p.name)).join('')}` };
  const q = k ? askFor(k, f) : null;
  if (q) return { title: q.title, html: `<p class="hint big">${E(q.words)}</p><button class="ak-go" data-a="cmyes">${E(q.yes)}</button><button class="ak-else" data-a="cmx">Cancel</button>` };
  const join = m.rights?.any && offersJoin(f) ? row('cmjoin', '', JOIN_LABEL) : '';
  const lines = (skip: ChatAct | ''): string => actsFor(f).filter((a) => a.k !== skip).map((a) => row('cmact', `data-k="${a.k}"`, a.label, a.danger === true)).join('') + join;
  if (m.title) return { title: 'Chat', html: `<div class="fld"><input data-in="cmname" value="${E(m.text)}" autocomplete="off" aria-label="Name"></div>${lines('rename')}` };
  return { title: f.name || 'Chat', html: lines('') };
}

export function viewChatMenu(m: MenuUi | null, at: string): string {
  if (!m || m.at !== at) return '';
  const b = body(m);
  const err = m.err ? `<p class="hint rb" role="alert">${E(m.err)}</p>` : '';
  return `<div class="bsl"><div class="scrim2 on" data-a="cmx"></div><div class="bs open" role="dialog" aria-label="Chat options"><div class="bs-g"><i></i></div><div class="bs-h"><b>${E(b.title)}</b><button class="dn ic-only" data-a="cmx" aria-label="Close" title="Close">${I.x}</button></div><div class="bs-body"${m.busy ? ' aria-busy="true"' : ''}>${err}${b.html}</div></div></div>`;
}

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

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function makeChatMenuClick(h: Host): (e: MouseEvent) => void {
  const { u, render } = h;
  const here = (): string => h.ctx().id ?? '';

  const open = async (title = false): Promise<void> => {
    const m: MenuUi = { at: here(), facts: null, step: '', text: '', err: '', busy: false, ...(title ? { title } : {}) };
    u.menu = m;
    render();
    try {
      // a server that does not say what I may do still decides it when asked to
      const [chat, who] = await Promise.all([h.ctx().data.get('chatmenu.chat', { threadId: m.at.split(':')[1] ?? '' }), h.ctx().data.get('chatmenu.me', {}).catch(() => null)]);
      m.rights = rightsFrom(who);
      m.facts = factsOf(chat, h.D.people);
      if (!m.facts.threadId) m.err = 'This chat could not be read.';
      if (!m.facts.threadId) m.facts = null;
      if (m.facts) m.text = m.facts.name;
    } catch (e) {
      m.err = words(e);
    }
    render();
    if (m.title && u.menu === m) {
      const field = h.el.querySelector<HTMLInputElement>('input[data-in="cmname"]');
      field?.focus();
      field?.select();
    }
  };

  const send = async (c: Call): Promise<void> => void (await h.ctx().data.act('chatmenu.' + c.act, c.input));

  const run = async (m: MenuUi, k: ChatAct, value = ''): Promise<void> => {
    if (m.busy || !m.facts) return;
    const facts = m.facts;
    m.busy = true;
    m.err = '';
    render();
    try {
      await send(callFor(k, facts, value));
      m.done = doneFor(k, facts);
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
    if (!m.title || !facts || !name || name === facts.name || saving.has(m)) return true;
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

  const close = (): void => {
    if (u.menu?.title) void saveName(u.menu);
    const gone = u.menu?.done?.closes === true;
    u.menu = null;
    render();
    if (gone) h.ctx().onOpen({ kind: 'back' });
  };

  const undo = async (m: MenuUi): Promise<void> => {
    if (m.busy || !m.done?.undo) return;
    m.busy = true;
    try {
      await send(m.done.undo);
      if (u.menu === m) u.menu = null;
    } catch (e) {
      m.err = words(e);
      m.busy = false;
    }
    render();
  };

  const channels = async (m: MenuUi): Promise<void> => {
    m.pick = newPick(m.rights?.make !== false);
    m.step = 'channels';
    m.title = false;
    m.err = '';
    render();
    try {
      m.pick.list = joinableFrom(await h.ctx().data.get('chatmenu.channels', {}), h.D.people.me);
    } catch (e) {
      m.err = channelError(e);
    }
    render();
  };

  /** Joins or makes a channel and opens its chat; a refusal stays on the sheet. */
  const enter = async (m: MenuUi, act: () => Promise<string>): Promise<void> => {
    if (m.busy) return;
    m.busy = true;
    m.err = '';
    render();
    try {
      const id = await act();
      if (u.menu !== m) return;
      u.menu = null;
      render();
      h.ctx().onOpen({ kind: 'chat', id });
    } catch (e) {
      m.err = channelError(e);
      m.busy = false;
      render();
    }
  };

  const join = (m: MenuUi, channelId: string): void => {
    const c = m.pick?.list?.find((x) => x.channelId === channelId);
    if (!c) return;
    void enter(m, async () => {
      await h.ctx().data.act('chatmenu.join', { channelId });
      return c.threadId;
    });
  };

  const make = (m: MenuUi): void => {
    const pick = m.pick;
    if (!pick || !slugOf(m.text)) return;
    void enter(m, async () => ((await h.ctx().data.act('chatmenu.newChannel', createInput(pick, m.text))) as { threadId: string }).threadId);
  };

  return (e: MouseEvent): void => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    if (!b || !h.el.contains(b)) return;
    const a = b.dataset['a'];
    if (a === 'chatmenu') return void open();
    if (a === 'retitle') return void open(true);
    const m = u.menu;
    if (!m) return;
    const step = m.step === 'done' || m.step === 'channels' || m.step === 'newchannel' ? '' : m.step;
    if (a === 'cmx') return close();
    if (a === 'cmjoin') return void channels(m);
    if (a === 'cmchan') return join(m, b.dataset['id'] ?? '');
    if (a === 'cmcreate') return make(m);
    if (a === 'cmnew' && m.pick?.make) {
      m.step = 'newchannel';
      m.text = '';
      m.err = '';
      return render();
    }
    if (a === 'cmvis' && m.pick) {
      m.pick.visibility = b.dataset['k'] as Visibility;
      return render();
    }
    if (a === 'cmundo') return void undo(m);
    if (a === 'cmyes' && step) return void run(m, step);
    if (a === 'cmwho' && step) return void run(m, step, b.dataset['id'] ?? '');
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
      if (k !== 'rename' && !askFor(k, m.facts) && !pickFor(k, m.facts)) return void run(m, k);
      m.step = k;
      m.text = m.facts.name;
      render();
    }
  };
}
