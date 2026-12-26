// Undo in "While you were away": the server keeps the item in the list, so the panel itself has to say it is undone.
import test from "node:test";
import assert from "node:assert/strict";
import { trayHtml } from "./panels.ts";

test("an item that was undone says so, and its button cannot be pressed again", () => {
  const did = [{ id: "dg1:0", text: "Moved the call" }, { id: "dg1:1", text: "Sent the recap" }];
  const html = trayHtml({ asks: [], projects: [], dark: false, away: false, catchup: { id: "dg1", asks: [], did, changed: [] }, undone: new Set(["dg1:0"]) });
  assert.match(html, /data-id="dg1:0" disabled>Undone</);
  assert.match(html, /data-id="dg1:1">Undo</);
});
