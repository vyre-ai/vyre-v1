// "Write a new mail" on the phone: one card at the top of Mail, sent the way the computer sends it (../mail/new-mail.ts).
import { DID_NOT_SEND, NO_MAILBOX, addresses, newMailInput, notReady, sameMail } from '../mail/new-mail.ts';
import type { NewMail } from '../mail/new-mail.ts';
import { newKey } from '../forum/outbox.ts';
import { esc as E } from '../esc.ts';
import type { Host } from './click.ts';
import type { MailUi } from './mail.ts';

export interface Writing extends NewMail {
  note: string;
  sending?: boolean;
  /** What the server said once it took it; the card is then only this line. */
  done?: string;
  /** The key of the last try, and the words it was for. */
  tried?: { words: string; key: string };
}

export function startNew(u: MailUi): void {
  if (!u.write || u.write.done) u.write = { addr: '', subj: '', body: '', note: '' };
}

export function dropNew(u: MailUi): void {
  delete u.write;
}

/** Keeps what was typed in one of the card's fields. False when the field is not the card's. */
export function typedNew(u: MailUi, field: string | undefined, value: string): boolean {
  const key = field === 'nm-to' ? 'addr' : field === 'nm-subj' ? 'subj' : field === 'nm-body' ? 'body' : null;
  if (key && u.write) u.write[key] = value;
  return key !== null;
}

export function newCard(w: Writing | undefined): string {
  if (!w) return '';
  if (w.done) return `<div class="mdraft"><p>${E(w.done)}</p><div class="mbt"><button data-a="mnew-drop">Close</button></div></div>`;
  return `<div class="mdraft mnew"><div class="lab">New mail</div>
    <div class="fld"><input data-in="nm-to" value="${E(w.addr)}" placeholder="To" aria-label="To" inputmode="email" autocapitalize="off" autocomplete="off"></div>
    <div class="fld"><input data-in="nm-subj" value="${E(w.subj)}" placeholder="Subject" aria-label="Subject" autocomplete="off"></div>
    <textarea data-in="nm-body" rows="6" placeholder="Message" aria-label="The message">${E(w.body)}</textarea>
    ${w.note ? `<p class="grey sm">${E(w.note)}</p>` : ''}
    <div class="mbt"><button class="go" data-a="mnew-send">${w.sending ? 'Sending' : 'Send'}</button><button data-a="mnew-drop">Discard</button></div></div>`;
}

export async function sendNew(h: Host): Promise<void> {
  const { u, render } = h;
  const w = u.mail.write;
  if (!w || w.sending) return;
  const stop = (why: string): void => { w.sending = false; w.note = why; render(); };
  const why = notReady(w);
  if (why) return stop(why);
  w.sending = true;
  w.note = '';
  render();
  try {
    const box = (await h.ctx().data.get('phone.mailMine', {})) as { mailboxId: string } | null;
    if (!box) return stop(NO_MAILBOX);
    const words = sameMail(w);
    if (w.tried?.words !== words) w.tried = { words, key: newKey() };
    const r = (await h.ctx().data.act('phone.mailSend', newMailInput(w, box.mailboxId, w.tried.key))) as { status?: string; note?: string } | null;
    const to = addresses(w.addr).join(', ');
    w.sending = false;
    w.done = r?.status === 'held' ? `Held for approval. Nothing was sent to ${to} yet.` : r?.status === 'suppressed' ? `Not sent. ${r.note ?? 'A rule stopped it.'}` : `${r?.status === 'queued' ? 'Sending' : 'Sent'} to ${to}.`;
    render();
  } catch (e) {
    stop((e as { sentence?: string }).sentence ?? DID_NOT_SEND);
  }
}
