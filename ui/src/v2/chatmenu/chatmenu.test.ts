import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actsFor, askFor, callFor, doneFor, factsOf, type ChatFacts } from './chatmenu.ts';

const names = { usr_me: 'Me', usr_sam: 'Sam', usr_ari: 'Ari', agt_kit: 'Kit' };
const row = (more: Record<string, unknown> = {}) => ({ threadId: 'th1', kind: 'chat', title: 'Launch', members: [{ kind: 'person', id: 'usr_me' }], ...more });
const facts = (more: Record<string, unknown> = {}): ChatFacts => factsOf(row(more), { me: 'usr_me', names });
const withSam = { members: [{ kind: 'person', id: 'usr_me' }, { kind: 'person', id: 'usr_sam' }] };
const channel = { kind: 'channel', channelId: 'ch1', title: 'intake', ...withSam };

test('a chat only I am in can be deleted, never left', () => {
  assert.deepEqual(actsFor(facts()).map((a) => a.label), ['Rename', 'Add people', 'Make it a channel', 'Archive', 'Delete chat']);
});

test('a chat with other people can be left, never deleted', () => {
  assert.deepEqual(actsFor(facts(withSam)).map((a) => a.label), ['Rename', 'Add people', 'Remove people', 'Make it a channel', 'Archive', 'Leave chat']);
});

test('a channel I am in, and one I am not in', () => {
  assert.deepEqual(actsFor(facts(channel)).map((a) => a.label), ['Rename channel', 'Add people', 'Remove people', 'Leave channel', 'Archive channel']);
  assert.deepEqual(actsFor(facts({ ...channel, members: [{ kind: 'person', id: 'usr_sam' }] })).map((a) => a.label), ['Join channel']);
});

test('the people offered to add are the ones not already in, and never agents', () => {
  assert.deepEqual(facts(withSam).others, [{ id: 'usr_ari', name: 'Ari' }]);
  assert.deepEqual(facts(withSam).people, [{ id: 'usr_sam', name: 'Sam' }]);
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
  assert.deepEqual(callFor('channel', facts(), 'usr_ari'), { act: 'makeChannel', input: { threadId: 'th1', personId: 'usr_ari' } });
  assert.deepEqual(callFor('delete', facts()), { act: 'delete', input: { threadId: 'th1' } });
  assert.deepEqual(callFor('join', facts(channel)), { act: 'join', input: { channelId: 'ch1' } });
});

test('delete and archive can be undone, and close the chat', () => {
  assert.deepEqual(doneFor('delete', facts()), { words: 'Chat deleted.', closes: true, undo: { act: 'restore', input: { threadId: 'th1' } } });
  assert.deepEqual(doneFor('archive', facts()), { words: 'Archived. It left your list; an @mention brings it back.', closes: true, undo: { act: 'unarchive', input: { threadId: 'th1' } } });
  assert.equal(doneFor('leave', facts(withSam)).words, 'You left this chat.');
  assert.equal(doneFor('rename', facts()).closes, false);
});
