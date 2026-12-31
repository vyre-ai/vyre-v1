// What the menu offers depends on what this person may do: a member who may not manage a channel is not shown Rename or Archive.
import test from 'node:test';
import assert from 'node:assert/strict';
import { actsFor, callFor, factsOf } from './chatmenu.ts';
import { chatMenuMaps } from './live.ts';
import type { LiveClient } from '../provider/types.ts';

const who = { me: 'usr_me', names: { usr_me: 'Me', usr_sam: 'Sam' } };
const thread = { threadId: 'th1', kind: 'channel', channelId: 'chn1', title: 'intake', members: [{ kind: 'person', id: 'usr_me' }, { kind: 'person', id: 'usr_sam' }] };

async function offered(channel: Record<string, unknown>): Promise<string[]> {
  const client = { call: async () => ({ channel }) } as unknown as LiveClient;
  const row = await chatMenuMaps.get!['chatmenu.chat']!.out!({ thread }, {}, undefined, undefined, client);
  return actsFor(factsOf(row, who)).map((a) => a.label);
}

test('a person who may manage the channel is offered everything', async () => {
  assert.ok((await offered({ mayManage: true })).includes('Rename'));
});

test('a member who may not is offered only to leave', async () => {
  assert.deepEqual(await offered({ mayManage: false }), ['Mute', 'Leave']);
});

test('a channel that does not say is not offered for managing', async () => {
  assert.deepEqual(await offered({}), ['Mute', 'Leave']);
});

const sideChat = { threadId: 'th2', kind: 'chat', title: 'side', projectId: 'prj1', members: [{ kind: 'person', id: 'usr_me' }] };

async function factsFor(row: Record<string, unknown>, level: string) {
  const client = { call: async (cap: string) => (cap === 'access.reach' ? { items: [{ level }] } : { members: [{ principal: 'usr_me' }] }) } as unknown as LiveClient;
  return factsOf(await chatMenuMaps.get!['chatmenu.chat']!.out!({ thread: row }, {}, undefined, undefined, client), who);
}

test('a side chat of a project adds to the project, for someone who manages it', async () => {
  const f = await factsFor({ ...sideChat, reach: 'project' }, 'manage');
  assert.equal(callFor('add', f, 'usr_sam').act, 'addProject');
});

test('someone who does not manage the project is not offered Add people there', async () => {
  const f = await factsFor({ ...sideChat, reach: 'project' }, 'edit');
  assert.ok(!actsFor(f).some((a) => a.k === 'add'));
});

test('a side chat kept to named people adds to the chat only', async () => {
  const f = await factsFor({ ...sideChat, reach: 'people' }, 'manage');
  assert.equal(callFor('add', f, 'usr_sam').act, 'add');
});

test('a manager is offered Rename project with the name the project record has', async () => {
  const client = { call: async (cap: string) => (cap === 'access.reach' ? { items: [{ level: 'manage' }] } : cap === 'projects.get' ? { project: { projectId: 'prj1', recordId: 'rec1', title: 'Harbour' } } : { members: [] }) } as unknown as LiveClient;
  const f = factsOf(await chatMenuMaps.get!['chatmenu.chat']!.out!({ thread: { ...sideChat, reach: 'project' } }, {}, undefined, undefined, client), who);
  assert.equal(f.project?.name, 'Harbour');
  assert.ok(actsFor(f).some((a) => a.label === 'Rename project'));
});

test('a manager is told whether the whole company can open the project, and who leads it', async () => {
  const room = { thread: { ...thread, title: 'Harbour' } };
  const of = async (audience: string) => {
    const client = { call: async (cap: string) => (cap === 'projects.for_channel' ? { projectId: 'prj1' } : cap === 'access.reach' ? { items: [{ level: 'manage' }] } : cap === 'projects.get' ? { project: { recordId: 'rec1', title: 'Harbour' } } : cap === 'access.shares_of' ? { audience } : cap === 'channels.get' ? { channel: { mayManage: true } } : { members: [{ principal: 'usr_me', role: 'member' }, { principal: 'usr_sam', role: 'lead' }] }) } as unknown as LiveClient;
    return factsOf(await chatMenuMaps.get!['chatmenu.chat']!.out!(room, {}, undefined, undefined, client), who);
  };
  assert.equal((await of('space')).project?.open, true);
  assert.equal((await of('space')).project?.lead, 'usr_sam');
  assert.equal((await of('added')).project?.open, undefined);
});

async function mutedNow(mutes: unknown[]) {
  const client = { call: async (cap: string) => (cap === 'notifications.mute.list' ? { mutes } : {}) } as unknown as LiveClient;
  return factsOf(await chatMenuMaps.get!['chatmenu.chat']!.out!({ thread: sideChat }, {}, undefined, undefined, client), who).muted;
}

test('a chat I muted is known to be muted, another one is not', async () => {
  assert.equal(await mutedNow([{ target: { kind: 'thread', id: 'th2' }, until: 1 }]), true);
  assert.equal(await mutedNow([{ target: { kind: 'thread', id: 'other' }, until: 1 }]), false);
});
