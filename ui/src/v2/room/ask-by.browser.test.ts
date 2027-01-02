// Every card that waits for a person says who asks, once, on top: in its title, or in the line under it when the title does not. On a phone its buttons are big enough for a thumb. The card is exactly as wide as the message box.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
test.after(closeBrowser);

for (const [width, height] of [[1440, 900], [420, 860]] as const) {
  test(`who asks and the buttons at ${width} wide`, { timeout: 120000 }, async () => {
    const s = await openSurface("room", { size: { width, height }, view: "room", id: "c:th_hold_three" } as never);
    await s.waitFor(".askc > header b");
    const got = await s.page.evaluate(() => {
      const card = document.querySelector(".rm-ask.open > .askc, .rm-asks > .askc") as HTMLElement;
      const box = card.getBoundingClientRect();
      const write = (document.querySelector("#rm-field") as HTMLElement).closest(".rm-foot > *")!.getBoundingClientRect();
      return {
        named: (card.querySelector("header") as HTMLElement).innerText.split("Mira").length - 1,
        buttons: Array.from(card.querySelectorAll(".prb > .do, .prb > .undo") as ArrayLike<HTMLElement>).filter((b) => b.offsetHeight > 0).map((b) => ({ h: b.getBoundingClientRect().height, align: getComputedStyle(b).justifyContent })),
        edges: [box.left - write.left, box.right - write.right],
      };
    });
    assert.equal(got.named, 1);
    assert.ok(got.buttons.length >= 2);
    // the yes stays away until everything it covers was read
    assert.equal(await s.page.evaluate(() => Array.from(document.querySelectorAll('.askc [data-answer="yes"][hidden]') as ArrayLike<HTMLElement>).filter((b) => b.offsetHeight > 0).length), 0);
    for (const b of got.buttons) assert.deepEqual({ tall: b.h >= (width < 600 ? 44 : 32), align: b.align }, { tall: true, align: "center" });
    assert.ok(got.edges.every((d) => Math.abs(d) <= 1), `the card and the message box differ by ${got.edges.join(" and ")}px`);
    await s.close();
  });
}

test("a held button starts while the cursor is in the message box, and a redraw does not stop it", { timeout: 120000 }, async () => {
  const s = await openSurface("room", { size: { width: 1280, height: 800 }, view: "room", id: "c:th_hold_plan" } as never);
  await s.waitFor(".askc.vak > header b");
  const p = s.page as unknown as { evaluate(js: string): Promise<{ x: number; y: number }>; waitForTimeout(ms: number): Promise<void>; mouse: { move(x: number, y: number): Promise<void>; down(): Promise<void>; up(): Promise<void> } };
  for (let i = 0; i < 12; i++) {
    await p.evaluate("(() => { const r = document.querySelector('[data-readon]'); if (r && r.offsetHeight) r.click(); else { const w = document.querySelector('.askwords'); if (w) w.scrollTop += 400; } })()");
    await p.waitForTimeout(150);
  }
  await p.evaluate("document.querySelector('#rm-field').focus()");
  const box = await p.evaluate("(() => { window.__b = document.querySelector('button[data-hold]'); const r = window.__b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  await p.mouse.move(box.x, box.y);
  await p.mouse.down();
  await p.waitForTimeout(300);
  await p.evaluate("(() => { const f = document.querySelector('#rm-field'); f.value = 'a'; f.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await p.waitForTimeout(300);
  assert.equal(await p.evaluate("window.__b.isConnected && window.__b.hasAttribute('data-holding')"), true);
  await p.mouse.up();
  assert.equal(await p.evaluate("window.__b.hasAttribute('data-holding')"), false);
  await s.close();
});
