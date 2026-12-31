// The phone's mail row says what the server said: who it goes to, held, changed, Sending and only then Sent, Undo.
import assert from 'node:assert/strict';
import test from 'node:test';
import { maps } from './live.ts';
import { mailLeave, mailSend, mailUnsend } from './mail-send.ts';
import { viewMail, type MailUi } from './mail.ts';
import { sendNew, startNew, typedNew } from './new-mail.ts';
import type { Host } from './click.ts';
import type { Mail, MailNeed } from './types.ts';

const need = (over: Partial<MailNeed> = {}): MailNeed => ({ id: 'r1', who: 'Dana Kim', org: '', subj: 'Re: Seats', wait: '1 h', sum: 'Seats', why: 'A reply is drafted for you', thread: [], draft: 'Thirty days.', send: { draftId: 'msg_1', stamp: 'st_1', text: 'Thirty days.', head: { to: ['dana@example.test'], cc: ['law@example.test'], bcc: ['file@firm.test'], files: [] } }, ...over });
const box = (n: MailNeed, over: Partial<Mail> = {}): Mail => ({ channel: 'mail', arrived: 1, answered: 0, filed: 0, needs: [n], answers: [], lead: '', partial: true, account: '', ...over });
const flat = (h: string): string => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

function world(first: Mail, answers: Record<string, () => unknown>) {
  const u = { mail: { channel: 'mail', open: 'r1', aopen: '', more: false, live: {}, out: {}, filter: '' } as MailUi };
  const D = { mail: first };
  const timers: Array<() => void> = [];
  const calls: Array<{ name: string; input: Record<string, unknown> }> = [];
  const run = async (name: string, input: unknown): Promise<unknown> => { calls.push({ name, input: input as Record<string, unknown> }); return answers[name]?.(); };
  const ctx = { onAction() {}, later: (_ms: number, fn: () => void) => (timers.push(fn), () => undefined), data: { get: run, act: run } };
  const h = { u, D, render() {}, ctx: () => ctx } as unknown as Host;
  const tick = async (): Promise<void> => { for (const f of timers.splice(0)) f(); await new Promise((r) => setImmediate(r)); };
  return { h, u, D, calls, tick, html: (): string => flat(viewMail(D.mail, u.mail)) };
}

test('the draft shows everybody who gets it, and an agent nobody named is "Your agent"', () => {
  const w = world(box(need()), {});
  assert.match(w.html(), /To dana@example\.test\. Copy to law@example\.test\. Blind copy to file@firm\.test\./);
  assert.match(w.html(), /Your agent drafted a reply/);
  assert.doesNotMatch(w.html(), /Mira/);
});

test('a held text says it was held and by what, offers no draft to drop, and Drop it asks the server for nothing', () => {
  const w = world(box(need({ draft: '', send: {}, held: { rule: 'Nobody on the Do not contact list is texted.', because: 'Dana Kim is on the Do not contact list.' } })), {});
  assert.match(w.html(), /Held, and nothing was sent\. Your rule stopped it: Nobody on the Do not contact list is texted\. Dana Kim is on the Do not contact list\./);
  assert.doesNotMatch(w.html(), /drafted a reply|could not be opened/);
  mailLeave(w.h, 'r1');
  assert.equal(w.calls.length, 0);
  assert.match(w.html(), /Dropped\. Nothing was sent to Dana Kim\./);
});

test('a draft changed since it was read is read again and shown, and nothing is called sent', async () => {
  const w = world(box(need()), {
    'phone.mailSend': () => { throw Object.assign(new Error('x'), { sentence: 'This draft changed since you read it. Nothing was sent.', reason: 'draft_changed' }); },
    'phone.mail': () => box(need({ draft: 'Ninety days.' })),
  });
  await mailSend(w.h, {}, 'r1');
  assert.match(w.html(), /This draft changed since you read it\. Nothing was sent\./);
  assert.match(w.html(), /Ninety days\./);
  assert.doesNotMatch(w.html(), /Sending to|Sent to|This did not send/);
});

