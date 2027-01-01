import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actsFor, askFor, callFor, doneFor, factsOf, pickFor, type ChatFacts } from './chatmenu.ts';

const names = { usr_me: 'Me', usr_sam: 'Sam', usr_ari: 'Ari', agt_kit: 'Kit' };
const row = (more: Record<string, unknown> = {}) => ({ threadId: 'th1', kind: 'chat', title: 'Launch', members: [{ kind: 'person', id: 'usr_me' }], ...more });
const facts = (more: Record<string, unknown> = {}): ChatFacts => factsOf(row(more), { me: 'usr_me', names });
const withSam = { members: [{ kind: 'person', id: 'usr_me' }, { kind: 'person', id: 'usr_sam' }] };
const channel = { kind: 'channel', channelId: 'ch1', title: 'intake', ...withSam };

test('a chat only I am in can be deleted, never left', () => {
  assert.deepEqual(actsFor(facts()).map((a) => a.label), ['Rename', 'Add people', 'Mute', 'Make this an agent', 'Archive', 'Delete chat']);
});

test('a chat with other people can be left, never deleted', () => {
  assert.deepEqual(actsFor(facts(withSam)).map((a) => a.label), ['Rename', 'Add people', 'Remove people', 'Mute', 'Make this an agent', 'Archive', 'Leave chat']);
});

test('a channel I am in, and one I am not in', () => {
  assert.deepEqual(actsFor(facts(channel)).map((a) => a.label), ['Rename', 'Add people', 'Remove people', 'Mute', 'Leave', 'Archive']);
  assert.deepEqual(actsFor(facts({ ...channel, members: [{ kind: 'person', id: 'usr_sam' }] })).map((a) => a.label), ['Join']);
});

test('the people offered to add are the ones not already in, and never agents', () => {
  assert.deepEqual(facts(withSam).others, [{ id: 'usr_ari', name: 'Ari' }]);
  assert.deepEqual(facts(withSam).people, [{ id: 'usr_sam', name: 'Sam' }]);
});

test('a chat of a project offers people and then agents who are not in it, never a private one, and only to someone who may add', () => {
  const who = { me: 'usr_me', names: { ...names, agt_ada: 'Ada', agt_in: 'Ina', agt_mine: 'Diary' }, closed: ['agt_mine'] };
  const of = (mayAdd: boolean): ChatFacts => factsOf(row({ ...channel, mayManage: true, project: { id: 'prj_1', members: ['usr_me', 'usr_sam', 'agt_in'], mayAdd } }), who);
  assert.deepEqual(of(true).project?.add, [{ id: 'usr_ari', name: 'Ari' }, { id: 'agt_ada', name: 'Ada' }, { id: 'agt_kit', name: 'Kit' }]);
  assert.ok(actsFor(of(true)).some((a) => a.label === 'Add people and agents'));
  assert.deepEqual(callFor('add', of(true), 'agt_kit'), { act: 'addProject', input: { projectId: 'prj_1', principal: 'agt_kit', role: 'member' } });
  assert.ok(!actsFor(of(false)).some((a) => a.k === 'add'));
});

test('someone who manages a project can archive it from its chat, asked first and undone in one press', () => {
  const of = (mayAdd: boolean, more: Record<string, unknown> = channel): ChatFacts => factsOf(row({ ...more, project: { id: 'prj_1', members: ['usr_me'], mayAdd } }), { me: 'usr_me', names });
  for (const f of [of(true), of(true, {}), of(true, { ...channel, mayManage: false })]) assert.equal(actsFor(f).filter((a) => a.label === 'Archive project').length, 1);
  for (const f of [of(true), of(true, channel)]) assert.ok(actsFor(f).some((a) => a.label === 'Archive chat') && !actsFor(f).some((a) => a.label === 'Archive'), 'the two are told apart');
  assert.ok(!actsFor(of(false)).some((a) => a.label === 'Archive project'));
  assert.ok(!actsFor(facts()).some((a) => a.label === 'Archive project'), 'a chat of no project');
  assert.deepEqual(askFor('archiveproject', of(true)), { title: 'Archive this project?', words: 'It leaves your lists and can only be read. You can bring it back.', yes: 'Archive project' });
  assert.deepEqual(callFor('archiveproject', of(true)), { act: 'archiveProject', input: { projectId: 'prj_1' } });
  assert.deepEqual(doneFor('archiveproject', of(true)), { words: 'Project archived.', closes: false, undo: { act: 'unarchiveProject', input: { projectId: 'prj_1' } } });
});

