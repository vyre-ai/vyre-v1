// The chat screen of an agent still named by its description carries one press to a short name, on the writing box.
import test from 'node:test';
import assert from 'node:assert/strict';
import { viewThread } from './threads.ts';
import type { Thread } from './types.ts';

const t = { project: { id: 'p', n: 'p' }, thread: { id: 'thr_1', n: 'Books', who: ['agt_books'] }, messages: [], drafts: {} } as unknown as Thread;
const people = { me: 'usr_noah', names: { agt_books: 'Use for recording transactions, reconciling accounts and kee' } };

test('the offer says the new name, and a chat with nothing to offer has none', () => {
  assert.match(viewThread(t, {}, '', people, false, { id: 'agt_books', to: 'Bookkeeper' }), /data-a="shorter">Rename to Bookkeeper</);
  assert.doesNotMatch(viewThread(t, {}, '', people), /data-a="shorter"/);
});
