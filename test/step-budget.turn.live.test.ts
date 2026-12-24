// K9 through a booted daemon: a chat scoped to a project whose goal has a budget, real engine turns against a stand-in model vendor (a priced model, gpt-6.1-sol). A step is reserved at its ceiling (its largest output at the
// model's price, over $0.60 here) before it reaches the vendor and settled to what it cost. So: a $0.05 budget refuses the very first turn with the plain line and nothing reaches the vendor; a $0.50 budget lets the
// first turns run, writes each of their steps to engine_step_usage with the project stamped (by the host's own service, since only it may write that row), and refuses a later turn before anything reaches the vendor for it.
// Boots the daemon the way test/license.turn does (host/tests/daemon.license.turn.test.ts on v2-license): the daemon, engine and OpenAI driver are real, only the vendor is local.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePlatform } from "../host/src/platform/index.ts";
import type { FetchFn } from "../host/src/platform/probes.ts";
import { loadConfig } from "../host/src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../host/src/daemon/daemon.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { vendor } from "../fixtures/model-vendor.ts";

const caddyFetch: FetchFn = () =>
  Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') });
const KEY = "sk-test-fixture-0123456789abcdef"; // secret-scan: fake
const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const PASSWORD = "correct horse battery staple 9";
/** what each scripted answer says it used: 15,000 output tokens at the model's price is a bit over a cent */
const USAGE = { prompt_tokens: 50, completion_tokens: 15_000 };

type Reply = { status: number; data: any }; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: the wire answer of a booted daemon, read field by field in the tests
async function call(d: Daemon, token: string | null, cap: string, input: unknown): Promise<Reply> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: body.data ?? body };
}
/** what a test says when it gives up: the turns in every state, what the vendor saw and the step rows, so a slow box and a real hang can be told apart */
let diag: () => Promise<string> = async () => "";
async function waitFor<T>(f: () => Promise<T | null>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v !== null) return v;
    if (Date.now() > end) throw new Error(`waitFor: it never happened ${await diag().catch((e) => String(e))}`);
    await new Promise<void>((r) => setTimeout(r, 200));
  }
}

