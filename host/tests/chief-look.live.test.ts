// The daily look on a booted Personal Space, with a scripted model and a scripted search page: the person turns it on, the run acts as that person, it reads their dated task,
// searches, and the idea it picked is theirs to read. Nothing leaves the machine.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePlatform } from "../src/platform/index.ts";
import type { FetchFn } from "../src/platform/probes.ts";
import { loadConfig } from "../src/daemon/config.ts";
import { CODE_ROOT, startDaemon } from "../src/daemon/daemon.ts";
import type { Daemon } from "../src/daemon/daemon.ts";
import { vendor } from "../../fixtures/model-vendor.ts";

const KEY = "test-model-key";
const PASSWORD = "correct horse battery staple 9";
const KEYS = {
  personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk",
  publicKey: "cHVibGljLWtleQ==",
  privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk",
  spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }],
};
const caddyFetch: FetchFn = () => Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: () => Promise.resolve('{"apps":{"http":{}}}') });
const PAGE = '<a class="result__a" href="https://example.org/holidays">Holidays in Penang</a><a class="result__snippet">The consulate is closed on Friday.</a>';

type Answer = ReturnType<typeof JSON.parse>;
async function call(d: Daemon, token: string | null, cap: string, input: unknown): Promise<{ status: number; data: Answer }> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: body.data ?? body };
}

