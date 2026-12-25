import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewChatMenu, makeChatMenuClick } from './chatmenu.ts';
import { viewThread } from './threads.ts';
import type { Host } from './click.ts';
import type { Thread } from './types.ts';

const thread: Thread = { project: { id: 'g1', n: 'Launch' }, thread: { id: 'th1', n: 'Plan', who: [], line: '', at: '', st: 'active', q: '', asks: [], live: null, only: null }, messages: [] };

/** A phone on a chat, with a product that answers `row` and records what it was asked. */
function phone(row: Record<string, unknown>, fail = '', answers: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const opened: string[] = [];
  const data = {
    get: async (name: string) => answers[name] ?? ({ threadId: 'th1', kind: 'chat', title: 'Plan', members: [{ kind: 'person', id: 'usr_me' }], ...row }),
    act: async (name: string, input: unknown) => {
      calls.push(name + ' ' + JSON.stringify(input));
      if (fail) throw new Error(fail);
      return name === 'chatmenu.newChannel' ? { threadId: 'th_new' } : { ok: true };
    },
  };
  const u = { menu: null, draft: '' } as unknown as Host['u'];
  const D = { thread: structuredClone(thread), people: { me: 'usr_me', names: { usr_me: 'Me', usr_sam: 'Sam' } } } as unknown as Host['D'];
  const ctx = { id: 'g1:th1', data, onOpen: (o: { kind: string }) => opened.push(o.kind) };
  const h = { el: { contains: () => true, querySelector: () => null }, ctx: () => ctx, D, u, render: () => {}, view: () => 'thread' } as unknown as Host;
  const click = makeChatMenuClick(h);
  const press = async (a: string, more: Record<string, string> = {}) => {
    click({ target: { closest: () => ({ dataset: { a, ...more } }) } } as unknown as MouseEvent);
    for (let i = 0; i < 6; i++) await null;
  };
  return { press, calls, opened, D, u, html: () => viewChatMenu(u.menu, 'g1:th1') };
}

test('a chat has its own menu button', () => {
  assert.match(viewThread(thread, {}, ''), /data-a="chatmenu"[^>]*aria-label="Chat options"/);
});

test('delete asks first, then deletes, and can be undone', async () => {
  const p = phone({});
  await p.press('chatmenu');
  assert.match(p.html(), /Delete chat/);
  await p.press('cmact', { k: 'delete' });
  assert.match(p.html(), /Delete this chat\?/);
  assert.deepEqual(p.calls, []);
  await p.press('cmyes');
  assert.deepEqual(p.calls, ['chatmenu.delete {"threadId":"th1"}']);
  assert.match(p.html(), /Chat deleted\./);
  await p.press('cmundo');
  assert.equal(p.calls[1], 'chatmenu.restore {"threadId":"th1"}');
  assert.equal(p.html(), '');
  assert.deepEqual(p.opened, []);
});

test('closing after a delete leaves the chat', async () => {
  const p = phone({});
  await p.press('chatmenu');
  await p.press('cmact', { k: 'delete' });
  await p.press('cmyes');
  await p.press('cmx');
  assert.deepEqual(p.opened, ['back']);
});

test('rename sends the new name and the screen shows it', async () => {
  const p = phone({});
  await p.press('chatmenu');
  await p.press('cmact', { k: 'rename' });
  assert.match(p.html(), /data-in="cmname" value="Plan"/);
  p.u.menu!.text = '  Next week  ';
  await p.press('cmsave');
  assert.deepEqual(p.calls, ['chatmenu.rename {"threadId":"th1","title":"Next week"}']);
  assert.equal(p.D.thread!.thread.n, 'Next week');
});

test('adding a person picks from the people who are not in it', async () => {
  const p = phone({});
  await p.press('chatmenu');
  await p.press('cmact', { k: 'add' });
  assert.match(p.html(), /Sam/);
  await p.press('cmwho', { id: 'usr_sam' });
  assert.deepEqual(p.calls, ['chatmenu.add {"threadId":"th1","personId":"usr_sam"}']);
});

test('a refusal is shown in its own words and nothing closes', async () => {
  const p = phone({}, 'Only the owner removes other people.');
  await p.press('chatmenu');
  await p.press('cmact', { k: 'archive' });
  assert.match(p.html(), /Only the owner removes other people\./);
  await p.press('cmx');
  assert.deepEqual(p.opened, []);
});

test('a chat name is only text on the sheet', async () => {
  const p = phone({ title: '<img src=x>' });
  await p.press('chatmenu');
  assert.doesNotMatch(p.html(), /<img/);
});

test('the title is a button only for who may rename', () => {
  assert.match(viewThread(thread, {}, '', undefined, true), /<button[^>]*data-a="retitle"/);
  assert.doesNotMatch(viewThread(thread, {}, ''), /data-a="retitle"/);
});

test('pressing the title opens the name ready to change, and putting the sheet away saves once', async () => {
  const p = phone({});
  await p.press('retitle');
  assert.match(p.html(), /data-in="cmname" value="Plan"/);
  assert.match(p.html(), /Delete chat/);
  p.u.menu!.text = '  Next week  ';
  await p.press('cmx');
  assert.deepEqual(p.calls, ['chatmenu.rename {"threadId":"th1","title":"Next week"}']);
  assert.equal(p.D.thread!.thread.n, 'Next week');
  assert.equal(p.html(), '');
});

test('an unchanged name is not sent', async () => {
  const p = phone({});
  await p.press('retitle');
  await p.press('cmx');
  assert.deepEqual(p.calls, []);
});

const channels = { channels: [{ channelId: 'ch1', mainThreadId: 'th_general', name: 'general', visibility: 'public', members: [] }] };

test('make or join a channel stays on the sheet: joining opens its chat', async () => {
  const p = phone({}, '', { 'chatmenu.channels': channels });
  await p.press('chatmenu');
  await p.press('cmjoin');
  assert.match(p.html(), /data-a="cmchan" data-id="ch1"/);
  await p.press('cmchan', { id: 'ch1' });
  assert.deepEqual(p.calls, ['chatmenu.join {"channelId":"ch1"}']);
  assert.deepEqual(p.opened, ['chat']);
  assert.equal(p.html(), '');
});

test('a new channel on the phone: its name, who can join, and it opens', async () => {
  const p = phone({}, '', { 'chatmenu.channels': channels });
  await p.press('chatmenu');
  await p.press('cmjoin');
  await p.press('cmnew');
  assert.match(p.html(), /Only the people you add can see it/);
  p.u.menu!.text = 'Rivera Intake';
  await p.press('cmvis', { k: 'invite' });
  assert.match(p.html(), /value="Rivera Intake"/);
  await p.press('cmcreate');
  assert.match(p.calls[0]!, /^chatmenu\.newChannel \{"name":"rivera-intake","visibility":"invite","idempotencyKey":/);
  assert.deepEqual(p.opened, ['chat']);
});

test('on the phone a guest has no channel line, and only who may make one is offered it', async () => {
  const guest = phone({}, '', { 'chatmenu.me': { roles: ['guest'] } });
  await guest.press('chatmenu');
  assert.doesNotMatch(guest.html(), /cmjoin/);
  const member = phone({}, '', { 'chatmenu.me': { roles: ['member'], permissions: [] }, 'chatmenu.channels': channels });
  await member.press('chatmenu');
  await member.press('cmjoin');
  assert.doesNotMatch(member.html(), /cmnew/);
});
