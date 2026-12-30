// The way into the welcome for somebody who is signed in and has no agent yet: who gets it, who never does, and that nobody else waits for the question.
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { flush, installDom } from "../../../../../ui/src/testing/dom.ts";
import { createRegistry } from "../../../../../ui/src/v2/registry.ts";
import type { Surface, SurfaceCtx } from "../../../../../ui/src/v2/surface.ts";
import { next, resume } from "../../../../../ui/src/v2/welcome/path.ts";
import { ShellRuntimeProvider } from "../../shell/providers/runtime.tsx";
import type { ShellRuntime } from "../../shell/providers/runtime.tsx";
import { V2Route } from "../V2Route.tsx";

const NOTE = "vyre.welcome.member.s1.usr_1";
const HALF = { at: "ai", facts: { how: "have", name: "Mira", agent: { id: "agt_1", name: "Juno", face: "f.a.b.c" } } };

interface Who {
  guest?: boolean;
  permissions?: string[];
  /** What agents.assistant_of answers; "fails" throws, "never" does not answer. */
  answer?: { agentId?: string } | "fails" | "never";
  search?: string;
  /** What engine.accounts.list answers. */
  accounts?: unknown[];
  /** This device has seen that this person has an agent. */
  had?: boolean;
  /** What this device kept of this person's first start. */
  note?: unknown;
}

async function open(w: Who = {}) {
  const restore = installDom();
  const kept = new Map<string, string>();
  if (w.had) kept.set("vyre.has-agent", "1");
  if (w.note !== undefined) kept.set(NOTE, JSON.stringify(w.note));
  const g = globalThis as Record<string, unknown>;
  const before = g["localStorage"];
  g["localStorage"] = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  const undo = (): void => {
    g["localStorage"] = before;
    restore();
  };
  (globalThis as Record<string, unknown>)["location"] = { pathname: "/v2", search: w.search ?? "" };
  const mounted: string[] = [];
  const seen: { welcome?: SurfaceCtx["welcome"]; done?: () => void; turn?: (theme: "light" | "dark") => void } = {};
  const reg = createRegistry();
  for (const name of ["shell", "welcome"])
    reg.add(name, name, {
      load: async () => ({
        mount: (_el: unknown, ctx: SurfaceCtx): Surface => {
          mounted.push(name);
          if (name === "welcome") {
            seen.welcome = ctx.welcome;
            seen.done = () => ctx.onAction?.({ type: "welcome-done" });
            seen.turn = (theme) => ctx.onAction?.({ type: "theme", theme });
          }
          return { update() {}, unmount: () => void mounted.push(`${name} gone`) };
        },
      }),
    });
  const asked: unknown[] = [];
  let answer = w.answer ?? {};
  // the page tells who listens that the person came back to it
  const heard = new Map<string, () => void>();
  Object.assign(document, { visibilityState: "visible", addEventListener: (k: string, f: () => void) => void heard.set(k, f), removeEventListener: (k: string) => void heard.delete(k) });
  const rt = {
    call: async (cap: string, input: unknown) => {
      if (cap === "engine.accounts.list") return { accounts: w.accounts ?? [] };
      if (cap !== "agents.assistant_of") return {};
      asked.push(input);
      if (answer === "fails") throw new Error("no line");
      if (answer === "never") return new Promise(() => undefined);
      return answer;
    },
    clock: () => ({ now: 0, offsetMin: 0 }),
    assistant: { id: "a1", name: "Vyre" },
    me: { id: "usr_1", name: "Mira", ...(w.guest ? { guest: true } : {}) },
    space: { id: "s1", kind: "team", name: "Northwind" },
    permissions: new Set(w.permissions ?? ["agents.create"]),
    principals: { subscribe: () => () => undefined, getSnapshot: () => ({ status: "ready", data: [] }) },
  } as unknown as ShellRuntime;
  const root = createRoot();
  await act(async () =>
    root.render(
      <ShellRuntimeProvider value={rt}>
        <V2Route registry={reg} />
      </ShellRuntimeProvider>,
    ),
  );
  for (let i = 0; i < 4; i++) await act(async () => void (await flush()));
  /** The person leaves Vyre open and comes back to it; the server now says `now`. */
  const comeBack = async (now: NonNullable<Who["answer"]>): Promise<void> => {
    answer = now;
    await act(async () => heard.get("visibilitychange")?.());
    for (let i = 0; i < 4; i++) await act(async () => void (await flush()));
  };
  const waiting = (): number => root.container.queryAll((n) => n.props["data-testid"] === "waiting" && n.props["style"]?.zIndex !== undefined).length;
  return { mounted, asked, seen, kept, undo, comeBack, waiting };
}

test("a member with no agent lands on the face step, as somebody who has an account", async () => {
  const o = await open();
  try {
    assert.equal(o.mounted.at(-1), "welcome");
    assert.deepEqual(o.asked, [{ personId: "usr_1" }]);
    assert.deepEqual(await o.seen.welcome!.saved(), { at: "face", facts: { how: "invited", name: "Mira" } });
    assert.ok(o.seen.welcome!.call(), "the steps can reach the server");
  } finally {
    o.undo();
  }
});

