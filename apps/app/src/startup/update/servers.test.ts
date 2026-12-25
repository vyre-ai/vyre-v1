// The app never runs ahead of a server it talks to: which Spaces count, what holds an update, and that nothing reaches the shell's install while one is behind.
import test from "node:test";
import assert from "node:assert/strict";
import {
  DAY_MS,
  GONE_AFTER_DAYS,
  SIGNED_OUT_COUNTS_MS,
  aheadOf,
  askServers,
  followed,
  holdFor,
  markGone,
} from "./servers.ts";
import type { ServerAt } from "./servers.ts";
import { HeldUpdate, desktopUpdates, resetUpdateState, setUpdateState, updateState, updateWaiting } from "./store.ts";
import { decide } from "./model.ts";
import { clearStored, writeStored } from "../../shell/session/stored.ts";
import type { StoredSession } from "../../shell/session/stored.ts";
import { rememberSession, yourSpaces } from "../../shell/session/known-spaces.ts";

const at = (name: string, version: string | null, address = `https://${name.toLowerCase()}.example`): ServerAt => ({
  name,
  address,
  version,
});

test("an update waits for a server that is older, and for one that does not answer", () => {
  assert.equal(holdFor("2.0.0", "1.0.0", [at("Larkin", "1.0.0")]), "Larkin has to update first. It still runs Vyre 1.0.0.");
  assert.equal(holdFor("2.0.0", "1.0.0", [at("Larkin", null)]), "Larkin did not answer, so Vyre waits with the update.");
  assert.match(
    holdFor("2.0.0", "1.0.0", [at("Larkin", null), at("Larkin", "1.0.0")]) ?? "",
    /^Larkin has to update/,
    "the older one is named first",
  );
  assert.match(holdFor("2.0.0", "1.0.0", [at("Larkin", "2.0.0"), at("Larkin", "1.0.0")]) ?? "", /^Larkin/, "one is enough");
  assert.match(
    holdFor("2.0.0", "1.0.0", [at("Larkin", "2.0.0-beta.3")]) ?? "",
    /beta\.3/,
    "a beta is older than its release",
  );
  assert.equal(holdFor("2.0.0", "1.0.0", [at("Larkin", "2.0.0"), at("Larkin", "2.1.0")]), null);
  assert.equal(holdFor("2.0.0", "1.0.0", []), null, "signed in nowhere: nothing to wait for");
});

test("the server that comes with the app never holds the app's own update", () => {
  const here = "http://127.0.0.1:4700";
  assert.equal(holdFor("2.0.0", "1.0.0", [at("Mine", "1.0.0", here)]), null);
  assert.equal(holdFor("2.0.0", "1.0.0", [at("Mine", null, here)]), null);
  assert.equal(
    holdFor("2.0.1", "2.0.0", [at("Mine", "1.0.0", here)]),
    null,
    "stuck on an older version: only this update can repair it",
  );
  assert.match(
    holdFor("2.0.0", "1.0.0", [at("Other", "1.5.0", here)]) ?? "",
    /^Other/,
    "one that is newer than the app did not come with it, so it counts",
  );
});

const mem = () => {
  const d = new Map<string, string>();
  return {
    getItem: (k: string) => d.get(k) ?? null,
    setItem: (k: string, v: string) => void d.set(k, v),
    removeItem: (k: string) => void d.delete(k),
  };
};

test("a Space stops holding after seven days on which it was asked and never answered; one answer starts over", () => {
  const store = mem();
  const hold = (day: number, version: string | null = null, s: typeof store | null = store): string | null =>
    holdFor("2.0.0", "1.0.0", markGone([at("Old", version)], s, day * DAY_MS + 1000));
  for (let day = 1; day < GONE_AFTER_DAYS; day++) {
    for (let i = 0; i < 9; i++) assert.match(hold(day) ?? "", /did not answer/, "asking often on one day is one day");
  }
  assert.equal(hold(GONE_AFTER_DAYS), null);
  assert.match(hold(GONE_AFTER_DAYS, "1.0.0") ?? "", /has to update first/, "back, and older: it counts again");
  assert.match(hold(GONE_AFTER_DAYS + 1) ?? "", /did not answer/, "the count starts over");
  store.setItem("vyre.update.silent", "{broken");
  assert.match(hold(90) ?? "", /did not answer/);
  store.setItem("vyre.update.silent", JSON.stringify({ "https://old.example": 5 }));
  assert.match(hold(91) ?? "", /did not answer/);
  for (let day = 100; day < 120; day++)
    assert.match(hold(day, null, null) ?? "", /did not answer/, "nothing kept: it waits");
});

