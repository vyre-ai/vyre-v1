// What the signed-in app gives every 2.0 surface: here, the way to connect a voice key (huddle, chat).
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
