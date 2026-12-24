// A person types into an ordinary note in the viewer, on a real server: it saves as a new version and the file holds the words. No stand-in for the server.
import test from "node:test";
import assert from "node:assert/strict";
import { session } from "./viewers-harness.test.ts";

test("typing into a note in the viewer saves it on the server", async (t) => {
  const s = await session(t);
  if (!s) return;
  try {
    const made = await s.make("notes.md", Buffer.from("# Notes\n\nFirst line.\n"), "text/markdown");
    const fileId = made.file.fileId as string;
    await s.open("notes.md");
    await s.page.getByText("Edit", { exact: true }).first().click();
    const editor = s.page.getByTestId("file-md-text");
    await editor.getByText("First line.").click();
    await s.page.keyboard.press("End");
    await s.page.keyboard.type(" Typed by a person.");
    const saved = (v: number) => s.page.getByTestId("file-md-status").filter({ hasText: new RegExp(`Saved .*v${v}$`) }).waitFor({ timeout: 15_000 });
    await saved(2);
    // a second save goes on from the first one, and the row keeps the new number
    await s.page.keyboard.type(" And more.");
    await saved(3);
    const read = await s.call("files.read", { fileId, as: "text" });
    assert.match(read.text, /First line\. Typed by a person\. And more\./);
    await s.shot("note-saved");
  } finally {
    await s.close();
  }
});
