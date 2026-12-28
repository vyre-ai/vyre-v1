// The phone's Home says when no AI account is connected, and the line opens where one is connected.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { viewHome } from './home.ts';
import { maps } from './live.ts';

const home = { space: 'Northwind', needs: 0, messages: 0, cards: [], placeholder: 'Ask anyone' } as never;
const read = async (items: { key: string; title: string; done?: boolean }[]) =>
  maps.get!['phone.license']!.out!({ visible: true, items: items.map((i) => ({ done: false, ...i })) }, {}) as never;
const ai = { key: 'connect_ai_account', title: 'Connect an AI account' };

test('no AI account is said on Home and opens AI accounts', async () => {
  const html = viewHome({ ...(home as object), license: await read([ai]) } as never, '', 'O');
  assert.match(html, /<button[^>]*data-a="me-go" data-to="ai"[^>]*>Connect an AI account\. Your agents need one to work\.</);
});

test('the license comes first, and a connected account says nothing', async () => {
  const both = viewHome({ ...(home as object), license: await read([ai, { key: 'enter_license', title: 'Enter your license code' }]) } as never, '', 'O');
  assert.match(both, />Enter your license code in Settings/);
  assert.doesNotMatch(both, /Connect an AI account/);
  assert.equal(await read([{ ...ai, done: true }]), null);
});

test('a license reminder with days to run does not hide that no AI account is connected', async () => {
  const html = viewHome({ ...(home as object), license: await read([{ key: 'license_grace', title: 'Enter your license code by 22 January 2027' }, ai]) } as never, '', 'O');
  assert.match(html, /data-to="ai"/);
});

test('words sent with no AI account stay in the box, and the line has a button that opens AI accounts', async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const r = await build({
    stdin: { contents: `import { mount } from "./index.ts"; import { createSampleProvider } from "../provider/sample.ts"; import { sample } from "./sample.ts"; (globalThis as any).__X = { mount, createSampleProvider, sample };`, resolveDir: here, loader: 'ts' },
    bundle: true, format: 'iife', write: false, platform: 'browser', target: 'es2022',
  });
  const css = fs.readFileSync(path.join(here, '../tokens.css'), 'utf8') + fs.readFileSync(path.join(here, 'phone.css'), 'utf8');
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    // a real address: kept words need a browser store and a secure context
    await p.route('http://localhost/phone', (to) => to.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><style>html,body{margin:0}${css}</style><div id="host" style="width:390px;height:844px"></div>` }));
    await p.goto('http://localhost/phone');
    await p.addScriptTag({ content: r.outputFiles[0]!.text });
    await p.evaluate(`(() => {
      const x = window.__X;
      const data = x.createSampleProvider(x.sample);
      const get = data.get.bind(data);
      data.get = (name, input) => (name === "phone.accounts" ? Promise.resolve({ count: 0 }) : get(name, input));
      window.__opened = [];
      x.mount(document.getElementById("host"), { view: "home", theme: "light", data, now: () => Date.now(), later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen: (t) => window.__opened.push(t) });
    })()`);
    await p.fill('textarea[data-in="draft"]', 'Book the room');
    await p.press('textarea[data-in="draft"]', 'Enter');
    await p.click('button.set-ai', { timeout: 5000 });
    assert.equal(await p.inputValue('textarea[data-in="draft"]'), 'Book the room');
    assert.deepEqual(await p.evaluate('window.__opened'), [{ kind: 'settings', id: 'ai' }]);
  } finally {
    await browser.close();
  }
});
