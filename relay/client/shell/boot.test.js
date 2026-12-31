// @ts-check
import test from "node:test";
import assert from "node:assert/strict";

/** Just enough of the relay\x27s first page for its script: a status line, a box for the link, and an empty key store. */
function firstVisit(host = "lakeside.vyre.run") {
  /** @type {Map<string, any>} */ const byId = new Map();
  /** @type {any[]} */ const made = [];
  const node = () => ({ textContent: "", style: {}, value: "", children: /** @type {any[]} */ ([]), setAttribute() {}, append(/** @type {any[]} */ ...c) {
    for (const x of c) if (x.id) byId.set(x.id, x);
  } });
  byId.set("s", node());
  byId.set("m", node());
  /** @type {string[]} */ const went = [];
  const later = (/** @type {any} */ result) => {
    /** @type {any} */ const r = { result };
    queueMicrotask(() => r.onsuccess?.());
    return r;
  };
  const g = /** @type {any} */ (globalThis);
  Object.assign(g, {
    document: { getElementById: (/** @type {string} */ id) => byId.get(id) ?? null, createElement: () => (made.push(node()), made.at(-1)) },
    location: { host, hash: "", pathname: "/", search: "", reload: () => went.push("reload") },
    history: { replaceState: (/** @type {any} */ _s, /** @type {any} */ _t, /** @type {string} */ to) => went.push(to) },
    indexedDB: { open: () => later({ transaction: () => ({ objectStore: () => ({ get: () => later(undefined) }) }), close() {} }) },
    fetch: async () => ({ json: async () => ({ name: "lakeside" }) }),
  });
  return {
    status: () => byId.get("s").textContent,
    async paste(/** @type {string} */ link) {
      byId.get("k").value = link;
      made.find((n) => n.textContent === "Continue").onclick();
    },
    went,
    ready: async () => {
      while (!byId.has("k")) await new Promise((done) => setImmediate(done));
    },
  };
}

test("the relay\x27s first page takes a link to this Space only: a link to another Space is refused and the browser stays where it is", async () => {
  const page = firstVisit();
  await import("./boot.js");
  await page.ready();
  assert.equal(page.status(), "Open this Space from its link");
  const key = "A".repeat(43);
  await page.paste(`https://elsewhere.vyre.run/#box=${key}`);
  assert.equal(page.status(), "That link is for a different Space.");
  assert.deepEqual(page.went, [], "no address is taken over and nothing reloads");
  await page.paste("https://lakeside.vyre.run/chat");
  assert.match(page.status(), /has no key for this Space/);
  await page.paste(`https://lakeside.vyre.run/#box=${key}`);
  assert.deepEqual(page.went, [`/#box=${key}`, "reload"]);
});