async function scenario(budgetMicros: number, run: (w: World) => Promise<void>): Promise<void> {
  const v = await vendor();
  v.models.length = 0;
  v.models.push("gpt-6.1-sol");
  const realFetch = globalThis.fetch;
  // the test runners answer a fixture key with one stand-in model (accept mode); this test needs the vendor's own list, so the model it prices is the one it scripts
  const realCheck = process.env["VYRE_TEST_KEY_CHECK"];
  process.env["VYRE_TEST_KEY_CHECK"] = "vendor";
  globalThis.fetch = ((u: unknown, i?: RequestInit) => {
    const url = String((u as { url?: string })?.url ?? u);
    return realFetch(url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string), i);
  }) as typeof fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-budget-turn-"));
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_bud", "--space-name", "Space", "--space-kind", "team"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    now: () => Date.now(),
    platform: fakePlatform({
      os: "linux",
      hostname: "budget-turn",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    vault: { secret: async () => KEY, signRs256: async () => "" },
  });
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    assert.equal((await call(d, null, "identity.claim_owner", { code, spaceId: "spc_bud", username: "dana", displayName: "Dana Reyes", password: PASSWORD, ...device, keys: KEYS })).status, 200);
    const token = (await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data.session.token as string;
    const me = (await call(d, token, "identity.whoami", {})).data.principal.id as string;
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64") }),
    });
    assert.equal(unlock.status, 204);
    const assistant = await waitFor(async () => {
      await d.hooks?.pump?.();
      const l = (await call(d, token, "agents.list", { section: "personal", limit: 100 })).data.agents as Array<{ agentId: string; ownerId: string; role?: string }>;
      return l.find((a) => a.ownerId === me && a.role === "assistant") ?? null;
    });
    const provider = await call(d, token, "providers.add", { idempotencyKey: "bud-provider", providerKey: "openai", connection: "api_key", apiKey: KEY, scope: "mine" });
    assert.equal(provider.status, 200, JSON.stringify(provider.data));
    assert.equal((await call(d, token, "providers.set_space_use", { idempotencyKey: "bud-use", providerId: provider.data.provider.id, allow: true })).status, 200);

    // a project, a goal in it with a budget of five cents, and a chat in the project
    const project = await call(d, token, "projects.create", { type: "project", title: "Budgeted", idempotencyKey: "bud-project" });
    assert.equal(project.status, 200, JSON.stringify(project.data));
    const projectId = String(project.data.project?.id ?? project.data.projectId ?? project.data.id);
    const goal = await call(d, token, "goals.create", {
      title: "Stay in budget",
      finish: { kind: "owner", line: "The owner says it is done" },
      deadline: Date.now() + 4 * 86_400_000,
      leadAgentId: assistant.agentId,
      projectId,
      budget: { spendMicros: budgetMicros },
      start: false,
      quiet: null,
      zone: "UTC",
      idempotencyKey: "bud-goal",
    });
    assert.equal(goal.status, 200, JSON.stringify(goal.data));
    const started = await call(d, token, "chat.start", { kind: "chat", agentIds: [assistant.agentId], title: "Budget", scopeType: "project", scopeId: projectId, idempotencyKey: "bud-chat" });
    assert.equal(started.status, 200, JSON.stringify(started.data));
    const threadId = started.data.thread.threadId as string;

    const scope = ((await call(d, token, "threads.get", { threadId })).data.thread ?? {}) as { scopeType?: string; scopeId?: string };
    assert.deepEqual([scope.scopeType, scope.scopeId], ["project", projectId], "the chat is scoped to the project");
    let n = 0;
    const say = async (body: string) => call(d, token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: assistant.agentId }], idempotencyKey: `bud-post-${++n}` });
    const turns = async (state: string) =>
      ((await call(d, token, "engine.turns.list", { threadId, state: [state] })).data.turns as Array<{ id: string; state: string; error?: { code?: string; message?: string } | null }>) ?? [];
    const answered = async (text: string) =>
      waitFor(async () => {
        await d.hooks?.pump?.();
        const r = await call(d, token, "chat.messages.list", { threadId });
        return (r.data.messages as Array<{ author?: { kind?: string }; body?: string }> | undefined)?.find((x) => x.author?.kind === "agent" && (x.body ?? "").includes(text)) ?? null;
      }, 20_000).catch(async (e) => {
        throw new Error(`${String(e)}; failed turns: ${JSON.stringify(await turns("failed"))}; vendor requests: ${v.requests.length} ${JSON.stringify(v.requests.map((r) => r.slice(0, 300)))}; messages: ${JSON.stringify(((await call(d, token, "chat.messages.list", { threadId })).data.messages ?? []).map((m: { author?: { kind?: string }; body?: string }) => [m.author?.kind, String(m.body).slice(0, 80)]))}`);
      });
    const steps = () => d.db!.all("SELECT step_id, project_id, model, tokens_out, cost_micros FROM engine_step_usage ORDER BY at") as Array<{ step_id: string; project_id: string | null; model: string; tokens_out: number; cost_micros: number }>;

    // the goal's own chat wakes its lead as soon as the goal exists: let that turn end before the test scripts the vendor, so it cannot take an answer meant for the chat
    const quiet = async (): Promise<boolean> => ((await call(d, token, "engine.turns.list", { state: ["running", "queued"] })).data.turns ?? []).length === 0;
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await quiet()) ? true : null;
    });
    await new Promise<void>((r) => setTimeout(r, 1_000));
    await waitFor(async () => {
      await d.hooks?.pump?.();
      return (await quiet()) ? true : null;
    });
    v.script.length = 0;
    diag = async () => JSON.stringify({ turns: await Promise.all(["running", "queued", "done", "completed", "failed"].map(async (st) => [st, (await turns(st)).map((t) => [t.id, t.error?.code])])), requests: v.requests.length, steps: steps().length, loadavg: os.loadavg() });
    await run({ d, token, threadId, projectId, assistant, v, say, turns, answered, steps });
  } finally {
    globalThis.fetch = realFetch;
    if (realCheck === undefined) delete process.env["VYRE_TEST_KEY_CHECK"];
    else process.env["VYRE_TEST_KEY_CHECK"] = realCheck;
    v.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

type World = {
  d: Daemon;
  token: string;
  threadId: string;
  projectId: string;
  assistant: { agentId: string };
  v: Awaited<ReturnType<typeof vendor>>;
  say(body: string): Promise<Reply>;
  turns(state: string): Promise<Array<{ id: string; state: string; error?: { code?: string; message?: string } | null }>>;
  answered(text: string): Promise<unknown>;
  steps(): Array<{ step_id: string; project_id: string | null; model: string; tokens_out: number; cost_micros: number }>;
};
/** the owner's own list holds exactly one card that asks to raise the goal's budget, by enough for the refused step, filed on the project's record */
const ownerHasCard = async (w: World, limit: string): Promise<void> => {
  const cards = ((await call(w.d, w.token, "tasks.list", { scope: "all" })).data.tasks as Array<{ id: string; title: string }>).filter((x) => x.title === "Budget used: Stay in budget");
  assert.equal(cards.length, 1, "one card for the owner");
  const got = await call(w.d, w.token, "tasks.get", { taskId: cards[0]!.id });
  assert.equal(got.status, 200, JSON.stringify(got.data));
  const says = /has used \$([\d.]+) of the \$([\d.]+) set for this goal, and the next step may cost up to \$([\d.]+)\. Raise it to \$([\d.]+)\?/.exec(String(got.data.task.summary));
  assert.ok(says, got.data.task.summary);
  const [used, set, step, to] = says.slice(1).map(Number) as [number, number, number, number];
  assert.equal(set, Number(limit));
  // the card shows whole cents, so the two amounts that are added may each be up to a cent off
  assert.ok(to > set && to >= used + step - 0.02, `the refused step fits: ${got.data.task.summary}`);
  assert.equal(got.data.task.recordId, (await call(w.d, w.token, "projects.get", { projectId: w.projectId })).data.project.recordId, "filed in the project");
};
const failedTurn = async (w: World, count = 1) =>
  waitFor(async () => {
    await w.d.hooks?.pump?.();
    const t = await w.turns("failed");
    return t.length >= count ? t : null;
  });

test("a goal budget of $0.05 refuses the turn before it reaches the vendor, with the plain line, and none of its steps is recorded", async () => {
  await scenario(50_000, async (w) => {
    w.v.script.push({ text: "never said", usage: USAGE } as never);
    assert.equal((await w.say("one")).status, 200, "the message is posted; the turn is what stops");
    const failed = await failedTurn(w);
    assert.equal(failed[0]?.error?.code, "engine.goal_budget");
    assert.match(String(failed[0]?.error?.message), /budget of \$0\.05 would be passed.*Raise it to go on\./);
    await ownerHasCard(w, "0.05");
    assert.equal(w.steps().filter((r) => r.project_id === w.projectId).length, 0, "no step of the project was written for the refused turn");
    assert.equal(w.v.requests.length, w.steps().length, "every request the vendor saw is a recorded step: the refused turn sent none");
  });
});

test("a goal budget that fits a few steps lets the first turns run, writes each step with its project, and refuses the turn that would pass it", async () => {
  await scenario(500_000, async (w) => {
    let answeredTurns = 0;
    let failed: Awaited<ReturnType<typeof failedTurn>> | null = null;
    for (const word of ["one", "two", "three", "four"]) {
      w.v.script.push({ text: `answer ${word}`, usage: USAGE } as never);
      assert.equal((await w.say(word)).status, 200);
      const ended = await waitFor(async () => {
        await w.d.hooks?.pump?.();
        const t = await w.turns("failed");
        if (t.length > 0) return { failed: t };
        const r = await call(w.d, w.token, "chat.messages.list", { threadId: w.threadId });
        const hit = (r.data.messages as Array<{ author?: { kind?: string }; body?: string }> | undefined)?.find((x) => x.author?.kind === "agent" && (x.body ?? "").includes(`answer ${word}`));
        return hit ? { failed: null } : null;
      });
      if (ended.failed) {
        failed = ended.failed;
        break;
      }
      answeredTurns++;
      // the turn is over, not only answered: its next step may still be in flight, and a message posted meanwhile joins that turn instead of starting a new one
      await waitFor(async () => {
        await w.d.hooks?.pump?.();
        return (await w.turns("completed")).length >= answeredTurns ? true : null;
      });
    }
    assert.ok(answeredTurns >= 1, "at least the first turn ran");
    assert.ok(failed, `a turn was refused before four were made: ${JSON.stringify(w.steps())}`);
    assert.equal(failed[0]?.error?.code, "engine.goal_budget");
    assert.match(String(failed[0]?.error?.message), /budget of \$0\.50 would be passed.*Raise it to go on\./);
    await ownerHasCard(w, "0.50");
    const rows = w.steps();
    assert.ok(rows.length >= 1);
    for (const r of rows) assert.equal(r.project_id, w.projectId, "each step carries the project the door stamped, written by the host's own service");
    assert.equal(rows.reduce((n, r) => n + r.cost_micros, 0) <= 500_000, true, "what was spent stays inside the budget");
    // a one-shot job (memory upkeep) has no turn to hold a step row: its cost is a one_shot row on the Space
    const oneShots = (w.d.db!.all("SELECT COUNT(*) AS n FROM engine_tool_cost WHERE tool = 'one_shot'")[0] as { n: number }).n;
    assert.equal(w.v.requests.length, rows.length + oneShots, "the vendor saw exactly the steps that were recorded, and the one-shot jobs that were charged");
  });
});
