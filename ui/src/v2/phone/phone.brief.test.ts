// The phone's "Copy context" asks for the same page the computer does, for the chat that is open. The phone names a chat "project:thread".
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestClock } from '../clock.ts';
import { createLiveProvider, createSampleProvider } from '../provider/index.ts';
import { maps } from './live.ts';
import type { Queries } from './queries.ts';
import { sample } from './sample.ts';

type Page = Queries['phone.brief']['out'];

test('on the phone, the page copied is the open chat\'s own', async () => {
  const calls: Array<{ cap: string; input: unknown }> = [];
  const p = createLiveProvider(
    {
      call: async (cap: string, input: unknown) => {
        calls.push({ cap, input });
        return { text: '# A chat, from Vyre\n\nSend version 3.' };
      },
    } as never,
    maps,
    createTestClock(0),
  );
  assert.match((await p.get('phone.brief', { id: 'g1:th1' })) as Page, /Send version 3\./);
  assert.deepEqual(calls, [{ cap: 'chat.transcript.brief', input: { threadId: 'th1' } }]);
});

test('the phone sample has a page to copy', async () => {
  assert.match((await createSampleProvider(sample, createTestClock(0)).get('phone.brief', { id: 'p:t' })) as Page, /A chat, from Vyre/);
});
