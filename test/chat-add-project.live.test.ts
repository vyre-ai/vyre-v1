// 'Add people' in a project's chat adds the person to the project, on a real server, so they can open the chat and write in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from './member-key-kit.ts';
import { world } from './guest-channel-kit.ts';
import { actsFor, callFor, factsOf, pickFor } from '../ui/src/v2/chatmenu/chatmenu.ts';
import { chatMenuMaps } from '../ui/src/v2/chatmenu/live.ts';
import type { LiveClient } from '../ui/src/v2/provider/types.ts';

test('the menu of a project chat adds a person to the project, and only for someone who manages it', async () => {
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
    const menu = async (token: string, me: string) => {
      const row = await chatMenuMaps.get!['chatmenu.chat']!.out!(await as(token).call('threads.get' as never, { threadId } as never), {}, undefined, undefined, as(token));
      return factsOf(row, { me, names: { [me]: 'Me', [w.maya.personId]: 'Maya' } });
    };

    const owner = await menu(w.d.token, 'usr_olivia');
    assert.ok(actsFor(owner).some((a) => a.label === 'Add people'));
    assert.deepEqual(pickFor('add', owner)!.list.map((p) => p.name), ['Maya']);
    const call = callFor('add', owner, w.maya.personId);
    const map = chatMenuMaps.act!['chatmenu.' + call.act]!;
    await as(w.d.token).call(map.cap as never, (map.input ? map.input(call.input) : call.input) as never);

    const members = (await w.o('projects.members.list', { projectId })).members.map((m: { principal: string }) => m.principal);
    assert.ok(members.includes(w.maya.personId));
    // Home lists the projects a person is in with this same question
    const home = await api(w.d, w.maya.token, 'projects.list', { mine: true });
    assert.ok(home.data.projects.some((p: { projectId: string }) => p.projectId === projectId));
    const post = await api(w.d, w.maya.token, 'chat.post', { threadId, body: 'hi', idempotencyKey: 'p' });
    assert.equal(post.status, 200);

    const hers = await menu(w.maya.token, w.maya.personId);
    assert.ok(!actsFor(hers).some((a) => a.label === 'Add people'));
  } finally {
    await w.stop();
  }
});
