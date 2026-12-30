// Adding your own files, as a person meets it: the button, a drop on a folder, a file too large, a name already there, and Undo.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { addFiles, said } from "./add.ts";
import { STREAM_BYTES } from "../../../../lib/file-limits.ts";
import type { SurfaceData } from "../surface.ts";

after(closeBrowser);
const boot = async () => {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await s.waitFor(".fd .pk");
  return s;
};
const drop = (s: Awaited<ReturnType<typeof boot>>, selector: string, name: string) =>
  s.page.evaluate(
    ([sel, n]) => {
      const dt = new DataTransfer();
      dt.items.add(new File(["hello"], n!, { type: "text/plain" }));
      const at = document.querySelector(sel!)!;
      at.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
      at.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    [selector, name],
  );

test("the button chooses files and they land in the open folder", async () => {
  const s = await boot();
  await s.click('.fo[data-name="Website"]');
  await s.click(".fcall");
  await s.waitFor(".cr h1");
  const [chooser] = await Promise.all([s.page.waitForEvent("filechooser"), s.page.locator('[aria-label="Add files"]').click()]);
  await chooser.setFiles({ name: "Price list.txt", mimeType: "text/plain", buffer: Buffer.from("one") });
  await s.waitFor('.fc[data-name="Price list.txt"]');
  assert.match(await s.page.locator(".ntf").innerText(), /Added Price list\.txt to Website\./);
  await s.click('.ntf [data-a="undo"]');
  await s.page.locator('.fc[data-name="Price list.txt"]').waitFor({ state: "detached" });
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("files dropped on a folder go into that folder", async () => {
  const s = await boot();
  await drop(s, '.fo[data-name="Website"]', "Dropped.txt");
  await s.page.locator(".ntf", { hasText: "Added Dropped.txt to Website." }).waitFor();
  await s.click('.fo[data-name="Website"]');
  await s.click(".fcall");
  await s.waitFor('.fc[data-name="Dropped.txt"]');
  await s.page.close();
});

test("files dropped on the front go to the person's own folder", async () => {
  const s = await boot();
  await drop(s, ".col h2", "Mine.txt");
  await s.page.locator(".ntf", { hasText: "Added Mine.txt to Personal." }).waitFor();
  await s.page.close();
});

const store = (names: string[], calls: string[] = []): SurfaceData =>
  ({
    async act(name: string, input: unknown) {
      calls.push(name);
      if (name === "files.place.uploadUrl") return { url: "/up", blobId: "blb" };
      const { name: file } = input as { name: string };
      if (names.includes(file)) throw Object.assign(new Error("taken"), { code: "validation.duplicate" });
      names.push(file);
      return { file: { fileId: file, name: file } };
    },
  }) as unknown as SurfaceData;

test("a name already there gets a number, and one refusal does not lose the others", async () => {
  // only the size is asked before the refusal, so no 256 MB has to be made
  const big = { name: "film.mov", size: STREAM_BYTES + 1, type: "video/quicktime" } as unknown as File;
  const r = await addFiles(store(["plan.pdf"]), undefined, "f", [new File(["a"], "plan.pdf"), big]);
  assert.deepEqual(r.added.map((f) => f.name), ["plan (2).pdf"]);
  assert.equal(said(r, "Personal"), "Added plan (2).pdf to Personal. film.mov could not be added. film.mov is 256.1 MB. Files up to 256 MB can be sent.");
});

test("a large file goes up first, then is named by the call", async () => {
  const calls: string[] = [];
  const put: number[] = [];
  const r = await addFiles(store([], calls), async (_p, b) => void put.push(b.length), "f", [new File([new Uint8Array(300 * 1024)], "a.bin")]);
  assert.equal(r.failed.length, 0);
  assert.deepEqual(calls, ["files.place.uploadUrl", "files.place.create"]);
  assert.deepEqual(put, [300 * 1024]);
});

test("files dropped on a place that takes none are not put somewhere else", async () => {
  const s = await boot();
  await drop(s, ".fo[data-kind=\"company\"]", "Stray.txt");
  await s.waitFor(".ntf:not(:empty)");
  assert.match(await s.page.locator(".ntf").innerText(), /Files cannot be added to Company itself\./);
  assert.equal(await s.page.locator(".fc[data-name=\"Stray.txt\"]").count(), 0);
  await s.page.close();
});

test("files dropped while others are still going up are not lost without a word", async () => {
  const s = await boot();
  await s.click('.fo[data-name="Website"]');
  await s.click(".fcall");
  await s.waitFor(".cr h1");
  /* the Space takes its time over the first file */
  await s.page.evaluate(() => {
    const p = (window as unknown as { __v2: { provider: { act(a: string, i: unknown): Promise<unknown> } } }).__v2.provider;
    p.act = () => new Promise(() => undefined);
  });
  await drop(s, ".col", "one.txt");
  await s.page.locator(".ntf", { hasText: "Adding one.txt." }).waitFor();
  await drop(s, ".col", "two.txt");
  await s.page.locator(".ntf", { hasText: "Still adding" }).waitFor({ timeout: 3000 });
  await s.page.close();
});