test("a computer that was off for a long time does not count the days it did not ask", () => {
  const store = mem();
  const row = [at("Larkin", null)];
  assert.ok(holdFor("2.0.0", "1.0.0", markGone(row, store, DAY_MS)));
  assert.ok(holdFor("2.0.0", "1.0.0", markGone(row, store, 60 * DAY_MS)), "two missed answers are not a week");
});

test("every Space opened in this app is asked, all at once, and an unreadable version is no answer", async () => {
  const asked: string[] = [];
  let open: () => void = () => undefined;
  const gate = new Promise<void>((r) => (open = r));
  const now = 100 * DAY_MS;
  const rows = [
    { name: "A", address: "https://a", state: "in", usedAt: 0 },
    { name: "B", address: "https://b", state: "in", usedAt: now },
    { name: "C", address: "https://c", state: "in", usedAt: now },
    { name: "Out", address: "https://out", state: "out", usedAt: now - SIGNED_OUT_COUNTS_MS },
    { name: "Left", address: "https://left", state: "out", usedAt: now - SIGNED_OUT_COUNTS_MS - 1 },
    { name: "Web", address: "https://web", state: "browser", usedAt: now },
  ];
  const all = askServers(
    rows,
    async (a) => {
      asked.push(a);
      await gate;
      if (a === "https://b") throw new Error("offline");
      return a === "https://c" ? "newest" : "1.0.0";
    },
    now,
  );
  assert.deepEqual(
    asked,
    ["https://a", "https://b", "https://c", "https://out"],
    "asked before the first one answered",
  );
  open();
  assert.deepEqual(
    (await all).map((s) => s.version),
    ["1.0.0", null, null, "1.0.0"],
  );
});

const session = {
  baseUrl: "https://mla.example",
  token: "t",
  personId: "p",
  marker: "m",
  def: {
    spaceId: "spc_1",
    name: "Larkin",
    kind: "team",
    kit: "k",
    skinDefault: "s",
    tint: ["a", "b"],
    counts: {},
    dots: {},
  },
} as unknown as StoredSession;

test("a Space whose sign-in ended still holds the update: signing in again must not find an app that is ahead", async () => {
  const store = mem();
  writeStored(session, store);
  rememberSession(session, store, DAY_MS);
  clearStored(store, session.baseUrl);
  const servers = await askServers(yourSpaces(store), async () => "1.0.0", 2 * DAY_MS);
  assert.match(holdFor("2.0.0", "1.0.0", servers) ?? "", /^Larkin has to update first/);
});

test("an app that is already ahead says so, and one that is not says nothing", () => {
  assert.equal(
    aheadOf("2.0.0", [at("Larkin", "2.0.0"), at("Larkin", "1.0.0")]),
    "Larkin still runs Vyre 1.0.0, and this app is 2.0.0. Some things may not work until Larkin updates.",
  );
  assert.equal(aheadOf("2.0.0", [at("Larkin", "2.0.0"), at("Larkin", null)]), null);
});

test("the app says nothing about its own server on this computer, whatever that one reports", () => {
  const own = at("Personal", "0.0.0-dev", "http://127.0.0.1:8420");
  assert.equal(aheadOf("2.0.0", [own]), null);
  assert.match(aheadOf("2.0.0", [own, at("Larkin", "1.0.0")]) ?? "", /^Larkin still runs Vyre 1\.0\.0/);
});

const shell = (version: string | null = "2.0.0", phase = "available") => {
  const calls: string[] = [];
  return {
    calls,
    tauri: {
      core: {
        invoke: async (cmd: string) => (calls.push(cmd), { current: "1.0.0", channel: "stable", version, phase }),
      },
    },
  };
};

test("a held update is found but never offered, started or installed", async () => {
  resetUpdateState();
  const { calls, tauri } = shell();
  const u = desktopUpdates(tauri, async () => [at("Larkin", "1.0.0")])!;
  for (const check of [await u.startup(0), await u.check()]) {
    assert.match(check.hold ?? "", /^Larkin has to update first/);
    assert.equal(decide(check, true), "none");
    assert.equal(decide(check, false), "none");
    assert.equal(updateWaiting({ check, installing: false }), false);
  }
  await assert.rejects(u.install(), (e) => e instanceof HeldUpdate && /^Larkin has to update first/.test(e.message));
  assert.ok(!calls.includes("install_desktop_update"), "the shell was never told to install");
  resetUpdateState();
});

