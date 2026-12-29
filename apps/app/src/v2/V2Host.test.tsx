// What the signed-in app gives every 2.0 surface: the way to connect a voice key (huddle, chat), and the person's own time zone.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom } from "../../../../ui/src/testing/dom.ts";
import type { Node } from "../../../../ui/src/testing/dom.ts";
import { registry } from "../../../../ui/src/v2/registry.ts";
import type { ResolvedSurface } from "../../../../ui/src/v2/registry.ts";
import type { MountContext, Surface } from "../../../../ui/src/v2/surface.ts";
import type { ShellRuntime } from "../shell/providers/runtime.tsx";
import { V2Host } from "./V2Host.tsx";
import { setLinkOrigin } from "../share/rows.ts";

test("a surface in the signed-in app can open the voice key sheet", async () => {
  const undo = installDom();
  const real = registry.resolve;
  try {
    (globalThis as Record<string, unknown>)["location"] = { pathname: "/v2", search: "" };
    let ctx: MountContext | null = null;
    const module = {
      mount: (_el: unknown, c: MountContext): Surface => {
        ctx = c;
        return { update() {}, unmount() {} };
      },
    };
    // the real loader brings style files this runner cannot read; only the loading is stood in for
    registry.resolve = async () => ({ entry: registry.get("shell")!, module, sample: {}, maps: {} }) as unknown as ResolvedSurface;
    const rt = {
      space: { id: "spc_1", name: "Co", kind: "team" },
      me: { id: "per_1" },
      assistant: { id: "agt_1", name: "Assistant" },
      call: async (cap: string) => (cap === "talk.status" ? { on: true, source: "none", spaceOn: false, mayManage: true, providers: [] } : {}),
      openUrl() {},
      clock: () => ({ now: 0 }),
      open() {},
    } as unknown as ShellRuntime;
    const r = createRoot();
    await act(async () => r.render(<V2Host runtime={rt} />));
    for (let i = 0; i < 20 && !ctx; i++) await act(async () => void (await flush()));
    const setup = (ctx as MountContext | null)?.voiceSetup;
    assert.ok(setup, "the surface was not given a way to connect a voice key");
    await act(async () => {
      void setup();
      await flush();
    });
    assert.ok(find(r.container as unknown as Node, "talk-error"), "the sheet did not open");
    await act(async () => r.unmount());
  } finally {
    registry.resolve = real;
    undo();
  }
});

test("opening the new app keeps the computer's time zone for a person who never chose one", async () => {
  const undo = installDom();
  const real = registry.resolve;
  const tz = process.env["TZ"];
  process.env["TZ"] = "Asia/Bangkok"; // the test machine itself runs on UTC, which would prove nothing
  const kept = new Map<string, string>();
  try {
    (globalThis as Record<string, unknown>)["location"] = { pathname: "/v2", search: "" };
    (globalThis as Record<string, unknown>)["localStorage"] = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    registry.resolve = async () => ({ entry: registry.get("shell")!, module: { mount: () => ({ update() {}, unmount() {} }) }, sample: {}, maps: {} }) as unknown as ResolvedSurface;
    const sets: Record<string, unknown>[] = [];
    let reads = 0;
    const rt = {
      space: { id: "spc_1", name: "Co", kind: "team" },
      me: { id: "per_1" },
      assistant: { id: "agt_1", name: "Assistant" },
      call: async (cap: string, input: Record<string, unknown>) => {
        if (cap === "settings.get" && input["key"] === "profile.timezone") return reads++, { row: { key: "profile.timezone", value: "UTC", source: "default" } };
        if (cap === "settings.set") sets.push(input);
        return {};
      },
      openUrl() {},
      clock: () => ({ now: 0 }),
      open() {},
    } as unknown as ShellRuntime;
    const r = createRoot();
    await act(async () => r.render(<V2Host runtime={rt} />));
    for (let i = 0; i < 5; i++) await act(async () => void (await flush()));
    assert.deepEqual(sets, [{ key: "profile.timezone", value: "Asia/Bangkok" }]);
    await act(async () => r.unmount());
    const again = createRoot();
    await act(async () => again.render(<V2Host runtime={rt} />));
    for (let i = 0; i < 5; i++) await act(async () => void (await flush()));
    assert.equal(reads, 1, "opening it again asked the server again");
    await act(async () => again.unmount());
  } finally {
    registry.resolve = real;
    delete (globalThis as Record<string, unknown>)["localStorage"];
    if (tz === undefined) delete process.env["TZ"];
    else process.env["TZ"] = tz;
    undo();
  }
});

test("Add your iPhone in the desktop app makes a code for the Space's own address", async () => {
  const undo = installDom();
  const real = registry.resolve;
  try {
    // the desktop app's page: no phone can open this address
    (globalThis as Record<string, unknown>)["location"] = { pathname: "/v2", search: "", origin: "tauri://localhost" };
    setLinkOrigin("https://acme.example");
    let ctx: MountContext | null = null;
    const module = {
      mount: (_el: unknown, c: MountContext): Surface => {
        ctx = c;
        return { update() {}, unmount() {} };
      },
    };
    registry.resolve = async () => ({ entry: registry.get("shell")!, module, sample: {}, maps: {} }) as unknown as ResolvedSurface;
    const asked: string[] = [];
    const rt = {
      space: { id: "spc_1", name: "Co", kind: "team" },
      me: { id: "per_1" },
      assistant: { id: "agt_1", name: "Assistant" },
      call: async (cap: string) => {
        asked.push(cap);
        if (cap === "identity.scan_start") return { scanId: "scn_1", secret: "word", expiresAt: 60_000 };
        if (cap === "network.phone") return { state: "none" };
        return {};
      },
      openUrl() {},
      clock: () => ({ now: 0 }),
      open() {},
    } as unknown as ShellRuntime;
    const r = createRoot();
    await act(async () => r.render(<V2Host runtime={rt} />));
    for (let i = 0; i < 20 && !ctx; i++) await act(async () => void (await flush()));
    await act(async () => (ctx as MountContext | null)?.onAction({ type: "add-phone" } as never));
    const box = r.container as unknown as Node;
    for (let i = 0; i < 20 && !asked.includes("identity.scan_start") && !find(box, "add-phone-local"); i++) await act(async () => void (await flush()));
    assert.ok(!find(box, "add-phone-local"), "it said that no phone can reach the Space");
    assert.ok(asked.includes("identity.scan_start"), "no code was made");
    await act(async () => r.unmount());
  } finally {
    setLinkOrigin(null);
    registry.resolve = real;
    undo();
  }
});
