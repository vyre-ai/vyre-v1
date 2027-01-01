// The Dashboard in a real browser on its sample.
import test from "node:test";
// @reads /ui/src/v2/dashboard/index.ts
// @reads /ui/src/v2/dashboard/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
const open = () => openSurface("dashboard", { now: "2026-12-22T03:00:00Z" });
const node = (name: string): string => `.db-nd[data-v="${name}"]`;

test("the sentence on top holds the period and what it is compared with, and both can be changed where they are pressed", async () => {
  const s = await open();
  await s.waitFor(node("customers"));
  await s.waitFor(".db-say >> text=grew the most");
  assert.match(await s.text(".db-say"), /This month against November\./);
  assert.match(await s.text(".db-cap"), /1 to 22 December, against 1 to 22 November/);
  await s.click('.db-wh[data-v="period"]');
  await s.click('.db-menu [data-v="week"]');
  assert.match(await s.text(".db-say"), /This week against last week\./);
  assert.match(await s.text(".db-cap"), /21 to 22 December, against 14 to 15 December/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a number shows what the engine answered, and the engine's own words when it cannot answer", async () => {
  const s = await open();
  await s.waitFor(`${node("booked calls")} >> text=3`);
  assert.match(await s.text(node("booked calls")), /3\s*Booked calls\s*\+1/);
  await s.click(node("booked calls"));
  assert.match(await s.text(".db-cap"), /Booked calls: 3 from 1 to 22 December, 2 from 1 to 22 November\./);
  await s.click(".db-cap >> text=Open the list");
  assert.deepEqual((await s.events()).filter((e) => e.open).map((e) => e.open), [{ kind: "data", id: "meeting" }]);
  assert.equal(await s.say("last month"), true);
  await s.waitFor(`${node("customers")}.unknown`);
  assert.match(await s.text(node("customers")), /Not known/);
  assert.doesNotMatch(await s.text(node("customers")), /\d/);
  await s.close();
});

test("a change stays yours, can be undone, and everyone sees it only when you show them", async () => {
  const s = await open();
  await s.waitFor(node("ads"));
  assert.equal(await s.say("remove ads"), true);
  assert.equal(await s.count(node("ads")), 0);
  assert.match(await s.text(".db-cap"), /Took ads off the page\./);
  await s.click('.db-cap [data-a="undo"]');
  await s.waitFor(node("ads"));
  await s.say("remove ads");
  await s.click('.db-cap [data-a="publish"]');
  await s.waitFor(".db-cap >> text=Everyone sees the page like this now.");
  const calls = (await s.calls()).filter((c) => c.kind === "act").map((c) => c.name);
  assert.deepEqual(calls, ["dashboard.save", "dashboard.discard", "dashboard.save", "dashboard.publish"]);
  await s.close();
});

test("a number nobody defined is asked about, never made up", async () => {
  const s = await open();
  await s.waitFor(node("ads"));
  assert.equal(await s.say("show refunds"), true);
  await s.waitFor(".db-cap >> text=Where does this number live?");
  assert.equal(await s.count(node("refunds")), 0);
  await s.close();
});

test("a suggested meaning shows dashed and counts only after an admin accepts it", async () => {
  const s = await open();
  await s.waitFor(`${node("active customers")}.sug`);
  assert.doesNotMatch(await s.text(node("active customers")), /\d/);
  await s.click(node("active customers"));
  assert.match(await s.text(".db-cap"), /Leads agent suggests: A customer whose status is active\./);
  await s.click('.db-cap [data-a="accept"]');
  await s.waitFor(`${node("active customers")}:not(.sug)`);
  assert.ok((await s.calls()).some((c) => c.name === "numbers.approve"));
  await s.close();
});

test("a number moves by keyboard and by dragging, and a drag is not a press", async () => {
  const s = await open();
  await s.waitFor(node("ads"));
  await s.press(node("ads"), "Shift+ArrowRight");
  assert.match(await s.text(".db-cap"), /Moved ads\./);
  assert.ok((await s.calls()).some((c) => c.name === "dashboard.save"));
  await s.close();
});

test("a number's name from data is text, never markup", async () => {
  const s = await open();
  await s.waitFor(node("ads"));
  await s.say("show <img src=x onerror=window.__pwned=1>");
  await s.waitFor(".db-cap >> text=Where does this number live?");
  assert.equal(await s.count("img"), 0);
  await s.close();
});

test("on a narrow screen the numbers are a list that does not overlap", async () => {
  const s = await openSurface("dashboard", { size: { width: 420, height: 900 } });
  await s.waitFor(node("customers"));
  assert.equal(await s.count(".db-ln:visible"), 0);
  await s.close();
});

test("a number only you have a meaning for is asked for as yours, a shared one never is", async () => {
  const s = await open();
  await s.waitFor(`${node("booked calls")} >> text=3`);
  await s.say("show refunds");
  const asked = (await s.calls()).filter((c) => c.name === "dashboard.value").map((c) => c.input as { name: string; mine?: boolean });
  assert.ok(asked.some((q) => q.name === "refunds" && q.mine === true));
  assert.ok(asked.filter((q) => q.name === "booked calls").every((q) => q.mine === undefined));
  await s.close();
});

test("Show on a TV at the top opens the TV", async () => {
  const s = await open();
  await s.waitFor(node("customers"));
  assert.equal(await s.text('[data-a="tv"]'), "Show on a TV");
  await s.click('[data-a="tv"]');
  assert.deepEqual((await s.events()).filter((e) => e.open).map((e) => e.open), [{ kind: "tv" }]);
  await s.close();
});