test('someone who manages a project can rename it from its chat, told apart from renaming the chat', () => {
  const of = (mayAdd: boolean): ChatFacts => factsOf(row({ ...channel, project: { id: 'prj_1', members: ['usr_me'], mayAdd, ...(mayAdd ? { name: 'Harbour', recordId: 'rec_1' } : {}) } }), { me: 'usr_me', names });
  const labels = actsFor(of(true)).map((a) => a.label);
  assert.ok(labels.includes('Rename project') && labels.includes('Rename chat') && !labels.includes('Rename'));
  assert.ok(!actsFor(of(false)).some((a) => a.label === 'Rename project'));
  assert.deepEqual(callFor('renameproject', of(true), 'Harbour 2027'), { act: 'renameProject', input: { type: 'project', recordId: 'rec_1', patch: { title: 'Harbour 2027' } } });
});

test('delete, leave and channel archive ask first and say what happens', () => {
  assert.deepEqual(askFor('delete', facts()), { title: 'Delete this chat?', words: 'It is hidden and its agents stop. You can undo this for a while.', yes: 'Delete chat' });
  assert.deepEqual(askFor('leave', facts(withSam)), { title: 'Leave this chat?', words: 'The others keep it. You no longer see it.', yes: 'Leave chat' });
  assert.match(askFor('closechannel', facts(channel))!.words, /for everyone/);
  assert.equal(askFor('rename', facts()), null);
});

test('each action calls the right thing', () => {
  assert.deepEqual(callFor('rename', facts(), 'Next'), { act: 'rename', input: { threadId: 'th1', title: 'Next' } });
  assert.deepEqual(callFor('rename', facts(channel), 'sales'), { act: 'renameChannel', input: { channelId: 'ch1', name: 'sales' } });
  assert.deepEqual(callFor('add', facts(withSam), 'usr_ari'), { act: 'add', input: { threadId: 'th1', personId: 'usr_ari' } });
  assert.deepEqual(callFor('add', facts(channel), 'usr_ari'), { act: 'addChannel', input: { channelId: 'ch1', personIds: ['usr_ari'] } });
  assert.deepEqual(callFor('remove', facts(channel), 'usr_sam'), { act: 'removeChannel', input: { channelId: 'ch1', personId: 'usr_sam' } });
  assert.deepEqual(callFor('delete', facts()), { act: 'delete', input: { threadId: 'th1' } });
  assert.deepEqual(callFor('join', facts(channel)), { act: 'join', input: { channelId: 'ch1' } });
});

test('delete and archive can be undone, and close the chat', () => {
  assert.deepEqual(doneFor('delete', facts()), { words: 'Chat deleted.', closes: true, undo: { act: 'restore', input: { threadId: 'th1' } } });
  assert.deepEqual(doneFor('archive', facts()), { words: 'Archived. A mention brings it back.', closes: true, undo: { act: 'unarchive', input: { threadId: 'th1' } } });
  assert.equal(doneFor('leave', facts(withSam)).words, 'You left this chat.');
  assert.equal(doneFor('rename', facts()).closes, false);
});

test('taking somebody out of a project the whole company can open says they still can, with the button that limits it', () => {
  const of = (project: Record<string, unknown>, more: Record<string, unknown> = channel): ChatFacts => factsOf(row({ ...more, project: { id: 'prj_1', members: ['usr_me', 'usr_sam'], mayAdd: true, name: 'Harbour', recordId: 'rec_1', ...project } }), { me: 'usr_me', names });
  const done = doneFor('remove', of({ open: true }), 'usr_sam');
  assert.equal(done.words, 'Removed. They can still open the project, but not its chat.');
  assert.deepEqual(done.then, { label: 'Limit to added people', words: 'Only added people can open it now.', call: { act: 'limitProject', input: { resource: { type: 'record', id: 'rec_1' }, audience: 'added' } } });
  // nothing to say when it is closed already, when a side chat is left (they stay on the project), when the Lead is taken out (they stay on it), or in a chat of no project
  for (const d of [doneFor('remove', of({}), 'usr_sam'), doneFor('remove', of({ open: true }, withSam), 'usr_sam'), doneFor('remove', of({ open: true, lead: 'usr_sam' }), 'usr_sam'), doneFor('remove', facts(channel), 'usr_sam')])
    assert.deepEqual(d, { words: 'Removed.', closes: false });
});

test('who is added to a chat of a few people reads from now on, or gets everything so far', () => {
  const pick = pickFor('add', facts(withSam))!;
  assert.equal(pick.words, 'The chat becomes a group chat. Choose what they can see.');
  assert.deepEqual(pick.list, [
    { id: 'usr_ari', label: 'Ari, from now on', sub: 'Earlier messages stay private' },
    { id: 'usr_ari', label: 'Ari, with everything so far', sub: 'Everything said here is shared', how: 'all' },
  ]);
  assert.deepEqual(callFor('add', facts(withSam), 'usr_ari', 'all').input, { threadId: 'th1', personId: 'usr_ari', fromStart: true });
});

