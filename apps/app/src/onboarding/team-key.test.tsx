// Connect your AI in a Team Space: a person who may set the company key says who a pasted key is for before it is saved ("Everyone in the company" or "Only me"), with nothing picked for them.
// Members, and Personal Spaces, save it as their own exactly as before.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { Text } from "react-native";
import { find, flush, installDom, mount, press, textOf, typeInto } from "./test-dom.ts";
import { ConnectAiCard } from "./ConnectAiCard.tsx";
import { OnboardingHost } from "./OnboardingHost.tsx";
import type { CapCall } from "../shell/session/caps.ts";

const PLAN = "A Claude or ChatGPT plan is yours alone. To give everyone AI, use an API key.";
const BILLED = "Everyone's use is billed to this key.";
const KEY = "sk-ant-api03-0123456789";

type Sent = { cap: string; input: Record<string, unknown> };
function space(o: { mayManage?: boolean; readFails?: number; refuse?: string } = {}) {
  const calls: Sent[] = [];
  let fails = o.readFails ?? 0;
  const call = (async (cap: string, input: unknown) => {
    calls.push({ cap, input: input as Record<string, unknown> });
    if (cap === "providers.space_key.get") {
      if (fails-- > 0) throw new Error("no answer");
      return { set: false, models: [], mayManage: o.mayManage ?? true };
    }
    if (cap === "providers.space_key.set") {
      if (o.refuse) throw new Error(o.refuse);
      return { set: true, providerKey: "anthropic", providerId: "prv_all", models: [], mayManage: true };
    }
    if (cap === "providers.add") return { provider: { id: "prv_me" } };
    if (cap === "providers.list") return { providers: [] };
    if (cap === "engine.providers.list") return { providers: [] };
    if (cap === "spaces.switcher") return { role: "Owner" };
    if (cap === "spaces.onboarding.flow") return { seen: false, steps: [] };
    if (cap === "spaces.onboarding.get") return { dismissed: false, steps: [] };
    if (cap === "engine.accounts.list") return { accounts: [] };
    return { ok: true };
  }) as unknown as CapCall;
  const saves = () => calls.filter((c) => c.cap === "providers.add" || c.cap === "providers.space_key.set");
  return { calls, call, saves };
}

async function card(o: Parameters<typeof space>[0] & { team?: boolean } = {}) {
  const s = space(o);
  const got: string[] = [];
  const root = await mount(
    createRoot,
    <ConnectAiCard call={s.call} team={o.team ?? true} onConnected={(id) => got.push(id)} />,
  );
  await flush();
  return { ...s, root, got };
}
type Card = Awaited<ReturnType<typeof card>>;
const openKey = async (c: Card, value = KEY) => {
  await press(find(c.root, "ai-use-key"));
  await press(find(c.root, "row-ai-provider-anthropic"));
  await typeInto(find(c.root, "ai-key-field"), value);
};
const save = async (c: Card) => {
  await press(find(c.root, "ai-key-save"));
  await flush();
  await flush();
};
const checked = (c: Card, id: string) => find(c.root, id)!.props["aria-checked"];

test("an admin in a team sees both choices, neither picked, and cannot save until one is", async () => {
  const restore = installDom();
  try {
    const c = await card();
    await openKey(c);
    const text = textOf(c.root);
    assert.ok(text.includes("Everyone in the company") && text.includes("Only me"));
    assert.ok(text.includes(BILLED));
    assert.equal(checked(c, "row-ai-who-everyone"), false);
    assert.equal(checked(c, "row-ai-who-me"), false);
    await save(c);
    assert.equal(c.saves().length, 0, "nothing is saved before the choice");
    assert.deepEqual(c.got, []);
  } finally {
    restore();
  }
});