test("a member with no agent is also asked what they do and shown what is known, as somebody just invited", async () => {
  const o = await open();
  try {
    const world = { has: () => true, needsLicense: true, claimed: true };
    let { at, facts } = resume(await o.seen.welcome!.saved(), world);
    const seen: string[] = [];
    while (at !== "home") {
      seen.push(at);
      at = next(at, { ...facts, about: "We roof houses" }, world);
    }
    assert.deepEqual(seen, ["face", "ai", "chats", "knows"]);
  } finally {
    o.undo();
  }
});

test("when the welcome is done the shell comes back", async () => {
  const o = await open();
  try {
    await act(async () => o.seen.done!());
    await act(async () => void (await flush()));
    assert.equal(o.mounted.at(-1), "shell");
  } finally {
    o.undo();
  }
});

test("the light and dark button turns the page, and the choice is kept for this person", async () => {
  const o = await open();
  // the test page does not hold attributes: keep what is painted on it
  const painted = new Map<string, string>();
  document.documentElement.setAttribute = (k: string, v: string) => void painted.set(k, v);
  try {
    for (const theme of ["dark", "light"] as const) {
      await act(async () => o.seen.turn!(theme));
      await act(async () => void (await flush()));
      assert.equal(painted.get("data-theme"), theme);
      assert.equal(JSON.parse(o.kept.get("vyre.look.usr_1")!).mode, theme);
    }
  } finally {
    o.undo();
  }
});

test("somebody who closed the page half way comes back to the same step", async () => {
  const o = await open({ answer: { agentId: "agt_1" }, note: HALF });
  try {
    assert.equal(o.mounted.at(-1), "welcome");
    assert.deepEqual(await o.seen.welcome!.saved(), HALF);
  } finally {
    o.undo();
  }
});

test("where a person is is kept on the device, for this person at this Space", async () => {
  const o = await open();
  try {
    await o.seen.welcome!.save(HALF as never);
    assert.deepEqual(JSON.parse(o.kept.get(NOTE)!), HALF);
  } finally {
    o.undo();
  }
});

test("a note that names an agent which is gone starts again at the face", async () => {
  const o = await open({ note: HALF });
  try {
    assert.deepEqual(await o.seen.welcome!.saved(), { at: "face", facts: { how: "invited", name: "Mira" } });
  } finally {
    o.undo();
  }
});

test("somebody whose agent went while Vyre was open gets the first start when they come back, once", async () => {
  const o = await open({ answer: { agentId: "agt_1" } });
  try {
    await o.comeBack({ agentId: "agt_1" });
    assert.equal(o.mounted.at(-1), "shell", "with an agent nothing changes");
    await o.comeBack({});
    assert.equal(o.mounted.at(-1), "welcome");
    const first = o.seen.welcome;
    await o.comeBack({});
    assert.equal(o.seen.welcome, first, "a first start under way is not started over");
    await act(async () => o.seen.done!());
    await o.comeBack({ agentId: "agt_2" });
    assert.equal(o.mounted.at(-1), "shell");
  } finally {
    o.undo();
  }
});

for (const [what, accounts, awake] of [
  ["one that works", [{ status: "ok" }], true],
  ["one that may not be used here", [{ status: "ok", usable: false }], false],
  ["one that is signed out", [{ status: "signed_out" }], false],
] as Array<[string, unknown[], boolean]>)
  test(`an AI connected before, ${what}: ${awake ? "not asked for again" : "asked for"}`, async () => {
    const o = await open({ accounts });
    try {
      assert.equal((await o.seen.welcome!.saved())!.facts.awake === true, awake);
    } finally {
      o.undo();
    }
  });

for (const [who, w] of [
  ["somebody with an agent", { answer: { agentId: "agt_1" } }],
  ["somebody who finished", { answer: { agentId: "agt_1" }, note: { at: "home", facts: HALF.facts } }],
  ["a guest", { guest: true }],
  ["somebody who may not make an agent", { permissions: [] }],
  ["a failed question", { answer: "fails" }],
  ["a server that does not answer", { answer: "never" }],
] as Array<[string, Who]>)
  test(`${who} goes into the shell`, async () => {
    const o = await open(w);
    try {
      assert.deepEqual(o.mounted.filter((m) => m !== "shell gone"), ["shell"]);
    } finally {
      o.undo();
    }
  });

for (const [who, w, covered] of [
  ["somebody new, while the question is out", { answer: "never" }, 1],
  ["somebody this device knows has an agent", { answer: "never", had: true }, 0],
  ["somebody with an agent, once answered", { answer: { agentId: "agt_1" } }, 0],
  ["a failed question", { answer: "fails" }, 0],
  ["a guest", { guest: true, answer: "never" }, 0],
] as Array<[string, Who, number]>)
  test(`Home is ${covered ? "covered" : "open"} for ${who}`, async () => {
    const o = await open(w);
    try {
      assert.equal(o.waiting(), covered);
    } finally {
      o.undo();
    }
  });

test("the cover over Home gives up when the server never answers", async (t) => {
  // the app clock's one timer (clock.ts), held here instead of waited for
  const timers: { ms: number; ring: AbortController }[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const ring = new AbortController();
    timers.push({ ms, ring });
    return ring.signal;
  });
  const o = await open({ answer: "never" });
  try {
    assert.equal(o.waiting(), 1);
    await act(async () => timers.filter((x) => x.ms === 5000).forEach((x) => x.ring.abort()));
    assert.equal(o.waiting(), 0);
    assert.equal(o.mounted.at(-1), "shell");
  } finally {
    o.undo();
  }
});