test('a channel and the chat of a goal are read whole, so there is nothing to choose', () => {
  assert.deepEqual(pickFor('add', facts(channel))!.list, [{ id: 'usr_ari', label: 'Ari' }]);
  const goal = pickFor('add', facts({ ...withSam, scopeType: 'goal' }))!;
  assert.deepEqual(goal, { title: 'Add people', words: 'They can read the whole chat.', list: [{ id: 'usr_ari', label: 'Ari' }] });
});

test('muting offers how long, and the longest is a year, not the server default of an hour', () => {
  assert.deepEqual(pickFor('mute', facts())!.list.map((p) => [p.label, p.id]), [['For 1 hour', '60'], ['For 8 hours', '480'], ['For 1 day', '1440'], ['Until I turn it back on', '525600']]);
  assert.deepEqual(callFor('mute', facts(), '525600'), { act: 'mute', input: { target: { kind: 'thread', id: 'th1' }, minutes: 525600 } });
});

test('a channel is muted as a channel', () => {
  assert.deepEqual(callFor('mute', facts(channel), '60').input, { target: { kind: 'channel', id: 'ch1' }, minutes: 60 });
});

test('a muted chat offers Unmute, and muting can be undone', () => {
  const f = { ...facts(), muted: true };
  assert.ok(actsFor(f).some((a) => a.label === 'Unmute'));
  assert.ok(!actsFor(f).some((a) => a.label === 'Mute'));
  assert.deepEqual(callFor('unmute', f), { act: 'unmute', input: { target: { kind: 'thread', id: 'th1' } } });
  assert.deepEqual(doneFor('mute', facts()), { words: 'Muted.', closes: false, undo: { act: 'unmute', input: { target: { kind: 'thread', id: 'th1' } } } });
});

test('a manager takes somebody off the project, never its Lead, and is offered the chats that stay', () => {
  const f = facts({ ...channel, project: { id: 'prj_1', members: ['usr_me', 'usr_sam', 'agt_kit'], mayAdd: true, lead: 'agt_kit' } });
  assert.ok(actsFor(f).some((a) => a.label === 'Remove from project'));
  assert.deepEqual(pickFor('removeproject', f)?.list, [{ id: 'usr_sam', label: 'Sam' }]);
  assert.deepEqual(callFor('removeproject', f, 'usr_sam'), { act: 'removeProject', input: { projectId: 'prj_1', principal: 'usr_sam' } });
  assert.deepEqual(doneFor('removeproject', f, 'usr_sam', { stillIn: [] }), { words: 'Sam is off the project.', closes: false });
  const still = doneFor('removeproject', f, 'usr_sam', { stillIn: [{ threadId: 'a', youMayRemove: true }, { threadId: 'b', youMayRemove: false }, { threadId: 'c', youMayRemove: true }] });
  assert.equal(still.words, 'Sam is off the project, but still in 3 chats of it. Only the owner can take them out of 1 chat.');
  assert.deepEqual(still.then?.call, { act: 'remove', input: { threadId: 'a', personId: 'usr_sam' } });
  assert.deepEqual(still.then?.more, [{ act: 'remove', input: { threadId: 'c', personId: 'usr_sam' } }]);
  assert.equal(doneFor('removeproject', f, 'usr_sam', { stillIn: [{ threadId: 'b', youMayRemove: false }] }).words, 'Sam is off the project, but still in 1 chat of it. Only the owner can take them out of it.');
  assert.ok(!actsFor(facts({ ...channel, project: { id: 'prj_1', members: ['usr_me', 'usr_sam'], mayAdd: false } })).some((a) => a.k === 'removeproject'));
});

test("Let Vyre pick who answers is offered only where nobody answers by themselves, and one press turns it on", () => {
  const who = { me: "usr_me", names: {} };
  const row = { threadId: "thr_1", kind: "chat", title: "Month end", agents: [{ agentId: "agt_a" }, { agentId: "agt_b" }] };
  const words = (r: unknown) => actsFor(factsOf(r, who)).map((a) => a.label);
  assert.ok(words(row).includes("Let Vyre pick who answers"));
  assert.ok(words({ ...row, pickWhoAnswers: true }).includes("Stop letting Vyre pick"));
  assert.ok(!words({ ...row, agents: [{ agentId: "agt_a" }] }).some((w) => w.includes("Vyre pick")));
  assert.ok(!words({ ...row, agents: [{ agentId: "agt_a", mode: "lead" }, { agentId: "agt_b" }] }).some((w) => w.includes("Vyre pick")));
  assert.deepEqual(callFor("pickon", factsOf(row, who)), { act: "pick", input: { threadId: "thr_1", on: true } });
});
