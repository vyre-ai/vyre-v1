// 'Add people' in a project's chat adds a person or an agent to the project, on a real server: the person can open the chat and write in it, the agent sits in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from './member-key-kit.ts';
import { world } from './guest-channel-kit.ts';
import { actsFor, callFor, factsOf, pickFor } from '../ui/src/v2/chatmenu/chatmenu.ts';
import { chatMenuMaps } from '../ui/src/v2/chatmenu/live.ts';
import type { LiveClient } from '../ui/src/v2/provider/types.ts';

test('the menu of a project chat adds a person or an agent to the project, and only for someone who manages it', async () => {
  const w = await world();
  try {
    const { projectId } = await w.o('projects.create', { type: 'project', title: 'Plan', idempotencyKey: 'a' });
    const { channelId } = (await w.o('projects.get', { projectId })).project;
    const threadId = (await w.o('channels.get', { channelId })).channel.mainThreadId;
    const as = (token: string): LiveClient =>
      ({
        call: async (cap: string, input: unknown) => {
          const r = await api(w.d, token, cap, input);
          if (r.status !== 200) throw new Error(cap + ' ' + r.status);
          return r.data;
        },
      }) as unknown as LiveClient;
    const { agentId } = (await w.o('agents.create', { name: 'Tally', role: 'You keep books.' })).agent as { agentId: string };
    const menu = async (token: string, me: string) => {
      const row = await chatMenuMaps.get!['chatmenu.chat']!.out!(await as(token).call('threads.get' as never, { threadId } as never), {}, undefined, undefined, as(token));
      return factsOf(row, { me, names: { [me]: 'Me', [w.maya.personId]: 'Maya', [agentId]: 'Tally' } });
    };

    const owner = await menu(w.d.token, 'usr_olivia');
    assert.ok(actsFor(owner).some((a) => a.label === 'Add people and agents'));
    assert.deepEqual(pickFor('add', owner)!.list.map((p) => p.label), ['Maya', 'Tally']);
    for (const who of [w.maya.personId, agentId]) {
      const call = callFor('add', owner, who);
      const map = chatMenuMaps.act!['chatmenu.' + call.act]!;
      await as(w.d.token).call(map.cap as never, (map.input ? map.input(call.input) : call.input) as never);
    }

    const members = (await w.o('projects.members.list', { projectId })).members.map((m: { principal: string }) => m.principal);
    assert.ok(members.includes(w.maya.personId) && members.includes(agentId));
    assert.ok(JSON.stringify((await w.o('channels.get', { channelId })).channel).includes(agentId), 'the agent sits in the chat');
    assert.deepEqual(actsFor(await menu(w.d.token, 'usr_olivia')).filter((a) => a.k === 'add'), [], 'nobody is left to add');
    // Home lists the projects a person is in with this same question
    const home = await api(w.d, w.maya.token, 'projects.list', { mine: true });
    assert.ok(home.data.projects.some((p: { projectId: string }) => p.projectId === projectId));
    const post = await api(w.d, w.maya.token, 'chat.post', { threadId, body: 'hi', idempotencyKey: 'p' });
    assert.equal(post.status, 200);

    const hers = await menu(w.maya.token, w.maya.personId);
    assert.ok(!actsFor(hers).some((a) => a.label === 'Add people and agents'));
  } finally {
    await w.stop();
  }
});