test("install asks again: a server that went back since the check stops it, and Settings hears why", async () => {
  resetUpdateState();
  const { calls, tauri } = shell();
  let version = "2.0.0";
  const u = desktopUpdates(tauri, async () => [at("Larkin", version)])!;
  const check = await u.startup(0);
  assert.equal(check.hold, undefined);
  setUpdateState({ check });
  version = "1.0.0";
  await assert.rejects(u.install(), HeldUpdate);
  assert.ok(!calls.includes("install_desktop_update"));
  assert.match(updateState().check?.hold ?? "", /^Larkin/);
  version = "2.0.0";
  await u.install();
  assert.ok(calls.includes("install_desktop_update"), "once the server is there it goes on");
  resetUpdateState();
});

test("install does not start when the shell cannot say which version it would put on, unless no Space is signed in", async () => {
  const { calls, tauri } = shell(null, "checking");
  await assert.rejects(desktopUpdates(tauri, async () => [at("Larkin", "2.0.0")])!.install(), HeldUpdate);
  assert.ok(!calls.includes("install_desktop_update"));
  await desktopUpdates(tauri, async () => [])!.install();
  assert.ok(calls.includes("install_desktop_update"));
});

test("as it is wired in the app: a saved sign-in, its server on 1.0.0, and nothing is installed", async () => {
  resetUpdateState();
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const realFetch = globalThis.fetch;
  const store = mem();
  const asked: string[] = [];
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  globalThis.fetch = (async (url: string | URL | Request) => {
    asked.push(String(url));
    return Response.json({ ok: true, roles: ["space"], space: "spc_1", version: "1.0.0" });
  }) as typeof fetch;
  try {
    writeStored(session, store);
    const { calls, tauri } = shell();
    const u = desktopUpdates(tauri)!;
    assert.match((await u.startup(0)).hold ?? "", /^Larkin has to update first/);
    await assert.rejects(u.install(), HeldUpdate);
    assert.ok(!calls.includes("install_desktop_update"));
    assert.ok(asked.length > 0 && asked.every((x) => x.startsWith("https://mla.example/")));
  } finally {
    globalThis.fetch = realFetch;
    if (had) Object.defineProperty(globalThis, "localStorage", had);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
    resetUpdateState();
  }
});

test("whom an app follows: a beta only when every Space runs one, and then the oldest of them", () => {
  assert.equal(followed("2.0.0", [at("Larkin", "2.1.0-beta.4")]), "2.1.0-beta.4");
  assert.equal(
    followed("2.0.0", [at("Larkin", "2.1.0-beta.10"), at("Larkin", "2.1.0-beta.9")]),
    "2.1.0-beta.9",
    "never ahead of the slower one",
  );
  assert.equal(followed("2.0.0", [at("Larkin", "2.1.0-beta.4"), at("Larkin", "2.0.0")]), null, "one is on the release");
  assert.equal(followed("2.0.0", [at("Larkin", "2.1.0-beta.4"), at("Larkin", "2.1.0")]), null, "also when it is newer");
  assert.equal(followed("2.0.0", [at("Larkin", "2.1.0-beta.4"), at("Larkin", null)]), null, "one does not answer");
  assert.equal(followed("2.0.0", [at("Larkin", "2.0.1")]), null, "releases go the way they always did");
  assert.equal(followed("2.0.0", []), null);
  assert.equal(followed("2.1.0-beta.4", [at("Larkin", "2.1.0-beta.4")]), null, "already there");
  assert.equal(followed("2.1.0-beta.4", [at("Larkin", "2.0.0")]), null, "never back to an older version");
  assert.equal(followed("2.1.0-beta.4", [at("Larkin", "2.1.0")]), "2.1.0", "from a beta to its release");
  assert.equal(followed("2.1.0-beta.4", [at("Larkin", "2.1.0"), at("Larkin", "2.1.0-beta.6")]), "2.1.0-beta.6");
});

test("a Space closed for good and the app's own server on this computer do not decide which way the app goes", () => {
  const beta = at("Larkin", "2.1.0-beta.4");
  assert.equal(followed("2.0.0", [beta, { ...at("Old", null), gone: true }]), "2.1.0-beta.4");
  assert.equal(followed("2.0.0", [beta, at("Mine", "2.0.0", "http://127.0.0.1:4317")]), "2.1.0-beta.4");
  assert.equal(followed("2.0.0", [at("Mine", "2.0.0", "http://127.0.0.1:4317")]), null);
});

