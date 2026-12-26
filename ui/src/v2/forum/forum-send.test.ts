// Sending from the Forum: what goes out when a send is slow or fails.
import test from "node:test";
// @reads /ui/src/v2/forum/index.ts
// @reads /ui/src/v2/forum/outbox.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
const NOW = "2026-12-17T09:00:00Z";
const open = (o: Parameters<typeof openSurface>[1] = {}) => openSurface("forum", { now: NOW, ...o });
const acted = async (s: Awaited<ReturnType<typeof open>>) => (await s.calls()).filter((c: { kind?: string }) => c.kind === "act").map((c: { name?: string }) => c.name);

// The first send is held, like a big photo on a slow line, until it is let through or refused.
const holdFirst = "(() => { const p = window.__v2.provider; const real = p.act.bind(p); window.__sent = []; let first = true; p.act = (n, i) => { window.__sent.push((i.body || '-') + ':' + (i.files || []).map((f) => f.name).join('+')); if (!first) return real(n, i); first = false; return new Promise((ok, no) => { window.__go = () => ok(real(n, i)); window.__no = () => no(new Error('offline')); }); }; })()";
const sayFile = (s: Awaited<ReturnType<typeof open>>, text: string, name: string) => s.page.evaluate(`window.__v2.surface.say(${JSON.stringify(text)}, [new File(['${name}'], '${name}')])`);
const sentAre = async (s: Awaited<ReturnType<typeof open>>, n: number) => {
  await s.page.waitForFunction(new Function(`return window.__sent.length >= ${n}`) as () => unknown);
  return s.page.evaluate<string[]>("window.__sent");
};

for (const [name, a, b] of [["without words", "", ""], ["with different words", "one", "two"]] as const)
  for (const end of ["__go", "__no"])
    test(`two photos ${name}: each goes once, alone, when the first ${end === "__go" ? "gets through" : "fails"}`, async () => {
      const s = await open();
      await s.waitFor(".f-pt");
      await s.page.evaluate(holdFirst);
      await sayFile(s, a, "a.txt");
      await sentAre(s, 1);
      await sayFile(s, b, "b.txt");
      assert.deepEqual(await sentAre(s, 2), [`${a || "-"}:a.txt`, `${b || "-"}:b.txt`]);
      await s.page.evaluate(`window.${end}(); 0`);
      if (end === "__no") await s.waitFor(".f-comp:not([hidden]) .f-chips:not(:empty)"); // the one that failed waits, with its file
      assert.equal((await sentAre(s, 2)).length, 2);
      await s.close();
    });

test("the Forum's own box: new words sent while a photo is on its way do not take it along, and Enter twice posts once", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.page.evaluate(holdFirst);
  await sayFile(s, "one", "a.txt");
  await sentAre(s, 1);
  await s.fill(".f-comp textarea", "two");
  await s.press(".f-comp textarea", "Enter");
  await s.press(".f-comp textarea", "Enter");
  await s.page.evaluate("window.__go(); 0");
  await s.page.waitForFunction(() => !(document.querySelector(".f-comp textarea") as HTMLTextAreaElement).value);
  assert.deepEqual(await s.page.evaluate("window.__sent"), ["one:a.txt", "two:"]);
  await s.close();
});

// A connection that is down until window.__up is set. What was posted is kept in window.__got.
const downLine = "(() => { const p = window.__v2.provider; const real = p.act.bind(p); window.__got = []; window.__up = false; window.__tries = 0; p.act = (n, i) => { window.__tries++; if (!window.__up) return Promise.reject(new Error('offline')); window.__got.push(i.body + ':' + (i.files || []).map((f) => f.name).join('+')); return real(n, i); }; })()";
const inBox = "document.querySelector('.f-comp textarea').value + ':' + [...document.querySelectorAll('.f-comp .f-chips [data-a=drop]')].length";
const triedAre = (s: Awaited<ReturnType<typeof open>>, n: number) => s.page.waitForFunction(new Function(`return window.__tries >= ${n}`) as () => unknown);
const twoFail = async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate(downLine);
  await sayFile(s, "one", "a.txt");
  await triedAre(s, 1);
  await sayFile(s, "two", "b.txt");
  await triedAre(s, 2);
  await s.waitFor(".f-comp:not([hidden]) .f-chips:not(:empty)");
  assert.equal(await s.page.evaluate(inBox), "one:1", "the box holds the first, with its own file only");
  await s.page.evaluate("window.__up = true; 0");
  return s;
};

test("two posts that both fail each keep their own words and file, and Enter sends them one after the other", async () => {
  const s = await twoFail();
  await s.press(".f-comp textarea", "Enter");
  await s.page.waitForFunction("document.querySelector('.f-comp textarea').value === 'two'", undefined, { timeout: 2000 });
  assert.equal(await s.page.evaluate(inBox), "two:1");
  await s.press(".f-comp textarea", "Enter");
  await s.page.waitForFunction("window.__got.length === 2 && !document.querySelector('.f-comp textarea').value", undefined, { timeout: 2000 });
  assert.deepEqual(await s.page.evaluate("window.__got"), ["one:a.txt", "two:b.txt"]);
  await s.close();
});

test("two posts that both fail are both sent by one Try again, in the order written", async () => {
  const s = await twoFail();
  await s.page.evaluate("window.__v2.events.filter((e) => e.action && e.action.retry).at(-1).action.retry(); 0");
  await s.page.waitForFunction("window.__got.length === 2", undefined, { timeout: 2000 });
  assert.deepEqual(await s.page.evaluate("window.__got"), ["one:a.txt", "two:b.txt"]);
  await s.close();
});

