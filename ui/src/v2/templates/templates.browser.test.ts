// Saving your own as a template, as a person does it: open the form, name it, choose what to keep, save.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

for (const size of [{ width: 1200, height: 800 }, { width: 390, height: 844 }]) {
  test(`save a record type as a template at ${size.width}`, async () => {
    const s = await openSurface("templates", { size });
    await s.waitFor('[data-a="new"]');
    await s.click('[data-a="new"]');
    await s.waitFor('[data-f="ref"]');
    await s.click('[data-a="save"]');
    assert.match(await s.text(".tp-err"), /Give it a name/);
    await s.fill('[data-f="title"]', "My clients");
    await s.page.evaluate(() => { const pick = document.querySelector<HTMLSelectElement>('[data-f="ref"]')!; pick.value = "client"; pick.dispatchEvent(new Event("change", { bubbles: true })); });
    await s.click('[data-a="save"]');
    await s.waitFor(".tp-note");
    assert.equal(await s.text(".tp-note"), "Saved My clients as a template.");
    const sent = (await s.calls()).find((c) => JSON.stringify(c).includes("templates.save"));
    assert.match(JSON.stringify(sent), /"title":"My clients","kind":"record_type","ref":"client"/);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}
