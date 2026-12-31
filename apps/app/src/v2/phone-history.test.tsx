// Promise: the phone's Back takes one step per screen: no double entry for a double tap, none left over from an open sheet, and none back to a screen just left by the Back on the screen.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { flush, installDom } from "../../../../ui/src/testing/dom.ts";
import { createRegistry } from "../../../../ui/src/v2/registry.ts";
import type { Surface, SurfaceCtx } from "../../../../ui/src/v2/surface.ts";
import { V2Route } from "./V2Route.tsx";

interface Entry { state: unknown; path: string }

/** A narrow window whose history can be counted. */
function browser(path: string): { stack: Entry[]; path(): string; sheet(): void } {
  const g = globalThis as Record<string, unknown>;
  const pops = new Set<() => void>();
  const stack: Entry[] = [{ state: null, path }];
  const location = { pathname: path, search: "" };
  g["location"] = location;
  const history = {
    get state() {
      return stack.at(-1)!.state;
    },
    pushState(state: unknown, _t: string, url: string) {
      stack.push({ state, path: url });
      location.pathname = url;
    },
    replaceState(state: unknown, _t: string, url: string) {
      stack[stack.length - 1] = { state, path: url };
      location.pathname = url;
    },
    back() {
      stack.pop();
      location.pathname = stack.at(-1)!.path;
      for (const f of pops) f();
    },
  };
  g["history"] = history;
  g["matchMedia"] = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  g["addEventListener"] = (t: string, f: () => void) => void (t === "popstate" && pops.add(f));
  g["removeEventListener"] = (_t: string, f: () => void) => void pops.delete(f);
  // the step an open sheet holds (ui/src/v2/layers.ts)
  const sheet = (): void => history.pushState({ ...(history.state as object | null), v2layer: 1 }, "", location.pathname);
  return { stack, path: () => location.pathname, sheet };
}

const saved = ["location", "history", "matchMedia", "addEventListener", "removeEventListener"];
async function onPhone(path: string, run: (w: ReturnType<typeof browser>, open: (t: object) => Promise<void>) => Promise<void>): Promise<void> {
  const g = globalThis as Record<string, unknown>;
  const before = saved.map((k) => [k, g[k]] as const);
  const undo = installDom();
  try {
    const w = browser(path);
    let press = (_t: object): void => undefined;
    const reg = createRegistry();
    const surface = (name: string) => ({
      load: async () => ({
        mount: (_el: unknown, ctx: SurfaceCtx): Surface => {
          if (name === "phone") press = (t) => ctx.onOpen(t as never);
          return { update: () => undefined, unmount: () => undefined };
        },
      }),
    });
    // the route draws the list of surfaces unless the shell is among them
    for (const n of ["shell", "phone"]) reg.add(n, n, surface(n));
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await act(async () => void (await flush()));
    await run(w, async (t) => act(async () => press(t)));
    await act(async () => r.render(<></>));
  } finally {
    undo();
    for (const [k, v] of before) g[k] = v;
  }
}

test("the same row tapped twice is one history entry", async () => {
  await onPhone("/v2", async (w, open) => {
    await open({ kind: "project", id: "calls" });
    await open({ kind: "project", id: "calls" });
    assert.equal(w.stack.length, 2);
    await open({ kind: "thread", id: "calls:v3" });
    await open({ kind: "thread", id: "calls:v3" });
    assert.equal(w.stack.length, 3);
  });
});

test("after a direct link, the Back on the screen puts Home in its place", async () => {
  await onPhone("/v2/p/calls/t/v3", async (w, open) => {
    await open({ kind: "back" });
    assert.equal(w.path(), "/v2");
    assert.deepEqual(w.stack.map((e) => e.path), ["/v2"]);
  });
});

test("a row pressed on an open sheet takes the sheet's step, so Back stops once", async () => {
  await onPhone("/v2", async (w, open) => {
    await open({ kind: "project", id: "calls" });
    w.sheet();
    await open({ kind: "thread", id: "calls:v3" });
    assert.deepEqual(w.stack.map((e) => e.path), ["/v2", "/v2/p/calls", "/v2/p/calls/t/v3"]);
  });
});
