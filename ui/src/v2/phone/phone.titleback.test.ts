// A chat name half typed under the title is saved when the person leaves the chat with the phone's Back, and the panel does not come back with it.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { closeOwn, withHome } from './tests/phone-kit.ts';

after(closeOwn);

type Win = { __surface: { update(n: { view?: string; id?: string }): void }; __acts: Array<{ name: string; input: { threadId?: string; name?: string; title?: string } }> };
const row = { threadId: 'v3', kind: 'chat', title: 'Plan', members: [{ kind: 'person', id: 'usr_me' }] };

test('Back with a half typed name saves it and closes the panel', async () => {
  const p = await withHome(() => undefined, { 'session.me': { id: 'usr_me', name: 'Ana' }, 'chatmenu.chat': row }, 'thread', 'calls:v3');
  await p.click('[data-a="retitle"]');
  await p.fill('[data-in="cmname"]', 'Plan for June');
  await p.evaluate(() => (window as unknown as Win).__surface.update({ view: 'chats', id: '' }));
  await p.waitForFunction(() => (window as unknown as Win).__acts.some((a) => a.name === 'chatmenu.rename'));
  const sent = await p.evaluate(() => (window as unknown as Win).__acts.filter((a) => a.name === 'chatmenu.rename').map((a) => JSON.stringify(a.input)));
  assert.equal(sent.length, 1);
  assert.match(sent[0] ?? '', /Plan for June/);
  await p.evaluate(() => (window as unknown as Win).__surface.update({ view: 'thread', id: 'calls:v3' }));
  await p.waitForSelector('[data-a="retitle"]');
  assert.equal(await p.locator('.bs').count(), 0, 'the panel stays closed');
});
