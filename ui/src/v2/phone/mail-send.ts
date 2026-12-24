// Send and Undo on the phone's Mail and Texts: the row says what the server said, and nothing sooner.
import type { Host } from './click.ts';
import type { Mail } from './types.ts';
import { newKey } from '../forum/outbox.ts';

const source = (h: Host): string => (h.u.mail.channel === 'texts' ? 'phone.texts' : 'phone.mail');
const said = (e: unknown): string => (e as { sentence?: string }).sentence ?? '';

/** Read the list again, so a draft that changed or came back is shown as it is stored now. */
async function reread(h: Host): Promise<void> {
  // a read that fails leaves the rows on screen: a Send of an old draft is refused by the server
  const m = (await h.ctx().data.get(source(h), {}).catch(() => null)) as Mail | null;
  if (m) h.D.mail = m;
}

/** A message that waits to leave is "Sending" until the server says the provider took it. */
function watch(h: Host, id: string, messageId: string, wait: number, tries: number): void {
  h.ctx().later(wait, () => {
    const mine = (): boolean => h.u.mail.out[id]?.messageId === messageId && h.u.mail.out[id]?.k === 'sending';
    if (!mine()) return;
    void (async () => {
      let status = '';
      try {
        status = ((await h.ctx().data.get('phone.mailState', { messageId })) as { status?: string } | null)?.status ?? '';
      } catch {
        status = '';
      }
      if (!mine()) return;
      if (status === 'failed' || status === 'bounced') {
        h.u.mail.out[id] = { k: 'failed' };
        h.u.mail.open = id;
      } else if (status && status !== 'queued' && status !== 'draft' && status !== 'cancelled') h.u.mail.out[id] = { k: 'sent', messageId };
      else if (tries > 0) watch(h, id, messageId, 11500, tries - 1);
      h.render();
    })();
  });
}

export async function mailSend(h: Host, undoCancel: Record<string, () => void>, id: string): Promise<void> {
  const { D, u, render } = h;
  const was = u.mail.out[id];
  if (was?.k === 'sending') return;
  const n = D.mail?.needs.find((x) => x.id === id);
  const text = (n?.chan ?? (u.mail.channel === 'texts' ? 'text' : 'mail')) === 'text';
  // one key for each press; only a try again after a failure reuses it
  const key = was?.k === 'failed' && was.key ? was.key : newKey();
  h.ctx().onAction({ type: 'send', id, mail: true });
  u.mail.out[id] = { k: 'sending' };
  render();
  try {
    const r = (await h.ctx().data.act(text ? 'phone.textSend' : 'phone.mailSend', { id, key, to: n?.who ?? '', subject: n?.subj ?? '', body: n?.draft ?? '', channel: text ? 'text' : 'mail', resend: !!n?.stuck, ...(n?.stuck ? { address: n.stuck.found } : {}), send: n?.send })) as { status?: string; note?: string; messageId?: string; holdUntil?: number } | null;
    const k = r?.status === 'held' ? 'held' : r?.status === 'suppressed' ? 'stopped' : r?.status === 'queued' ? 'sending' : 'sent';
    u.mail.out[id] = { k, ...(r?.note ? { note: r.note } : {}), ...(r?.messageId ? { messageId: r.messageId } : {}) };
    // Undo only for what can still be taken back: a message that waits before it leaves (the sample set names no status)
    if ((k === 'sent' && !r?.status) || (k === 'sending' && r?.holdUntil !== undefined)) {
      u.mail.live[id] = true;
      undoCancel[id]?.();
      undoCancel[id] = h.ctx().later(10000, () => {
        u.mail.live[id] = false;
        render();
      });
    }
    if (k === 'sending' && r?.messageId) watch(h, id, r.messageId, 11500, 25);
  } catch (e) {
    u.mail.open = id;
    if ((e as { reason?: string }).reason === 'draft_changed') {
      await reread(h);
      u.mail.out[id] = { k: 'changed', note: said(e) || 'This draft changed since you read it. Nothing was sent.' };
    } else u.mail.out[id] = { k: 'failed', note: said(e), key };
  }
  render();
}

export async function mailUnsend(h: Host, undoCancel: Record<string, () => void>, id: string): Promise<void> {
  const messageId = h.u.mail.out[id]?.messageId;
  undoCancel[id]?.();
  try {
    await h.ctx().data.act('phone.mailUnsend', { id, ...(messageId ? { messageId } : {}) });
  } catch (e) {
    // the product said no: the line stays, with its words, and no Undo
    const now = h.u.mail.out[id];
    if (now) h.u.mail.out[id] = { ...now, note: said(e) || 'It could not be undone.' };
    h.u.mail.live[id] = false;
    h.render();
    return;
  }
  delete h.u.mail.out[id];
  h.u.mail.live[id] = false;
  h.u.mail.open = id;
  await reread(h);
  h.render();
}

export function mailLeave(h: Host, id: string): void {
  const n = h.D.mail?.needs.find((x) => x.id === id);
  // a held message has no draft on the server to drop: nothing was made, so only the row is put away
  if (n?.held) {
    h.u.mail.out[id] = { k: 'dropped' };
    h.render();
    return;
  }
  void h.ctx().data.act('phone.mailLeave', { id, send: n?.send });
}
