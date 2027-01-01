// A new owner adds two files on the Files page of 2.0: they are listed, they are there after a reload, and the server holds exactly what was picked.
// One small and one large: up to 192 KB a file travels inside the call, above that it goes up on its own first (ui/src/v2/files/add.ts).
// Real server, real browser; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { newOwner } from "./walk-kit.ts";

const small = Buffer.from("North pier: 42 metres, 7 posts to replace.\n");
const large = Buffer.from(Array.from({ length: 9_000 }, (_, i) => `Post ${i}: ${i % 7 ? "sound" : "replace"}, 42 mm\n`).join(""));
const FILES = [
  { name: "pier-measurements.txt", mimeType: "text/plain", buffer: small },
  { name: "pier-posts.txt", mimeType: "text/plain", buffer: large },
];
const print = (b: Buffer): string => `${b.length} bytes, ${createHash("sha256").update(b).digest("hex")}`;

test("a new owner adds a small and a large file, finds both after a reload, and nothing in them changed", { timeout: 170_000 }, async (t) => {
  assert.ok(large.length > 192 * 1024, "the large one is over what travels inside the call");
  await newOwner(t, { size: { width: 1440, height: 900 } }, async ({ page, origin, ask, shot }) => {
    const listed = (name: string) => page.locator(`[data-a=open][data-name="${name}"]`).filter({ visible: true }).first();
    await page.goto(`${origin}/v2`);
    await page.locator("[data-act=open-tool][data-k=files]").filter({ visible: true }).first().click();
    await page.locator('summary[aria-label="Add"]').filter({ visible: true }).first().click();
    const add = page.locator("[data-a=add]").filter({ visible: true }).first();
    const [picker] = await Promise.all([page.waitForEvent("filechooser"), add.click()]);
    await picker.setFiles(FILES);
    await page.getByText("Added 2 files").waitFor();
    for (const f of FILES) await listed(f.name).waitFor();
    await shot("file-1-added");

    await page.reload();
    for (const f of FILES) await listed(f.name).waitFor();
    await shot("file-2-after-reload");

    for (const f of FILES) {
      const kept = await ask<{ base64: string }>("files.read", { fileId: await listed(f.name).getAttribute("data-id"), as: "base64" });
      assert.equal(print(Buffer.from(kept.base64, "base64")), print(f.buffer), f.name);
    }
  });
});