/** A shell on `current` that finds `own` in its own channel, and a followed version when `there` has it. One in `betaKey` is out but not signed for this app: the shell answers that nothing is new. */
const channels = (current: string, own: string | null, there: readonly string[], betaKey: readonly string[] = []) => {
  const calls: unknown[] = [];
  let found = own;
  return {
    calls,
    tauri: {
      core: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          calls.push(args?.["follow"] === undefined ? cmd : `${cmd} ${String(args["follow"])}`);
          if (cmd === "check_desktop_update") {
            const follow = args?.["follow"];
            if (follow === undefined) found = own;
            else if (there.includes(String(follow))) found = String(follow);
            else if (betaKey.includes(String(follow))) found = null;
            else throw new Error("Couldn't reach the update server.");
          }
          return { current, channel: "stable", version: found, phase: found ? "available" : "none" };
        },
      },
    },
  };
};

test("every Space on a beta the release key signed: the app goes to exactly that beta, at the start and from Settings", async () => {
  for (const how of ["startup", "check"] as const) {
    resetUpdateState();
    const { calls, tauri } = channels("2.0.0", null, ["2.1.0-beta.4", "2.1.0-beta.5"]);
    const u = desktopUpdates(tauri, async () => [at("Larkin", "2.1.0-beta.4")])!;
    const check = how === "startup" ? await u.startup(50) : await u.check();
    assert.equal(check.version, "2.1.0-beta.4", how);
    assert.equal(check.hold, undefined);
    assert.equal(decide(check, true), "update");
    await u.install();
    assert.equal(calls.at(-1), "install_desktop_update");
  }
  resetUpdateState();
});

test("a newer release for others does not keep the app from the beta its Spaces run", async () => {
  const { tauri } = channels("2.0.0", "2.0.1", ["2.1.0-beta.4"]);
  const u = desktopUpdates(tauri, async () => [at("Larkin", "2.1.0-beta.4")])!;
  assert.equal((await u.startup(50)).version, "2.1.0-beta.4");
});

test("a beta that is not signed for a release app takes nothing away: the release it found is offered, and is what gets installed", async () => {
  for (const how of ["startup", "check"] as const) {
    resetUpdateState();
    const { tauri } = channels("2.0.0", "2.0.1", [], ["2.1.0-beta.4"]);
    const u = desktopUpdates(tauri, async () => [at("Larkin", "2.1.0-beta.4")])!;
    const check = how === "startup" ? await u.startup(50) : await u.check();
    assert.equal(check.version, "2.0.1", how);
    const held = (await tauri.core.invoke("startup_update", { waitMs: 0 })) as { version: string | null };
    assert.equal(held.version, "2.0.1", "the shell installs what it holds");
  }
  const { tauri } = channels("2.0.0", null, [], ["2.1.0-beta.4"]);
  assert.equal((await desktopUpdates(tauri, async () => [at("Larkin", "2.1.0-beta.4")])!.check()).phase, "none", "and it is not moved to the beta");
  resetUpdateState();
});

test("one Space on the release: the shell is never asked for a beta", async () => {
  const { calls, tauri } = channels("2.0.0", null, ["2.1.0-beta.4"]);
  const u = desktopUpdates(tauri, async () => [at("Larkin", "2.1.0-beta.4"), at("Larkin", "2.0.0")])!;
  assert.equal((await u.startup(50)).phase, "none");
  assert.equal((await u.check()).phase, "none");
  assert.deepEqual(calls, ["startup_update", "check_desktop_update"]);
});

test("the version of the Spaces is not there for this computer yet: nothing happens and nothing fails", async () => {
  const { tauri } = channels("2.0.0", null, []);
  const u = desktopUpdates(tauri, async () => [at("Larkin", "2.1.0-beta.4")])!;
  assert.equal((await u.startup(50)).phase, "none");
  assert.equal((await u.check()).phase, "none");
});

test("a Space that never answers does not hold the start: the app opens and the answer may come later", async () => {
  const { tauri } = channels("2.0.0", null, []);
  const u = desktopUpdates(tauri, () => new Promise(() => undefined))!;
  assert.equal((await u.startup(5)).phase, "checking");
});
