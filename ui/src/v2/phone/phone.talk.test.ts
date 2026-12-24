// The screen between a press on Talk to or Message and the chat: it opens the chat, or says why it could not.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openTalk } from './talk.ts';
import type { SurfaceCtx } from '../surface.ts';

function host(id: string, refuse = '') {
  const acts: Array<{ name: string; input: unknown }> = [];
  const opened: unknown[] = [];
  const said: string[] = [];
  let here = true;
  const act = async (name: string, input: unknown): Promise<unknown> => {
    acts.push({ name, input });
    if (refuse) throw Object.assign(new Error('x'), { sentence: refuse });
    return { threadId: 'thr_1' };
  };
  const ctx = { id, now: () => 1, onOpen: (t: unknown) => opened.push(t), data: { act, get: async () => null } } as unknown as SurfaceCtx;
  return { run: () => openTalk({ ctx: () => ctx, still: () => here, failed: (why) => void said.push(why) }), leave: () => (here = false), acts, opened, said };
}

test('an agent opens your main chat with them, a person your chat with them, in place of the opening screen', async () => {
  const agent = host('agent:agt_a');
  await agent.run();
  assert.deepEqual(agent.acts, [{ name: 'phone.chatMain', input: { agentId: 'agt_a' } }]);
  assert.deepEqual(agent.opened, [{ kind: 'chat', id: 'thr_1', swap: true }]);
  const person = host('person:usr_b');
  await person.run();
  assert.deepEqual(person.acts.map((a) => a.name), ['phone.chatStart']);
});

test('a chat that cannot be opened says why, and nothing opens', async () => {
  const w = host('agent:agt_a', 'You can not talk to this agent.');
  await w.run();
  assert.deepEqual(w.said, ['You can not talk to this agent.']);
  assert.equal(w.opened.length, 0);
});

test('a chat that arrives after the person went back does not pull them into it', async () => {
  const w = host('agent:agt_a');
  const going = w.run();
  w.leave();
  await going;
  assert.equal(w.opened.length, 0);
});
