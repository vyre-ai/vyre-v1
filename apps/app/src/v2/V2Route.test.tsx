// The /v2 route and V2Surface: the list of registered surfaces, the shell taking over when it is registered, and a surface mounted into the component's own element.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, textOf } from "../../../../ui/src/testing/dom.ts";
import type { Node } from "../../../../ui/src/testing/dom.ts";
import { createRegistry } from "../../../../ui/src/v2/registry.ts";
import type { Surface } from "../../../../ui/src/v2/surface.ts";
import { ShellRuntimeProvider } from "../shell/providers/runtime.tsx";
import type { ShellRuntime } from "../shell/providers/runtime.tsx";
import { V2Route } from "./V2Route.tsx";
import { V2Surface } from "./V2Surface.tsx";
import type { SurfaceCtx } from "../../../../ui/src/v2/surface.ts";

const at = (pathname: string, search = ""): void => {
  (globalThis as Record<string, unknown>)["location"] = { pathname, search };
};

test("with nothing registered the list says so", async () => {
  const undo = installDom();
  try {
    at("/v2");
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={createRegistry()} />));
    assert.match(textOf(r.container as unknown as Node), /No surface is registered yet/);
  } finally {
    undo();
  }
});

test("the list shows every registered surface with a link to it, and to no sample data", async () => {
  const undo = installDom();
  try {
    at("/v2");
    const reg = createRegistry();
    reg.add("mail", "Mail", { load: async () => ({ mount: (): Surface => ({ update() {}, unmount() {} }) }) });
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    const out = JSON.stringify((r.container as unknown as Node).children, (k, v) => (k === "ref" ? undefined : v));
    assert.match(out, /\/v2\/mail/);
    assert.doesNotMatch(out, /sample/i);
    assert.match(textOf(r.container as unknown as Node), /Mail/);
  } finally {
    undo();
  }
});

test("a registered shell takes over /v2; a named address opens that surface instead", async () => {
  const undo = installDom();
  try {
    const reg = createRegistry();
    const load = async () => ({ mount: (): Surface => ({ update() {}, unmount() {} }) });
    reg.add("shell", "Shell", { load });
    reg.add("mail", "Mail", { load });
    at("/v2");
    let r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    assert.ok(find(r.container as unknown as Node, "v2-surface"));
    assert.doesNotMatch(textOf(r.container as unknown as Node), /Vyre 2.0 surfaces/);
    at("/v2/mail", "?theme=dark");
    r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    assert.equal(
      (find(r.container as unknown as Node, "v2-surface")?.props as Record<string, unknown>)["data-theme"],
      "dark",
    );
  } finally {
    undo();
  }
});

test("V2Surface mounts its surface into its own element and unmounts it with the component", async () => {
  const undo = installDom();
  try {
    const log: string[] = [];
    const reg = createRegistry();
    reg.add("probe", "Probe", {
      load: async () => ({
        mount: (el, ctx): Surface => {
          log.push(`mount ${ctx.view} ${ctx.theme}`);
          return {
            update: (c) => void log.push(`update ${JSON.stringify(c)}`),
            unmount: () => void log.push("unmount"),
          };
        },
      }),
    });
    const r = createRoot();
    await act(async () => r.render(<V2Surface name="probe" view="a" theme="light" registry={reg} />));
    await flush();
    assert.ok(log.length, "the surface mounted into the element React gave the component");
    assert.deepEqual(log, ["mount a light"]);
    await act(async () => r.render(<V2Surface name="probe" view="b" theme="light" registry={reg} />));
    await act(async () => r.render(<></>));
    assert.deepEqual(log, ["mount a light", 'update {"view":"b"}', "unmount"]);
  } finally {
    undo();
  }
});

