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

// every kind of chat the menu is opened on, old shared rooms too: what they held stays readable
const ROWS: Record<string, unknown>[] = [
  {},
  { members: [{ kind: "person", id: "usr_me" }, { kind: "person", id: "usr_sam" }] },
  { kind: "channel", channelId: "ch1", mayManage: true, members: [{ kind: "person", id: "usr_me" }, { kind: "person", id: "usr_sam" }] },
  { kind: "channel", channelId: "ch1", mayManage: true, members: [] },
  { kind: "channel", channelId: "ch1", mayManage: false },
];
const seen = (html: string): string => html.replace(/<[^>]*>/g, (tag) => " " + [...tag.matchAll(/(?:aria-label|placeholder|title)="([^"]*)"/g)].map((x) => x[1]).join(" ") + " ");
const listed = (html: string, a: string, attr: string): string[] => [...html.matchAll(new RegExp(`data-a="${a}" data-${attr}="([^"]*)"`, "g"))].map((x) => x[1]!);

test("no chat menu says channel anywhere on the phone, on any kind of chat or any step", async () => {
  for (const row of ROWS) {
    const words: string[] = [];
    for (const way of ["chatmenu", "retitle"]) {
      const first = phone({ title: "general", ...row });
      await first.press(way);
      words.push(seen(first.html()));
      for (const k of listed(first.html(), "cmact", "k")) {
        const p = phone({ title: "general", ...row });
        await p.press(way);
        await p.press("cmact", { k });
        words.push(seen(p.html()));
        const who = listed(p.html(), "cmwho", "id")[0];
        if (p.html().includes('data-a="cmyes"')) await p.press("cmyes");
        else if (who) await p.press("cmwho", { id: who });
        words.push(seen(p.html()));
      }
    }
    assert.doesNotMatch(words.join("\n"), /channel/i, JSON.stringify(row));
  }
});

test('after somebody is taken out of an open project, one press limits it to added people', async () => {
  const p = phone({ kind: 'channel', channelId: 'ch1', mayManage: true, members: [{ kind: 'person', id: 'usr_me' }, { kind: 'person', id: 'usr_sam' }], project: { id: 'prj_1', members: ['usr_me', 'usr_sam'], mayAdd: true, recordId: 'rec_1', open: true } });
  await p.press('chatmenu');
  await p.press('cmact', { k: 'remove' });
  await p.press('cmwho', { id: 'usr_sam' });
  assert.match(p.html(), /They can still open the project, but not its chat\./);
  await p.press('cmthen');
  assert.equal(p.calls[1], 'chatmenu.limitProject {"resource":{"type":"record","id":"rec_1"},"audience":"added"}');
  assert.match(p.html(), /Only added people can open it now\./);
  assert.doesNotMatch(p.html(), /data-a="cmthen"/);
});

test('the panel behind the title lists who is in the chat and its files, under the name', async () => {
  const p = phone({ members: [{ kind: 'person', id: 'usr_me' }, { kind: 'person', id: 'usr_sam' }], agents: [{ agentId: 'agt_mira' }] });
  await p.press('retitle');
  const about = { people: { me: 'usr_me', names: { usr_sam: 'Sam', agt_mira: 'Mira' } }, messages: [{ k: 'm' as const, by: 'agt_mira', at: '', t: '', files: [{ id: 'f1', name: '<b>.html', meta: '' }] }] };
  const html = viewChatMenu(p.u.menu, 'g1:th1', about);
  assert.match(html, /class="pname"><input data-in="cmname" value="Plan"/);
  assert.match(html, /Sam[\s\S]*Mira/);
  assert.match(html, /data-a="msgfile" data-id="f1"[\s\S]*&lt;b&gt;\.html/);
  assert.match(html, /data-a="cmx" aria-label="Close"/);
});

const inProject = (files: Record<string, unknown>) => ({ project: { id: 'g1', members: ['usr_me'], mayAdd: false, files } });

test('the panel says who can open a project\'s files, and whoever manages it closes them there', async () => {
  const p = phone(inProject({ recordId: 'rec_1', limited: false, mayLimit: true }));
  await p.press('retitle');
  assert.match(p.html(), /Everyone in the company can open its files\./);
  await p.press('cmfiles');
  assert.deepEqual(p.calls, ['chatmenu.limitProject {"resource":{"type":"record","id":"rec_1"},"audience":"added"}']);
  assert.match(p.html(), /Only added people can open its files\./);
  assert.doesNotMatch(p.html(), /data-a="cmfiles"/);
});

test('someone who does not manage the project reads the line and has no button, and a chat of no project says nothing', async () => {
  const p = phone(inProject({ recordId: 'rec_1', limited: false, mayLimit: false }));
  await p.press('retitle');
  assert.match(p.html(), /Everyone in the company can open its files\./);
  assert.doesNotMatch(p.html(), /data-a="cmfiles"/);
  const q = phone({});
  await q.press('retitle');
  assert.doesNotMatch(q.html(), /can open its files/);
});

test("your one chat with an agent has no Rename in its menu, and a thread of it has", async () => {
  const offered = async (of: { agent: string; back?: string }) => {
    const p = phone({});
    p.D.thread!.of = of;
    await p.press("chatmenu");
    return /data-k="rename"/.test(p.html());
  };
  assert.equal(await offered({ agent: "agt_zed" }), false);
  assert.equal(await offered({ agent: "agt_zed", back: "m1" }), true);
});

test("pressing Chrome and terminal puts the menu away", async () => {
  const p = phone({});
  await p.press("chatmenu");
  assert.ok(p.u.menu);
  await p.press("chromeopen", { id: "g1" });
  assert.equal(p.u.menu, null);
});
