// The Phone step: one button opens the "Add your iPhone" window, which makes the code to scan. A Space only this computer can open gets an address for the phone first.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { find, flush, installDom, press } from "./test-dom.ts";
import { PairPhoneCard } from "./PairPhoneCard.tsx";
import { qrPath } from "./QrCode.tsx";
import { toMatrix } from "./qr.ts";
import type { CapCall } from "../shell/session/caps.ts";


async function open(address: string, network: unknown = { state: "none", online: false }) {
  installDom();
  const calls: string[] = [];
  const call = (async (cap: string) => {
    calls.push(cap);
    if (cap === "network.phone") return network;
    return { scanId: "scn_1", secret: "s".repeat(43), expiresAt: Date.now() + 60_000, state: "waiting" };
  }) as unknown as CapCall;
  const r = createRoot();
  await act(async () => {
    r.render(<PairPhoneCard call={call} address={address} onPaired={() => undefined} />);
  });
  await flush();
  return { calls, root: r.container as never, close: () => act(async () => r.unmount()) };
}

test("the step makes no code until Add your iPhone is pressed, and never the old pairing code", async () => {
  const t = await open("https://x.vyre.run");
  assert.deepEqual(t.calls, []);
  await press(find(t.root, "pair-add"));
  await flush();
  assert.ok(find(t.root, "add-phone"), "the window is open");
  assert.ok(t.calls.includes("identity.scan_start"), String(t.calls));
  assert.ok(!t.calls.includes("identity.pair_create"));
  await t.close();
});

test("the QR path draws every dark module once", () => {
  const m = toMatrix("hello")!;
  const dark = m.flat().filter(Boolean).length;
  const cells = (qrPath(m).match(/h(\d+)v1/g) ?? []).reduce((sum, seg) => sum + Number(seg.slice(1, -2)), 0);
  assert.equal(cells, dark);
});

test("phoneCanReach accepts names and Wi-Fi addresses, refuses this computer", async () => {
  const { phoneCanReach } = await import("../shell/session/desktop.ts");
  for (const ok of ["https://x.vyre.run", "http://192.168.1.20:8420", "https://example.com"])
    assert.equal(phoneCanReach(ok), true, ok);
  for (const no of [
    "http://127.0.0.1:1",
    "http://localhost",
    "http://[::1]:2",
    "http://169.254.1.1",
    "http://[fe80::1]",
    "nonsense",
  ])
    assert.equal(phoneCanReach(no), false, no);
});

test("a Space on this computer alone offers the same button, and asks nothing before it is pressed", async () => {
  for (const address of ["http://127.0.0.1:60649", "http://localhost:3000", "http://[::1]:80", "tauri://localhost"]) {
    const t = await open(address);
    assert.deepEqual(t.calls, [], address);
    assert.ok(find(t.root, "pair-add"), address);
    await t.close();
  }
});
