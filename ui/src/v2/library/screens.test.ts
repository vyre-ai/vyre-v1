// Nothing in the Library may lead to a page that does not exist or shows nothing: every number and row either opens a real screen or a list that says what is in it.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser, type Opened } from "../harness/browser.ts";
import { paneFor } from "../shell/stage.ts";
import { createLiveProvider } from "../provider/live.ts";
import { clock, fakeClient } from "../provider/fake-client.ts";
import { maps } from "./live.ts";
import { INDEX } from "./sample.ts";

after(closeBrowser);

async function opened(h: Opened): Promise<{ kind: string; id?: string }[]> {
  return (await h.events()).flatMap((e) => (e.open ? [e.open as { kind: string; id?: string }] : []));
}

test("every number and every row leads to a screen that exists, or stays in the Library with words to read", async () => {
  for (const data of ["sample", "nomaps"] as const) {
    const h = await openSurface("library", { data });
    await h.waitFor(".lb-s");
    const kinds = await h.page.evaluate(() => [...new Set([...document.querySelectorAll<HTMLElement>("[data-a=kind]")].map((e) => e.dataset["k"]!))]);
    for (const k of kinds) {
      const home = await openSurface("library", { data });
      await home.waitFor(".lb-s");
      await home.click(`[data-a=kind][data-k="${k}"] >> nth=0`);
      const to = await opened(home);
      if (!to.length) {
        const words = (await home.text(".lb-body")).replace(/\s+/g, " ").trim();
        assert.ok(words.split(" ").length >= 2, `${data}: "${k}" shows "${words}"`);
      }
      const rows = await home.count(".lb-body button[data-a=open]");
      for (let i = 0; i < Math.min(rows, 3); i++) {
        if (!(await home.count(`.lb-body button[data-a=open] >> nth=${i}`))) break;
        await home.click(`.lb-body button[data-a=open] >> nth=${i}`);
      }
      for (const t of await opened(home)) {
        if (t.kind === "project") continue; // a project by its own id, which the shell knows
        assert.ok(paneFor(t, []), `${data}: "${k}" opens "${t.kind}", which has no screen`);
      }
      assert.deepEqual(home.errors(), []);
      await home.close();
    }
    await h.close();
  }
});

test("the list of tables the Library opens reads the tables it counted", async () => {
  const client = fakeClient();
  client.answers["schema.types.list"] = { types: [{ key: "company", plural: "Companies", rowCount: 3 }] };
  const data = createLiveProvider(client, maps, clock());
  const list = (await data.get("data.list")) as { name: string }[] | null;
  assert.deepEqual(list?.map((t) => t.name), ["Companies"]);
});

test("a list shows every item its number counts, also past twelve", async () => {
  const h = await openSurface("library", { data: "sample" });
  await h.waitFor(".lb-s");
  await h.click("[data-a=kind][data-k=vault] >> nth=0");
  await h.waitFor(".lb-body .lb-row");
  assert.equal(await h.count(".lb-body .lb-g .lb-row"), INDEX.vault.length);
  await h.close();
});
