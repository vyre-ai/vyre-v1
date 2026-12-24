// The chat's own menu on the phone: a sheet with what can be done to this chat, one question before anything is taken away, and Undo after.
import { esc as E } from '../esc.ts';
import { actsFor, askFor, callFor, doneFor, factsOf, pickFor, type Call, type ChatAct, type ChatFacts } from '../chatmenu/chatmenu.ts';
import { I } from './icons.ts';
import type { Host } from './click.ts';

export interface MenuUi {
  /** The screen it was opened on; it is drawn nowhere else. */
  at: string;
  facts: ChatFacts | null;
  step: '' | ChatAct | 'done';
  text: string;
  err: string;
  busy: boolean;
  done?: ReturnType<typeof doneFor>;
}

const row = (a: string, d: string, label: string, danger = false): string => `<button class="rw${danger ? ' cm-bad' : ''}" data-a="${a}" ${d}><span class="rw-t"><b>${E(label)}</b></span></button>`;

function body(m: MenuUi): { title: string; html: string } {
  const f = m.facts;
  if (!f) return { title: 'Chat', html: m.err ? '' : '<p class="hint">Loading</p>' };
  if (m.step === 'done' && m.done) {
    const undo = m.done.undo ? '<button class="ak-else" data-a="cmundo">Undo</button>' : '';
    return { title: f.name || 'Chat', html: `<p class="hint big" role="status">${E(m.done.words)}</p>${undo}<button class="ak-go" data-a="cmx">Done</button>` };
  }
  const k = m.step === '' || m.step === 'done' ? null : m.step;
  if (k === 'rename') return { title: f.channelId ? 'Rename channel' : 'Rename', html: `<div class="fld"><input data-in="cmname" value="${E(m.text)}" autocomplete="off" aria-label="Name"><button class="go2" data-a="cmsave">Save</button></div>` };
  const pick = k ? pickFor(k, f) : null;
  if (pick) return { title: pick.title, html: `<p class="hint">${E(pick.words)}</p>${pick.list.map((p) => row('cmwho', `data-id="${E(p.id)}"`, p.name)).join('')}` };
  const q = k ? askFor(k, f) : null;
  if (q) return { title: q.title, html: `<p class="hint big">${E(q.words)}</p><button class="ak-go" data-a="cmyes">${E(q.yes)}</button><button class="ak-else" data-a="cmx">Cancel</button>` };
  return { title: f.name || 'Chat', html: actsFor(f).map((a) => row('cmact', `data-k="${a.k}"`, a.label, a.danger === true)).join('') };
}

export function viewChatMenu(m: MenuUi | null, at: string): string {
  if (!m || m.at !== at) return '';
  const b = body(m);
  const err = m.err ? `<p class="hint rb" role="alert">${E(m.err)}</p>` : '';
  return `<div class="bsl"><div class="scrim2 on" data-a="cmx"></div><div class="bs open" role="dialog" aria-label="Chat options"><div class="bs-g"><i></i></div><div class="bs-h"><b>${E(b.title)}</b><button class="dn ic-only" data-a="cmx" aria-label="Close" title="Close">${I.x}</button></div><div class="bs-body"${m.busy ? ' aria-busy="true"' : ''}>${err}${b.html}</div></div></div>`;
}

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function makeChatMenuClick(h: Host): (e: MouseEvent) => void {
  const { u, render } = h;
  const here = (): string => h.ctx().id ?? '';

  const open = async (): Promise<void> => {
    const m: MenuUi = { at: here(), facts: null, step: '', text: '', err: '', busy: false };
    u.menu = m;
    render();
    try {
      m.facts = factsOf(await h.ctx().data.get('chatmenu.chat', { threadId: m.at.split(':')[1] ?? '' }), h.D.people);
      if (!m.facts.threadId) m.err = 'This chat could not be read.';
      if (!m.facts.threadId) m.facts = null;
    } catch (e) {
      m.err = words(e);
    }
    render();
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
      if (k === 'rename' && shown) h.D.thread = { ...shown, thread: { ...shown.thread, n: value } };
    } catch (e) {
      m.err = words(e);
    }
    m.busy = false;
    render();
  };

  const close = (): void => {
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
      u.menu = null;
    } catch (e) {
      m.err = words(e);
      m.busy = false;
    }
    render();
  };

  return (e: MouseEvent): void => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    if (!b || !h.el.contains(b)) return;
    const a = b.dataset['a'];
    if (a === 'chatmenu') return void open();
    const m = u.menu;
    if (!m) return;
    const step = m.step === 'done' ? '' : m.step;
    if (a === 'cmx') return close();
    if (a === 'cmundo') return void undo(m);
    if (a === 'cmyes' && step) return void run(m, step);
    if (a === 'cmwho' && step) return void run(m, step, b.dataset['id'] ?? '');
    if (a === 'cmsave' && m.text.trim()) return void run(m, 'rename', m.text.trim());
    if (a === 'cmact' && m.facts) {
      const k = b.dataset['k'] as ChatAct;
      m.err = '';
      if (k !== 'rename' && !askFor(k, m.facts) && !pickFor(k, m.facts)) return void run(m, k);
      m.step = k;
      m.text = m.facts.name;
      render();
    }
  };
}
