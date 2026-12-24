// The Space's own socket as the third route to a person's Chrome (lib/personal-chrome-socket.ts) and how the routes are chosen per person (composePorts).
import test from "node:test";
import assert from "node:assert/strict";
import type { ChromeBridge } from "../chrome-bridge.ts";
import type { PersonalChrome } from "../personal-chrome.ts";
import { composePorts } from "../personal-chrome-remote.ts";
import { createSocketRoute } from "../personal-chrome-socket.ts";

const SPACE = "spc_a";

/** The bridge of one extension on a socket: what it was asked, and whether its person opened it to agents. */
function fakeBridge(label: string, open: string[] | null) {
  const asked: string[] = [];
  const bridge = {
    connected: 1,
    get opened() {
      return open ? { spaces: open, mode: "personal" as const } : null;
    },
    async callTool(c: { tool: string }) {
      asked.push(`${label}:${c.tool}`);
      return { ok: true, from: label };
    },
    dropHeld() {
      asked.push(`${label}:drop`);
      return 1;
    },
    jobDone() {},
    takeOver() {},
    watch() {},
  } as unknown as ChromeBridge;
  return { bridge, asked };
}

function route(people: Record<string, { bridge: ChromeBridge; space?: string }>) {
  return createSocketRoute({
    bridgeOf: (p) => people[p]?.bridge ?? null,
    sessionOf: (p) => (people[p] ? { person: p, space: people[p]!.space ?? SPACE } : null),
    agentName: async (id) => id,
  });
}
const ask = { tool: "chrome_snapshot", args: {}, agent: { id: "agt_x", name: "x" }, space: SPACE, timeoutMs: 1000 };

test("a person's Chrome on the Space's socket is served only after they opened it, for their own Space, and a call goes to their extension and nobody's else", async () => {
  const dana = fakeBridge("dana", [SPACE]);
  const omar = fakeBridge("omar", [SPACE]);
  const closed = fakeBridge("sam", null);
  const other = fakeBridge("lee", ["spc_elsewhere"]);
  const r = route({ usr_dana: dana, usr_omar: omar, usr_sam: closed, usr_lee: other });
  assert.equal(await r.port.available({ space: SPACE, person: "usr_dana" }), true);
  assert.equal(await r.port.available({ space: SPACE, person: "usr_sam" }), false, "not opened to agents");
  assert.equal(await r.port.available({ space: SPACE, person: "usr_lee" }), false, "opened for another Space");
  assert.equal(await r.port.available({ space: SPACE, person: "usr_nobody" }), false, "no extension on the socket");
  assert.equal(await r.port.available({ space: "spc_b", person: "usr_dana" }), false, "not this Space");
  assert.deepEqual(await r.port.call({ ...ask, person: "usr_omar" }), { ok: true, from: "omar" });
  assert.deepEqual(await r.port.call({ ...ask, person: "usr_dana" }), { ok: true, from: "dana" });
  assert.deepEqual([dana.asked, omar.asked], [["dana:chrome_snapshot"], ["omar:chrome_snapshot"]]);
  await assert.rejects(r.port.call(ask), (e: { code?: string }) => e.code === "offline", "a call that names no person is not served");
  await assert.rejects(r.port.call({ ...ask, person: "usr_nobody" }), (e: { code?: string }) => e.code === "offline");
});

test("the routes are chosen per person: the desktop route first, the socket only where the others have nothing, and one person's route never serves another's", async () => {
  const log: string[] = [];
  const stub = (label: string, who: string[]): PersonalChrome => ({
    async available(a) {
      return who.includes(a.person);
    },
    async call(a) {
      log.push(`${label}:${a.person ?? "-"}`);
      return { via: label };
    },
    held: async () => null,
    frame: () => null,
    plan: () => null,
    drop() {},
    jobDone() {},
    takeOver() {},
    watch() {},
  });
  const port = composePorts(stub("desktop", ["usr_dana"]), stub("link", []), stub("socket", ["usr_dana", "usr_omar"]));
  assert.equal(await port.available({ space: SPACE, person: "usr_dana" }), true);
  assert.equal(await port.available({ space: SPACE, person: "usr_omar" }), true);
  assert.equal(await port.available({ space: SPACE, person: "usr_zed" }), false);
  // Dana is on the desktop route even though the socket would say yes too; Omar, with nothing else, is on the socket; each call follows its own person
  assert.deepEqual(await port.call({ ...ask, person: "usr_omar" }), { via: "socket" });
  assert.deepEqual(await port.call({ ...ask, person: "usr_dana" }), { via: "desktop" });
  assert.deepEqual(await port.call({ ...ask, person: "usr_omar" }), { via: "socket" });
  assert.deepEqual(log, ["socket:usr_omar", "desktop:usr_dana", "socket:usr_omar"]);
});
