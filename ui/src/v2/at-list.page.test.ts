// The names for "@" may arrive after the "@" is typed: the list then opens by itself, without another letter.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

test('a list asked for before the names are there opens when they arrive', async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const r = await build({
    stdin: { contents: `import { atList, atNames } from "./at-list.ts"; (globalThis as any).__X = { atList, atNames };`, resolveDir: here, loader: 'ts' },
    bundle: true, format: 'iife', write: false, platform: 'browser', target: 'es2022',
  });
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const p = await browser.newPage();
    await p.setContent('<div id="root"><textarea></textarea></div>');
    await p.addScriptTag({ content: r.outputFiles[0]!.text });
    await p.evaluate(`(() => {
      let arrive;
      const later = new Promise((done) => { arrive = done; });
      let here = false;
      window.__arrive = () => { here = true; arrive(); };
      const all = [{ id: "a1", name: "Mira", kind: "agent" }];
      // the first read finds nothing, as before the Space has answered
      const data = { get: (q) => (q === "session.me" ? Promise.resolve({ id: "me" }) : here ? Promise.resolve(all) : later.then(() => all)) };
      window.__X.atList(document.getElementById("root"), (el) => el.tagName === "TEXTAREA", window.__X.atNames(data));
    })()`);
    await p.locator('textarea').pressSequentially('@');
    assert.equal(await p.locator('[role=option]').count(), 0);
    await p.evaluate('window.__arrive()');
    await p.locator('[role=option]', { hasText: 'Mira' }).waitFor({ timeout: 3000 });
  } finally {
    await browser.close();
  }
});
