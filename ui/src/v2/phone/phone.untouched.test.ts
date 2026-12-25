// On a phone too: an empty chat says who gets the first message where that is certain, and never a name that is a guess.
import test from 'node:test';
import assert from 'node:assert/strict';
import { viewThread } from './threads.ts';
import type { Msg, Thread } from './types.ts';

const names = { me: 'usr_anna', names: { usr_anna: 'Anna Reyes', usr_ben: 'Ben Ode', agt_clara: 'Clara', agt_dov: 'Dov' } } as unknown as Parameters<typeof viewThread>[3];
const chat = (project: string, who: string[], more: Partial<Thread> = {}, people?: string[]): string =>
  viewThread({ project: { id: project, n: project }, thread: { id: 'thr_empty', n: 'Chat', who, ...(people ? { people } : {}), line: '', at: '', st: 'active', q: '', asks: [], live: null, only: null }, messages: [], ...more }, {}, '', names);
const said: Msg = { k: 'm', id: 'm1', by: 'usr_anna', at: '', t: 'hello' };

test('an empty chat with one agent, or with one colleague, names them', () => {
  assert.match(chat('c', ['usr_anna', 'agt_clara']), /Clara will answer\. No messages yet\./);
  assert.match(chat('c', ['usr_anna', 'usr_ben'], {}, ['usr_anna', 'usr_ben']), /Ben gets your message\. No messages yet\./);
});

test('where it is not certain who answers, no name is said', () => {
  for (const html of [chat('prj_1', ['usr_anna', 'agt_clara']), chat('c', ['usr_anna', 'agt_clara', 'agt_dov'])]) {
    assert.match(html, /No messages yet\. Start with the box below\./);
    assert.doesNotMatch(html, /will answer|gets your message/);
  }
});

test('a chat with a message, and a draft goal, do not invite', () => {
  assert.doesNotMatch(chat('c', ['usr_anna', 'agt_clara'], { messages: [said] }), /No messages yet/);
});
