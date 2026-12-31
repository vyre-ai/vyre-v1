// node ui/src/v2/phone/tests/archive-shots.ts: the pictures of the two lists, into shots-28/ at the repository's root.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { close, open, slide } from './archive-kit.ts';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../../shots-28');
fs.mkdirSync(out, { recursive: true });

for (const list of ['chats', 'threads'] as const)
  for (const size of ['short', 'long'] as const)
    for (const theme of ['light', 'dark'] as const)
      for (const state of list === 'threads' ? ['rest', 'swiped', 'archived-open', 'folded'] : ['rest', 'swiped', 'archived-open']) {
        const o = await open(list, size, { theme });
        const p = o.page;
        if (state === 'swiped') await slide(p, list === 'chats' ? 'c2' : 't1');
        if (state === 'folded') await p.click('[data-a="foldthreads"]');
        if (state === 'archived-open') {
          await p.click('.sw-foot');
          await p.evaluate(() => { const s = document.querySelector('.at')!; s.scrollTop += document.querySelector('.sw-foot')!.getBoundingClientRect().top - 360; });
        }
        await p.mouse.move(0, 0);
        await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await p.screenshot({ path: path.join(out, `phone-${list}-${size}-${state}-${theme}.png`) });
        if (o.errors.length) console.log(list, size, state, theme, o.errors);
        await p.context().close();
      }
await close();
console.log('done');