test('a queued message is Sending, with Undo, until the provider has taken it', async () => {
  let status = 'queued';
  const w = world(box(need()), { 'phone.mailSend': () => ({ status: 'queued', messageId: 'msg_1', holdUntil: 5 }), 'phone.mailState': () => ({ status }) });
  await mailSend(w.h, {}, 'r1');
  assert.match(w.html(), /Sending to Dana Kim\. Undo/);
  await w.tick();
  assert.doesNotMatch(w.html(), /Sent to/);
  status = 'sent';
  await w.tick();
  assert.match(w.html(), /Sent to Dana Kim: Re: Seats\./);
});

test('Undo brings the draft back as it is stored now, and Send is a new send', async () => {
  const w = world(box(need()), {
    'phone.mailSend': () => ({ status: 'queued', messageId: 'msg_1', holdUntil: 5 }),
    'phone.mailUnsend': () => ({ ok: true }),
    'phone.mail': () => box(need({ send: { draftId: 'msg_1', stamp: 'st_back' } })),
  });
  await mailSend(w.h, {}, 'r1');
  await mailUnsend(w.h, {}, 'r1');
  assert.match(w.html(), /Thirty days\./);
  await mailSend(w.h, {}, 'r1');
  const [a, b] = w.calls.filter((c) => c.name === 'phone.mailSend').map((c) => c.input);
  assert.notEqual(a!['key'], b!['key']);
  assert.equal((b!['send'] as { stamp: string }).stamp, 'st_back');
});

test('an Undo the server refuses keeps the line, says why, and offers no Undo', async () => {
  const w = world(box(need()), {
    'phone.mailSend': () => ({ status: 'queued', messageId: 'msg_1', holdUntil: 5 }),
    'phone.mailUnsend': () => { throw Object.assign(new Error('x'), { sentence: 'It has already gone out.' }); },
  });
  await mailSend(w.h, {}, 'r1');
  await mailUnsend(w.h, {}, 'r1');
  assert.match(w.html(), /Sending to Dana Kim\. It has already gone out\./);
  assert.doesNotMatch(w.html(), /Undo/);
});

test('the list from the server keeps what is held, says it is only what needs you, and Undo goes to mail.send_cancel', async () => {
  const rows = { rows: [{ id: 'r1', contactId: 'c1', displayName: 'Dana Kim', address: '+100', dnd: true }] };
  const texts = (await maps.get!['phone.texts']!.out!(rows, {}, undefined, async () => ({}))) as Mail;
  assert.equal(texts.needs[0]!.held!.because, 'Dana Kim is on the Do not contact list.');
  assert.equal(texts.partial, true);
  assert.equal(maps.act!['phone.mailUnsend']!.cap, 'mail.send_cancel');
});

test('a mail written by hand goes from my own mailbox to the addresses typed; without one nothing is sent and the words stay', async () => {
  let mine: { mailboxId: string } | null = null;
  const sent: unknown[] = [];
  const w = world(box(need()), { 'phone.mailMine': () => mine, 'phone.mailSend': () => { sent.push(1); return { status: 'queued' }; } });
  startNew(w.h.u.mail);
  await sendNew(w.h);
  assert.match(w.html(), /Write the address it goes to\./);
  typedNew(w.h.u.mail, 'nm-to', 'lee@north.example');
  typedNew(w.h.u.mail, 'nm-body', 'See you then.');
  await sendNew(w.h);
  assert.match(w.html(), /No mailbox of yours is connected/);
  assert.match(w.html(), /See you then\./);
  assert.equal(sent.length, 0);
  mine = { mailboxId: 'mbx_me' };
  await sendNew(w.h);
  assert.match(w.html(), /Sending to lee@north\.example\./);
  assert.equal(sent.length, 1);
});

test('the mail send map takes typed addresses one by one, from the mailbox named', () => {
  const to = maps.act!['phone.mailSend']!.input!({ id: 'c1', to: '', address: 'a@x.example, b@x.example', subject: 'Hi', body: '', key: 'k', send: { mailboxId: 'mbx_me' } }, undefined as never);
  assert.deepEqual(to, { mailboxId: 'mbx_me', to: [{ address: 'a@x.example' }, { address: 'b@x.example' }], subject: 'Hi', idempotencyKey: 'k' });
});