test("a person turns the daily look on, the run acts as them, and the idea it found is there", async () => {
  const v = await vendor();
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((u: unknown, i?: RequestInit) => {
    const url = String((u as { url?: string })?.url ?? u);
    return realFetch(url.startsWith("https://api.openai.com") ? url.replace("https://api.openai.com", v.base) : (u as string), i);
  }) as typeof fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-look-"));
  const asked: string[] = [];
  const page = async (url: string): Promise<Response> => {
    asked.push(url);
    return new Response(PAGE, { status: 200, headers: { "content-type": "text/html" } });
  };
  const d = await startDaemon({
    config: loadConfig(["--data-dir", dir, "--port", "0", "--space", "spc_look", "--space-name", "Space", "--space-kind", "personal"], {}, "1.2.3"),
    codeRoot: CODE_ROOT,
    platform: fakePlatform({
      os: "linux",
      hostname: "look",
      free: 80e9,
      commands: {
        [`findmnt -n -o SOURCE --target ${dir}`]: { stdout: "/dev/mapper/vyre\n" },
        "lsblk -s -n -o TYPE /dev/mapper/vyre": { stdout: "crypt\ndisk\n" },
        "docker info --format {{.ServerVersion}}": { stdout: "27.1.1\n" },
      },
    }),
    fetch: caddyFetch,
    documentNetwork: { fetch: (async (u: unknown) => page(String(u))) as typeof fetch, lookup: async () => ["93.184.216.34"], connect: async r => page(r.url.href) },
    intervals: { fast: 3_600_000, slow: 3_600_000, encryption: 3_600_000, commands: 3_600_000, hooks: 3_600_000 },
    vault: { secret: async () => KEY, signRs256: async () => "" },
  });
  try {
    const code = decodeURIComponent(new URL(d.claim!.url).pathname.split("/").pop() ?? "");
    const device = { deviceName: "Mac", deviceClass: "desktop" };
    const claim = await call(d, null, "identity.claim_owner", { code, spaceId: "spc_look", username: "dana", displayName: "Dana Reyes", password: PASSWORD, ...device, keys: KEYS });
    assert.equal(claim.status, 200, JSON.stringify(claim.data));
    const signed = (await call(d, null, "identity.sign_in", { username: "dana", password: PASSWORD, ...device })).data.session;
    const token = signed.token as string;
    const who = await call(d, token, "identity.whoami", {});
    const me = (who.data.personId ?? who.data.id ?? who.data.principal?.id) as string;
    assert.ok(me, JSON.stringify(who.data));
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ key: Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64") }),
    });
    assert.equal(unlock.status, 204);
    const provider = await call(d, token, "providers.add", { idempotencyKey: "look-provider", providerKey: "openai", connection: "api_key", apiKey: KEY, scope: "mine" });
    assert.equal(provider.status, 200, JSON.stringify(provider.data));
    assert.equal((await call(d, token, "providers.set_space_use", { idempotencyKey: "look-use", providerId: provider.data.provider.id, allow: true })).status, 200);
    const task = await call(d, token, "tasks.create", { idempotencyKey: "look-task", title: "Visa run to Penang", assigned: { kind: "person", id: me }, due: Date.now() + 5 * 86_400_000 });
    assert.equal(task.status, 200, `${me}: ${JSON.stringify(task.data)}`);

    const cal = await call(d, token, "calendar.create_calendar", { idempotencyKey: "look-cal", title: "Personal", personal: true });
    assert.equal(cal.status, 200, JSON.stringify(cal.data));
    const at = Date.now() + 3 * 86_400_000;
    const own = await call(d, token, "calendar.create_event", { idempotencyKey: "look-event", calendarId: cal.data.calendar.id, title: "Dentist in Georgetown", startsAt: at, endsAt: at + 3_600_000 });
    assert.equal(own.status, 200, JSON.stringify(own.data));
    assert.equal((await call(d, token, "calendar.get_event", { eventId: own.data.event.id })).data.own, true);

    // a zone where it is mid-morning now, whenever this runs: the Chief of Staff speaks in the daytime only
    const zone = ["Asia/Bangkok", "Europe/London", "America/New_York", "America/Los_Angeles", "Pacific/Auckland", "Asia/Dubai"].find(z => {
      const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: z, hour: "2-digit", hourCycle: "h23" }).format(Date.now()));
      return h >= 9 && h < 19;
    })!;
    const on = await call(d, token, "agents.look.set", { on: true, zone, idempotencyKey: "look-on" });
    assert.equal(on.status, 200, JSON.stringify(on.data));
    const date = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    v.script.push({ text: "ok" }); // the engine's own one-word check of the account comes first
    v.script.push({ text: JSON.stringify([{ place: "Penang", date, topic: "consulate holiday" }]) });
    v.script.push({ text: JSON.stringify([{ idea: "The consulate is closed on Friday.", about: 1, link: 1 }]) });
    // what Home asks when it is first opened
    const ran = await call(d, token, "agents.look.run", { idempotencyKey: "look-run" });
    assert.equal(ran.status, 200, JSON.stringify(ran.data));
    assert.match(JSON.stringify(v.requests), /Dentist in Georgetown/, "the person's own calendar event was read");
    const got = await call(d, token, "agents.look.get", {});
    assert.equal(got.data.ideas?.[0]?.text, "The consulate is closed on Friday.", `${JSON.stringify(got.data)} model asked ${v.requests.length} times, search ${JSON.stringify(asked)}`);
    assert.equal(got.data.ideas[0].url, "https://example.org/holidays");
    assert.match(got.data.ideas[0].why, /^“Dentist in Georgetown” is in your calendar on /, "why is written from the event the model named");
    assert.equal(asked.length, 1, "one search, of the short place, date and topic");
    assert.ok(!decodeURIComponent(asked[0]!).includes("Visa run"), "the task's words did not leave");
    const again = await call(d, token, "agents.look.run", { idempotencyKey: "look-again" });
    assert.equal(again.data.ran, false, "opening Home again the same day starts nothing");
    assert.equal(asked.length, 1);

    // with no screen open, the Chief of Staff says it in the persons own chat, once
    assert.deepEqual(await d.hooks!.runPeriodic("agents.cos_morning"), [], "no Chief of Staff, nothing said");
    const made = await call(d, token, "agents.create", { idempotencyKey: "look-chief", name: "Kit", role: "Chief of Staff" });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const chosen = await call(d, token, "agents.set_chief", { idempotencyKey: "look-set-chief", agentId: made.data.agent.agentId });
    assert.equal(chosen.status, 200, JSON.stringify(chosen.data));
    // the person has talked with Kit before: the line belongs in that chat
    const main = await call(d, token, "threads.main", { agentId: made.data.agent.agentId, idempotencyKey: "look-main" });
    assert.equal(main.status, 200, JSON.stringify(main.data));
    assert.deepEqual(await d.hooks!.runPeriodic("agents.cos_morning"), [me]);
    const said = async (): Promise<Answer[]> => {
      const list = await call(d, token, "threads.list", {});
      assert.equal(list.status, 200, JSON.stringify(list.data));
      const out: Answer[] = [];
      for (const t of list.data.threads) {
        const got = await call(d, token, "chat.messages.list", { threadId: t.threadId });
        out.push(...(got.data.messages ?? []).filter((m: Answer) => m.blocks?.some((b: Answer) => b.type === "cos_note")));
      }
      return out;
    };
    const lines = await said();
    assert.equal(lines.length, 1, JSON.stringify(lines));
    assert.equal(lines[0].body, "The consulate is closed on Friday.");
    assert.equal(lines[0].author.kind, "agent");
    assert.equal(lines[0].threadId, main.data.thread.threadId, "said in the usual chat, not a new one");
    assert.ok(d.db!.all("SELECT 1 AS x FROM gate_taint WHERE thread_id = ? AND cleared_at IS NULL", lines[0].threadId).length > 0, "the line came from a web page: the chat counts as having read outside words");
    assert.equal(lines[0].blocks[0].data.ideaId, got.data.ideas[0].ideaId);
    const members = await call(d, token, "threads.get", { threadId: lines[0].threadId });
    assert.deepEqual([members.data.thread.members.map((m: Answer) => m.id), members.data.thread.agents.map((a: Answer) => a.agentId)], [[me], [made.data.agent.agentId]], "nobody but the person and their Chief of Staff");
    assert.deepEqual(await d.hooks!.runPeriodic("agents.cos_morning"), [], "one message a day");
    assert.equal((await said()).length, 1);
    const off = await call(d, token, "agents.look.set", { on: false, idempotencyKey: "look-off" });
    assert.equal(off.status, 200, JSON.stringify(off.data));
    assert.deepEqual(await d.hooks!.runPeriodic("agents.cos_morning"), [], "off stops the next run");
  } finally {
    globalThis.fetch = realFetch;
    v.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
