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

test("stuck work comes first, and a long list shows three lines with the rest folded", () => {
  const lines = (w: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${w}${i}`, text: `${w} ${i}` }));
  const html = trayHtml({ asks: [], projects: [], dark: false, away: false, catchup: { id: "dg2", asks: [], did: [], changed: lines("Changed", 5), stuck: lines("Stuck", 1) } });
  assert.ok(html.indexOf(">Stuck<") < html.indexOf(">What changed<"));
  assert.match(html, /<summary>2 more<\/summary>/);
  assert.ok(html.indexOf("Changed 3") > html.indexOf("<summary>2 more"));
});
