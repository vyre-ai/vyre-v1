// The page of an agent's browser in the live view: a person who has the controls goes to an address, back, forward and reloads, and everybody who watches hears where the page is. The browser is a stand-in for its DevTools;
// the view server is the real one, over a real socket.
import test from "node:test";
import assert from "node:assert/strict";
import { START, world } from "./sbrowser.view-kit.ts";
import type { Msg } from "./sbrowser.view-kit.ts";

test("a person with the controls goes to an address, back, forward and reloads, and the view says where the page is each time", async (t) => {
  const w = await world(t, [START, "https://a.example/"]);
  const v = await w.watch();
  const has = (m: Msg): unknown => [m.url, m.back, m.forward];
  assert.deepEqual(has(await v.page("https://a.example/")), ["https://a.example/", true, false], "at once when the view opens");
  assert.equal((await v.ask({ t: "go", to: "url", url: "https://b.example/x?q=1#two" })).t, "ack");
  assert.deepEqual(has(await v.page("https://b.example/x?q=1#two")), ["https://b.example/x?q=1#two", true, false]);
  v.msgs.length = 0;
  assert.equal((await v.ask({ t: "go", to: "back" })).t, "ack");
  assert.deepEqual(has(await v.page("https://a.example/")), ["https://a.example/", true, true]);
  assert.equal((await v.ask({ t: "go", to: "forward" })).t, "ack");
  await v.page("https://b.example/x?q=1#two");
  assert.equal((await v.ask({ t: "go", to: "reload" })).t, "ack");
  assert.deepEqual(w.tab.sent.map((s) => s[0]), ["Page.navigate", "Page.navigateToHistoryEntry", "Page.navigateToHistoryEntry", "Page.reload"]);
});

test("where the page is now is told before the move is answered, so nobody has to guess how long to wait", async (t) => {
  const w = await world(t, [START]);
  const v = await w.watch();
  await v.page("");
  v.msgs.length = 0;
  w.tab.late = true;
  await v.ask({ t: "go", to: "url", url: "https://b.example/" });
  const answer = v.msgs.findIndex((m) => m.t === "ack");
  assert.equal(v.msgs.slice(0, answer).findLast((m) => m.t === "page")?.url, "https://b.example/", JSON.stringify(v.msgs));
});

test("the record of what the person did says that they went somewhere, never where", async (t) => {
  const w = await world(t, [START]);
  const v = await w.watch();
  await v.ask({ t: "go", to: "url", url: "https://b.example/?token=hush" });
  assert.deepEqual(w.log, [{ type: "go", by: "person", to: "url" }]);
});

test("without the controls the page does not move", async (t) => {
  const w = await world(t, [START, "https://a.example/"]);
  const v = await w.watch();
  w.taken = false;
  for (const m of [{ to: "url", url: "https://b.example/" }, { to: "back" }, { to: "forward" }, { to: "reload" }]) assert.equal((await v.ask({ t: "go", ...m })).t, "refused");
  assert.deepEqual(w.tab.sent, []);
});

test("only a web address is gone to", async (t) => {
  const w = await world(t, [START]);
  const v = await w.watch();
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "chrome://settings", "view-source:https://a.example/", "a.example", "", 7, `https://a.example/${"x".repeat(2000)}`])
    assert.equal((await v.ask({ t: "go", to: "url", url })).t, "refused", String(url).slice(0, 40));
  assert.equal((await v.ask({ t: "go", to: "away" })).t, "refused");
  assert.equal((await v.ask({ t: "go" })).t, "refused");
  assert.deepEqual(w.tab.sent, []);
});

test("back on the first page and forward on the last do nothing and are no failure", async (t) => {
  const w = await world(t, ["https://a.example/"]);
  const v = await w.watch();
  assert.equal((await v.ask({ t: "go", to: "back" })).t, "ack");
  assert.equal((await v.ask({ t: "go", to: "forward" })).t, "ack");
  assert.deepEqual(w.tab.sent, []);
});

test("a site that is slow to answer is no failure, a browser that is gone is", async (t) => {
  const w = await world(t, [START]);
  const v = await w.watch();
  w.tab.slow = true;
  assert.equal((await v.ask({ t: "go", to: "url", url: "https://slow.example/" })).t, "ack");
  w.tab.fail = new Error("the browser connection is closed");
  assert.equal((await v.ask({ t: "go", to: "reload" })).t, "refused");
});

test("who only watches never reads the part of an address that can carry a key; a name and password in it nobody reads", async (t) => {
  const w = await world(t, ["https://dana:hush@a.example/in?token=hush#hush"]);
  w.taken = false;
  await (await w.watch()).page("https://a.example/in");
  w.taken = true;
  const v = await w.watch();
  await v.page("https://a.example/in?token=hush#hush");
});

test("who takes over reads the whole address on the view that is open already", async (t) => {
  const w = await world(t, ["https://a.example/in?token=hush"]);
  w.taken = false;
  const v = await w.watch();
  await v.page("https://a.example/in");
  w.taken = true;
  await w.hub.tellPage(); // browserd asks for this when somebody takes over (main.ts)
  await v.page("https://a.example/in?token=hush");
});

test("the start page, a file and an empty tab have no address to show", async (t) => {
  for (const url of [START, "file:///data/profiles/agt_dex/x.pdf", "about:blank", "chrome://newtab/"]) {
    const w = await world(t, [url]);
    assert.equal((await (await w.watch()).page("")).url, "", url);
  }
});

test("a move inside the page is told, one of a frame in the page is not, and many at once end with the last", async (t) => {
  const w = await world(t, ["https://a.example/"]);
  const v = await w.watch();
  await v.page("https://a.example/");
  w.land("https://a.example/two");
  w.tell("Page.frameNavigated", { frame: { id: "ad", parentId: "main" } });
  assert.equal((await v.ask({ t: "move", x: 1, y: 1 })).t, "ack");
  assert.equal(v.msgs.some((m) => m.url === "https://a.example/two"), false, "a frame in the page is not the page");
  w.tell("Page.navigatedWithinDocument", { frameId: "main" });
  await v.page("https://a.example/two");
  for (let i = 0; i < 20; i++) {
    w.land(`https://a.example/n${i}`);
    w.moved();
  }
  await v.page("https://a.example/n19");
  assert.equal(v.msgs.findLast((m) => m.t === "page")!.url, "https://a.example/n19");
});

test("a browser that can not say where it is for a moment after a page change is asked again: the address never stays behind, and back still goes back", async (t) => {
  const w = await world(t, ["https://a.example/"]);
  const v = await w.watch();
  await v.page("https://a.example/");
  w.tab.unready = 3;
  w.land("https://b.example/");
  w.moved();
  await v.page("https://b.example/");
  w.tab.unready = 3;
  assert.equal((await v.ask({ t: "go", to: "back" })).t, "ack");
  await v.page("https://a.example/");
});