test("a new post with its own file does not take along the file of one that failed", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate(downLine);
  await sayFile(s, "zero", "0.txt");
  await s.waitFor(".f-comp:not([hidden]) .f-chips:not(:empty)");
  await s.page.evaluate("window.__up = true; 0");
  await sayFile(s, "one", "1.txt");
  await s.page.waitForFunction("window.__got.length === 1", undefined, { timeout: 2000 });
  assert.deepEqual(await s.page.evaluate("window.__got"), ["one:1.txt"]);
  assert.equal(await s.page.evaluate(inBox), "zero:1", "what failed still waits, with its file");
  await s.close();
});

test("on an address without https, where the browser makes no request ids, a reply is still sent", async () => {
  const s = await open({ id: "pst_4" });
  await s.waitFor(".f-rw.big");
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true }); 0");
  await s.fill(".f-comp textarea", "from a plain address");
  await s.press(".f-comp textarea", "Enter");
  await s.page.waitForFunction("!document.querySelector('.f-comp textarea').value", undefined, { timeout: 2000 });
  assert.deepEqual(await acted(s), ["forum.reply"]);
  await s.close();
});

const tryAgain = (s: Awaited<ReturnType<typeof open>>) => s.page.evaluate("window.__v2.events.filter((e) => e.action && e.action.retry).at(-1).action.retry(); 0");
const oneFails = async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate(downLine);
  await sayFile(s, "wrnog words", "a.txt");
  await triedAre(s, 1);
  await s.waitFor(".f-comp:not([hidden]) .f-chips:not(:empty)");
  await s.page.evaluate("window.__up = true; 0");
  return s;
};
const got = async (s: Awaited<ReturnType<typeof open>>, n: number) => {
  await s.page.waitForFunction(new Function(`return window.__got.length >= ${n}`) as () => unknown, undefined, { timeout: 2000 });
  return s.page.evaluate<string[]>("window.__got");
};

test("a file taken off a post that failed is not published by Try again", async () => {
  const s = await oneFails();
  await s.click(".f-comp .f-chips [data-a=drop]");
  await tryAgain(s);
  assert.deepEqual(await got(s, 1), ["wrnog words:"]);
  await s.close();
});

test("words corrected after a failure are the words Try again posts, once, and the box is left empty", async () => {
  const s = await oneFails();
  await s.fill(".f-comp textarea", "right words");
  await tryAgain(s);
  assert.deepEqual(await got(s, 1), ["right words:a.txt"]);
  await s.page.waitForFunction("!document.querySelector('.f-comp textarea').value", undefined, { timeout: 2000 });
  await tryAgain(s);
  assert.equal((await got(s, 1)).length, 1);
  await s.close();
});

test("a failed post given up by emptying the box stays given up", async () => {
  const s = await oneFails();
  await s.click(".f-comp .f-chips [data-a=drop]");
  await s.fill(".f-comp textarea", "");
  await sayFile(s, "next", "n.txt");
  assert.deepEqual(await got(s, 1), ["next:n.txt"]);
  await s.page.waitForTimeout(100);
  assert.equal(await s.page.evaluate(inBox), ":0");
  await s.close();
});

test("a post Vyre refuses does not hold back the one behind it", async () => {
  const s = await twoFail();
  await s.page.evaluate("(() => { const p = window.__v2.provider; const real = p.act.bind(p); p.act = (n, i) => i.body === 'one' ? Promise.reject(Object.assign(new Error('no'), { code: 'validation.precondition_failed' })) : real(n, i); })()");
  await tryAgain(s);
  assert.deepEqual(await got(s, 1), ["two:b.txt"]);
  assert.equal(await s.page.evaluate(inBox), "one:1", "the refused one waits in the box");
  await s.close();
});

test("someone tagged but left out is named after the send, and the note goes with the next send that reaches everyone", async () => {
  const s = await open();
  await s.waitFor(".f-pt");
  await s.page.evaluate("(async () => { const p = window.__v2.provider; const real = p.act.bind(p); const other = (await p.get('session.principals'))[1]; window.__name = other.name; window.__missed = [{ kind: other.kind, id: other.id }]; p.act = async (n, i) => ({ ...(await real(n, i)), notTold: window.__missed }); })()");
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  const notes = async () => (await s.events()).map((e) => e.action).filter((a) => a?.["what"] === "tag").map((a) => [a!.type, String(a!["sentence"] ?? "")]);
  await s.fill(".f-comp textarea", "@Scout look");
  await s.press(".f-comp textarea", "Enter");
  await s.page.waitForFunction(() => !(document.querySelector(".f-comp textarea") as HTMLTextAreaElement).value);
  await s.page.evaluate("window.__missed = undefined; 0");
  await s.fill(".f-comp textarea", "all good");
  await s.press(".f-comp textarea", "Enter");
  await s.page.waitForFunction(() => !(document.querySelector(".f-comp textarea") as HTMLTextAreaElement).value);
  const [first, second] = await notes();
  const name = (await s.page.evaluate("window.__name")) as string;
  assert.equal(first![0], "failed");
  assert.equal(first![1], `Saved. Not told, because this is not open to them: ${name}.`);
  assert.equal(second![0], "sent");
  await s.close();
});
