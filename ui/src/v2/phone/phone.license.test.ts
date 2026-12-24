// The phone's Home says what the computer's Home says about the license.
import test from 'node:test';
import assert from 'node:assert/strict';
import { viewHome } from './home.ts';
import { maps } from './live.ts';

const home = { space: 'Fresh Co', needs: 0, messages: 0, cards: [], placeholder: 'Ask or start anything' };
const read = async (items: { key: string; title: string }[]): Promise<unknown> =>
  maps.get!['phone.license']!.out!({ visible: true, items: items.map((i) => ({ ...i, done: false })) }, {});

test('whoever can enter the code reads the line and can press it', async () => {
  const license = (await read([{ key: 'license_grace', title: 'Enter your license code by 22 January 2027' }])) as never;
  assert.match(viewHome({ ...home, license }, '', 'O'), /<button[^>]*data-a="settings"[^>]*>Enter your license code by 22 January 2027</);
  const enter = (await read([{ key: 'connect_ai_account', title: 'Connect an AI account' }, { key: 'enter_license', title: 'Enter your license code' }])) as never;
  assert.match(viewHome({ ...home, license: enter }, '', 'O'), />Enter your license code in Settings, under General\. No agent works without one\.</);
});

test('somebody else reads who can, with nothing to press, and a licensed company reads nothing', async () => {
  const told = (await read([{ key: 'license_other', title: 'Olivia Owner can enter the license code. No agent works without one.' }])) as never;
  const html = viewHome({ ...home, license: told }, '', 'R');
  assert.match(html, /<p class="hm-lic">Olivia Owner can enter the license code/);
  assert.doesNotMatch(html, /data-a="settings"/);
  assert.equal(await read([{ key: 'open_first_project', title: 'Open your first project' }]), null);
  assert.doesNotMatch(viewHome(home, '', 'R'), /hm-lic/);
});