test("no address shows invented data: ?data=sample is not heard, on a live Space or with none, and start tokens are dropped", async () => {
  const undo = installDom();
  try {
    const seen: { start: string[] | undefined; people: unknown }[] = [];
    const asked: string[] = [];
    const reg = createRegistry();
    reg.add("vault", "Vault", {
      load: async () => ({
        mount: (_el, ctx: SurfaceCtx): Surface => {
          const row = { start: ctx.start, people: undefined as unknown };
          seen.push(row);
          void ctx.data.get("people").then((v) => (row.people = v)).catch(() => (row.people = "nothing"));
          return { update() {}, unmount() {} };
        },
      }),
      sample: async () => ({ sample: { people: ["Invented Person"] } }),
      live: async () => ({ maps: { get: { people: { cap: "members.list" } } } }),
    });
    const rt = {
      call: async (cap: string) => {
        asked.push(cap);
        return ["Real Person"];
      },
      clock: () => ({ now: 0, offsetMin: 0 }),
      assistant: { id: "a1", name: "Vyre" },
      me: { id: "p1", name: "Mira" },
      space: { id: "s1", kind: "team", name: "Fresh Co" },
      principals: { subscribe: () => () => undefined, getSnapshot: () => ({ status: "ready", data: [] }) },
    } as unknown as ShellRuntime;
    at("/v2/vault", "?data=sample&start=fake-keys");
    for (const value of [rt, null]) {
      const r = createRoot();
      const page = <V2Route registry={reg} />;
      await act(async () => r.render(value ? <ShellRuntimeProvider value={value}>{page}</ShellRuntimeProvider> : page));
      await flush();
      await flush();
    }
    assert.equal(seen.length, 2);
    assert.ok(asked.length > 0, "the live Space was asked");
    assert.doesNotMatch(JSON.stringify(seen), /Invented|fake-keys/);
  } finally {
    undo();
  }
});

test("the app's opening screen is lifted once the surface has drawn, or the list is on the page", async () => {
  const undo = installDom();
  try {
    const reg = createRegistry();
    reg.add("shell", "Shell", { load: async () => ({ mount: (): Surface => ({ update() {}, unmount() {} }) }) });
    at("/v2");
    let ready = 0;
    let r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} onReady={() => void ready++} />));
    await flush();
    assert.equal(ready, 1, "once, after the shell mounted");
    const broken = createRegistry();
    broken.add("shell", "Shell", { load: async () => Promise.reject(new Error("chunk failed")) });
    r = createRoot();
    await act(async () => r.render(<V2Route registry={broken} onReady={() => void ready++} />));
    await flush();
    assert.equal(ready, 2, "a surface that failed to open also lifts it, so the error shows");
    at("/v2/none");
    r = createRoot();
    await act(async () => r.render(<V2Route registry={createRegistry()} onReady={() => void ready++} />));
    await flush();
    assert.equal(ready, 3);
  } finally {
    undo();
  }
});

test("the shell's places are kept in the address: pushed as it moves, and read back on Back and Forward", async () => {
  const undo = installDom();
  const g = globalThis as Record<string, unknown>;
  const pushed: string[] = [];
  const listeners: Record<string, () => void> = {};
  g["history"] = { pushState: (_s: unknown, _t: string, url: string) => void pushed.push(url) };
  g["addEventListener"] = (t: string, f: () => void) => void (listeners[t] = f);
  g["removeEventListener"] = () => undefined;
  try {
    const seen: {
      place?: string | undefined;
      onAction?: (a: { type: string; [k: string]: unknown }) => void;
      updates: unknown[];
    } = { updates: [] };
    const reg = createRegistry();
    reg.add("shell", "Shell", {
      load: async () => ({
        mount: (_el, ctx): Surface => {
          seen.place = ctx.place;
          seen.onAction = ctx.onAction;
          return { update: (c) => void seen.updates.push(c), unmount() {} };
        },
      }),
    });
    at("/v2/p/launch", "?theme=dark");
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await flush();
    assert.equal(seen.place, "p/launch", "a pasted address opens that place");
    await act(async () => seen.onAction?.({ type: "history", place: "p/launch" }));
    assert.deepEqual(pushed, [], "the place the address already names is not pushed again");
    await act(async () => seen.onAction?.({ type: "history", place: "p/launch/t/th1" }));
    assert.deepEqual(pushed, ["/v2/p/launch/t/th1?theme=dark"]);
    await act(async () => seen.onAction?.({ type: "history", place: "" }));
    assert.equal(pushed.at(-1), "/v2?theme=dark");
    await act(async () => seen.onAction?.({ type: "count", n: 1 }));
    assert.equal(pushed.length, 2, "other actions never touch the address");
    at("/v2/c/ag_mira");
    await act(async () => listeners["popstate"]?.());
    assert.ok(
      seen.updates.some((u) => (u as { place?: string }).place === "c/ag_mira"),
      "Back sends the address's place to the shell",
    );
  } finally {
    delete g["history"];
    delete g["addEventListener"];
    delete g["removeEventListener"];
    undo();
  }
});

