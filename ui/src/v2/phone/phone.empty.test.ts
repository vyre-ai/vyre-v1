// The phone on a company that is new: it says so, and it shows no made-up names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { viewHome } from './home.ts';
import { viewFind } from './find.ts';

test('Home with nothing in it says so instead of being blank', () => {
  const html = viewHome({ space: '', needs: 0, messages: 0, cards: [], placeholder: 'Ask or start anything' }, '', 'A');
  assert.match(html, /Tell Vyre what you want done\./);
});

test('the search screen names the person\'s own space, never a sample one', () => {
  const html = viewFind({ groups: [] } as never, '', 'Fresh Co');
  assert.match(html, /Nothing in Fresh Co is called that\./);
  assert.match(html, /Find anything in Fresh Co/);
  assert.doesNotMatch(html + viewFind({ groups: [] } as never, '', ''), /Northwind/);
});
