// A measured share reaches the page: a bar is as wide as its number. Nothing but a colour or a share may be set this way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { h, materialize } from './vnode.ts';

const set = (value: string): string[] => {
  const got: string[] = [];
  const el = { setAttribute: () => undefined, appendChild: () => undefined, style: { setProperty: (_k: string, v: string) => got.push(v) } };
  materialize({ createElement: () => el } as unknown as Document, h('i', { vars: { '--in-pct': value } }));
  return got;
};

test('a share and a colour are set', () => {
  assert.deepEqual(set('48%'), ['48%']);
  assert.deepEqual(set('100%'), ['100%']);
  assert.equal(set('#F390AC').length, 1);
});

test('anything else is not', () => {
  for (const bad of ['101%', '48%;color:red', 'url(x)', 'calc(1px)']) assert.deepEqual(set(bad), [], bad);
});