test("the shell's open-space action takes the window to that Space; a bad address does nothing", async () => {
  const undo = installDom();
  const g = globalThis as Record<string, unknown>;
  const went: string[] = [];
  g["history"] = { pushState: () => undefined };
  g["addEventListener"] = () => undefined;
  g["removeEventListener"] = () => undefined;
  (g["location"] as Record<string, unknown> | undefined) = undefined;
  try {
    let onAction: ((a: { type: string; [k: string]: unknown }) => void) | undefined;
    let added = 0;
    const reg = createRegistry();
    reg.add("shell", "Shell", {
      load: async () => ({
        mount: (_el, ctx): Surface => {
          onAction = ctx.onAction;
          return { update() {}, unmount() {} };
        },
      }),
    });
    g["location"] = { pathname: "/v2", search: "", assign: (u: string) => void went.push(u) };
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} onAddSpace={() => void added++} />));
    await flush();
    await act(async () => onAction?.({ type: "open-space", id: "s2", address: "https://b.example" }));
    await act(async () => onAction?.({ type: "open-space", id: "s3", address: "http://evil.example" }));
    await act(async () => onAction?.({ type: "space-add" }));
    assert.equal(added, 1, "New space asks the app for its Add a space screen");
    assert.deepEqual(went, ["https://b.example/"]);
  } finally {
    delete g["history"];
    delete g["addEventListener"];
    delete g["removeEventListener"];
    undo();
  }
});

// Examiner's finding: "Open the full record" did nothing when Settings was opened by its own address.
test("a surface opened by its own address can open another screen", async () => {
  const undo = installDom();
  const went: string[] = [];
  try {
    (globalThis as Record<string, unknown>)["location"] = { pathname: "/v2/settings", search: "", assign: (u: string) => void went.push(u) };
    let press = (): void => undefined;
    const reg = createRegistry();
    reg.add("settings", "Settings", {
      load: async () => ({
        mount: (_el, ctx): Surface => {
          press = () => ctx.onOpen({ kind: "ledger", id: "all" });
          return { update() {}, unmount() {} };
        },
      }),
    });
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await flush();
    press();
    assert.deepEqual(went, ["/v2/w/ledger/all"]);
    await act(async () => r.render(<></>));
  } finally {
    undo();
  }
});

test("a screen on its own that is done goes Home", async () => {
  const undo = installDom();
  const g = globalThis as Record<string, unknown>;
  const went: string[] = [];
  g["location"] = { pathname: "/v2/start", search: "", assign: (u: string) => void went.push(u) };
  try {
    let onAction: ((a: { type: string; [k: string]: unknown }) => void) | undefined;
    const reg = createRegistry();
    reg.add("start", "Start", {
      load: async () => ({
        mount: (_el, ctx): Surface => {
          onAction = ctx.onAction;
          return { update() {}, unmount() {} };
        },
      }),
    });
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await flush();
    await act(async () => onAction?.({ type: "done" }));
    assert.deepEqual(went, ["/v2"]);
  } finally {
    undo();
  }
});

// Reviewer's finding: the way back from an old page came to an empty screen, because a start in the address skipped the normal window.
test("an address that says which part to open at still gets the normal window, which is told the part", async () => {
  const undo = installDom();
  const g = globalThis as Record<string, unknown>;
  g["addEventListener"] = () => undefined;
  g["removeEventListener"] = () => undefined;
  try {
    let got: unknown;
    const reg = createRegistry();
    reg.add("shell", "Shell", { load: async () => ({ mount: (_el, ctx): Surface => { got = { place: ctx.place, start: ctx.start }; return { update() {}, unmount() {} }; } }) });
    g["location"] = { pathname: "/v2/w/settings", search: "?start=page%3Dprofile" };
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} />));
    await flush();
    assert.deepEqual(got, { place: "w/settings", start: ["page=profile"] });
  } finally {
    delete g["addEventListener"];
    delete g["removeEventListener"];
    undo();
  }
});

test("when Home has said where the old chats are, the app is told, so that it can remember", async () => {
  const undo = installDom();
  try {
    let say: ((a: { type: string }) => void) | undefined;
    const reg = createRegistry();
    reg.add("shell", "Shell", { load: async () => ({ mount: (_el, ctx): Surface => { say = ctx.onAction as typeof say; return { update() {}, unmount() {} }; } }) });
    at("/v2");
    let told = 0;
    const r = createRoot();
    await act(async () => r.render(<V2Route registry={reg} onOldChatsTold={() => void told++} />));
    await flush();
    assert.ok(say, "the shell is mounted");
    say({ type: "old-chats-told" });
    assert.equal(told, 1);
  } finally {
    undo();
  }
});