test("Everyone saves the company key with providers.space_key.set", async () => {
  const restore = installDom();
  try {
    const c = await card();
    await openKey(c);
    await press(find(c.root, "row-ai-who-everyone"));
    assert.equal(checked(c, "row-ai-who-everyone"), true);
    await save(c);
    assert.deepEqual(
      c.saves().map((s) => s.cap),
      ["providers.space_key.set"],
    );
    const { idempotencyKey, ...rest } = c.saves()[0]!.input;
    assert.deepEqual(rest, { providerKey: "anthropic", apiKey: KEY });
    assert.ok(typeof idempotencyKey === "string" && idempotencyKey !== "");
    assert.deepEqual(c.got, ["prv_all"]);
  } finally {
    restore();
  }
});

test("Only me saves it as the person's own, as before", async () => {
  const restore = installDom();
  try {
    const c = await card();
    await openKey(c);
    await press(find(c.root, "row-ai-who-me"));
    await save(c);
    assert.deepEqual(
      c.saves().map((s) => [s.cap, s.input["scope"]]),
      [["providers.add", "mine"]],
    );
    assert.deepEqual(c.got, ["prv_me"]);
  } finally {
    restore();
  }
});

test("a refused company key says why, never repeats the key, and the next try has its own idempotency key", async () => {
  const restore = installDom();
  try {
    const c = await card({ refuse: "Anthropic did not accept that key." });
    await openKey(c);
    await press(find(c.root, "row-ai-who-everyone"));
    await save(c);
    assert.match(textOf(find(c.root, "ai-error")), /Anthropic did not accept that key\./);
    assert.ok(!textOf(c.root).includes(KEY));
    assert.equal(checked(c, "row-ai-who-everyone"), true, "the choice stays for the next try");
    await typeInto(find(c.root, "ai-key-field"), "sk-ant-api03-9999999999");
    await new Promise((r) => setTimeout(r, 5));
    await save(c);
    const [a, b] = c.saves();
    assert.notEqual(a!.input["idempotencyKey"], b!.input["idempotencyKey"]);
    assert.deepEqual(c.got, []);
  } finally {
    restore();
  }
});

test("an admin is told a signed-in plan cannot be given to everyone", async () => {
  const restore = installDom();
  try {
    const c = await card();
    assert.ok(textOf(c.root).includes(PLAN));
  } finally {
    restore();
  }
});

test("a member who may not set the company key, and a Personal Space, see no question and save their own", async () => {
  const restore = installDom();
  try {
    for (const c of [await card({ mayManage: false }), await card({ team: false })]) {
      assert.ok(!textOf(c.root).includes(PLAN));
      await openKey(c);
      assert.equal(find(c.root, "row-ai-who-everyone"), null);
      assert.ok(!textOf(c.root).includes(BILLED));
      await save(c);
      assert.deepEqual(
        c.saves().map((s) => s.cap),
        ["providers.add"],
      );
    }
    const mine = await card({ team: false });
    assert.ok(!mine.calls.some((x) => x.cap === "providers.space_key.get"), "a Personal Space does not ask");
  } finally {
    restore();
  }
});

test("when the Space does not say whether the person may set the company key, nothing is saved until it does", async () => {
  const restore = installDom();
  try {
    const c = await card({ readFails: 1 });
    await openKey(c);
    await save(c);
    assert.equal(c.saves().length, 0, "not saved as only theirs without asking");
    await press(find(c.root, "ai-who-retry"));
    await flush();
    assert.ok(find(c.root, "row-ai-who-everyone"), "asked after trying again");
  } finally {
    restore();
  }
});

test("the first-run card asks in a team space and not in a Personal Space", async () => {
  const restore = installDom();
  try {
    for (const kind of ["team", "personal"] as const) {
      const s = space();
      const root = await mount(
        createRoot,
        <OnboardingHost call={s.call} space={{ kind, name: "Fresh Co" }}>
          <Text testID="shell-body">shell</Text>
        </OnboardingHost>,
      );
      await flush();
      await flush();
      await press(find(root, "ai-use-key"));
      assert.equal(find(root, "row-ai-who-everyone") !== null, kind === "team", kind);
    }
  } finally {
    restore();
  }
});
