// A person who pressed a line in the new Settings came for that page: the first-run screen stays away.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount } from "./test-dom.ts";
import { Text } from "react-native";
import { OnboardingHost } from "./OnboardingHost.tsx";
import { BACK_KEY } from "../v2/older.ts";
import type { CapCall } from "../shell/session/caps.ts";

test("an old page opened from 2.0 is not covered by the first-run screen, which still comes later", async () => {
  const restore = installDom();
  const calls: string[] = [];
  const call = (async (cap: string) => {
    calls.push(cap);
    if (cap === "spaces.switcher") return { role: "Member" };
    if (cap === "spaces.onboarding.flow") return { seen: false, steps: [] };
    if (cap === "spaces.onboarding.get") return { dismissed: false, steps: [] };
    if (cap === "engine.accounts.list") return { accounts: [] };
    return { ok: true };
  }) as unknown as CapCall;
  const before = (globalThis as { sessionStorage?: unknown }).sessionStorage;
  const kept = new Map([[BACK_KEY, "/v2/settings"]]);
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });
  const r = createRoot();
  try {
    const root = await mount(
      () => r,
      <OnboardingHost call={call} space={{ kind: "team", name: "Fresh Co" }}>
        <Text testID="shell-body">shell</Text>
      </OnboardingHost>,
    );
    await flush();
    await flush();
    assert.ok(find(root, "shell-body"));
    assert.ok(!find(root, "onboarding"), "covered by the first-run screen");
    assert.equal(calls.includes("spaces.onboarding.seen"), false, "not marked seen, so it still opens on the next plain visit");
  } finally {
    r.unmount();
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: before });
    restore();
  }
});
