// The sentence a person reads when the app and a server are not on the same version: shown over any screen, put away once, not said again.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf } from "../../../../../ui/src/testing/dom.ts";
import { StartupUpdate } from "./StartupUpdate.tsx";
import { ServerLine } from "./ServerLine.tsx";
import { HeldUpdate, resetUpdateState, setUpdateState } from "./store.ts";
import type { DesktopUpdates } from "./store.ts";
import type { Store, UpdateCheck } from "./model.ts";
import { openSpace } from "../../shell/session/open-space.ts";
import { rememberSession } from "../../shell/session/known-spaces.ts";
import type { StoredSession } from "../../shell/session/stored.ts";

// the look for a newer version while the app is open comes back every ten minutes: here only when a test says so
mock.timers.enable({ apis: ["setInterval"] });

const mem = (): Store => {
  const d = new Map<string, string>();
  return { getItem: (k) => d.get(k) ?? null, setItem: (k, v) => void d.set(k, v), removeItem: (k) => void d.delete(k) };
};
const HOLD = "Larkin has to update first. It still runs Vyre 1.0.0.";
const check = (o: Partial<UpdateCheck> = {}): UpdateCheck => ({
  phase: "available",
  current: "1.0.0",
  channel: "stable",
  version: "2.0.0",
  notes: null,
  checkedAt: 1,
  ...o,
});
const updates = (c: UpdateCheck, install: () => Promise<void>): DesktopUpdates => ({
  startup: async () => c,
  check: async () => c,
  install,
  stopNow: async () => undefined,
  later: async () => undefined,
});
const none = async () => [];
const larkin = async () => [{ name: "Larkin", address: "https://larkin", version: "1.0.0" }];

async function run(f: () => Promise<void>): Promise<void> {
  const restore = installDom();
  resetUpdateState();
  const leave = openSpace.enter("https://larkin");
  try {
    await f();
  } finally {
    leave();
    restore();
    resetUpdateState();
  }
}

test("a held update opens Vyre at once and installs nothing", () =>
  run(async () => {
    let installs = 0;
    const root = await mount(
      createRoot,
      <StartupUpdate updates={updates(check({ hold: HOLD }), async () => void installs++)} store={mem()}>
        <div data-testid="inside" />
      </StartupUpdate>,
    );
    await flush();
    assert.ok(find(root, "inside"));
    assert.equal(find(root, "updating-screen"), null);
    assert.equal(installs, 0);
  }));

test("held at the last moment: the Updating screen gives way to Vyre, not to a failed install", () =>
  run(async () => {
    const root = await mount(
      createRoot,
      <StartupUpdate
        updates={updates(check(), async () => {
          throw new HeldUpdate(HOLD);
        })}
        store={mem()}
      >
        <div data-testid="inside" />
      </StartupUpdate>,
    );
    await flush();
    assert.ok(find(root, "inside"));
    assert.equal(find(root, "updating-screen"), null);
  }));

test("an app already ahead says it once, and not again after OK", () =>
  run(async () => {
    const store = mem();
    setUpdateState({ check: check({ phase: "none", current: "2.0.0", version: null }) });
    const root = await mount(createRoot, <ServerLine store={store} ask={larkin} />);
    await flush();
    assert.match(textOf(find(root, "server-line")), /Larkin still runs Vyre 1\.0\.0, so some things here may not work\. The owner of Larkin can update it\./);
    await act(async () => press(find(root, "server-line-ok")));
    assert.equal(find(root, "server-line"), null);
    const again = await mount(createRoot, <ServerLine store={store} ask={larkin} />);
    await flush();
    assert.equal(find(again, "server-line"), null);
  }));

test("nothing to say, or no desktop app: no line", () =>
  run(async () => {
    const root = await mount(createRoot, <ServerLine store={mem()} ask={none} />);
    assert.equal(find(root, "server-line"), null);
    await act(async () => setUpdateState({ check: check({ phase: "none", version: null }) }));
    await flush();
    assert.equal(find(root, "server-line"), null);
  }));

test("signing in to an older Space later says it then, not at the next start", () =>
  run(async () => {
    const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { value: mem(), configurable: true });
    try {
      let asked = 0;
      let signedIn = false;
      const ask = async () => (asked++, signedIn ? await larkin() : []);
      setUpdateState({ check: check({ phase: "none", current: "2.0.0", version: null }) });
      const root = await mount(createRoot, <ServerLine store={mem()} ask={ask} />);
      await flush();
      assert.equal(find(root, "server-line"), null);
      const session = {
        baseUrl: "https://larkin",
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
      signedIn = true;
      await act(async () => rememberSession(session));
      await flush();
      assert.match(textOf(find(root, "server-line")), /Larkin still runs Vyre 1\.0\.0/);
      await act(async () => rememberSession(session));
      assert.equal(asked, 2, "opening the same Space again asks nobody");
    } finally {
      if (had) Object.defineProperty(globalThis, "localStorage", had);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }));

test("nothing shows until the Spaces were asked, and then why the update waits for the open one", () =>
  run(async () => {
    setUpdateState({ check: check() });
    let answer: (s: Awaited<ReturnType<typeof larkin>>) => void = () => undefined;
    const slow = (): ReturnType<typeof larkin> => new Promise((r) => (answer = r));
    const root = await mount(createRoot, <ServerLine store={mem()} ask={slow} />);
    await flush();
    assert.ok(find(root, "server-line") === null, "a sentence shows before the Spaces were asked");
    await act(async () => answer(await larkin()));
    await flush();
    assert.match(textOf(find(root, "server-line")), /Larkin has to update first/);
  }));

test("a notice about a Space shows only while that Space is open", () =>
  run(async () => {
    setUpdateState({ check: check({ phase: "none", current: "2.0.0", version: null }) });
    const root = await mount(createRoot, <ServerLine store={mem()} ask={larkin} />);
    await flush();
    assert.ok(find(root, "server-line"));
    for (const elsewhere of ["https://other", "http://127.0.0.1:8420"]) {
      let leave = (): void => undefined;
      await act(async () => void (leave = openSpace.enter(elsewhere)));
      assert.equal(find(root, "server-line"), null, elsewhere);
      await act(async () => leave());
      assert.equal(find(root, "server-line"), null, "no Space open");
    }
    await act(async () => void openSpace.enter("https://larkin"));
    assert.ok(find(root, "server-line"), "back in it");
  }));
