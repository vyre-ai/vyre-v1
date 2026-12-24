// An agent that was not given the calendar a meeting would go in is told before anyone is asked for a yes: a yes never hands an agent a calendar. Found by examiner, 23 Dec.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bootHour, model, twoMembers, DOMAIN, SA_KEY_JSON } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";
import type { OpenSession, ToolResult } from "../agent/src/turn-engine/types.ts";
type Json = Record<string, unknown>;
interface Listed { holds: { taskId: string }[]; calendars: { id: string; provider?: string }[] }
let h: Hour, a: Person;
const NOW = Date.now(), DAY = 86_400_000;
const store = new Map<string, Json>();
const asked: string[] = [];
let n = 0;
const rep = (status: number, json?: unknown) => ({
  status, ok: status < 400, text: async () => (json === undefined ? "" : JSON.stringify(json)), json: async () => json,
  arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(json ?? "")).buffer,
  headers: { get: (k: string) => (k.toLowerCase() === "content-type" ? "application/json" : null) },
});
const http = async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
  const u = new URL(url), m = init.method ?? "GET";
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return fetch(url, init);
  const sub = /^Bearer at\|([^|]+)\|/.exec(init.headers?.authorization ?? init.headers?.Authorization ?? "")?.[1];
  if (!sub) return rep(401, { error: { code: 401, errors: [{ reason: "authError" }] } });
  if (u.pathname.includes("/calendar/v3/")) {
    const one = /\/events\/([^/]+)$/.exec(u.pathname)?.[1];
    if (m !== "GET") asked.push(`${m} ${u.pathname.split("/").pop()} ${u.search} conf=${String(init.body ?? "").includes("conferenceData")}`);
    const withLink = (e: Json) => (e.conferenceData ? { ...e, hangoutLink: "https://meet.google.com/abc-defg-hij" } : { ...e, conferenceData: undefined });
    if (u.pathname.endsWith("/events") && m === "POST") {
      const b = JSON.parse(init.body); const e = { ...b, id: b.id ?? `gev${++n}`, status: "confirmed", updated: new Date().toISOString() };
      store.set(e.id, e); return rep(200, withLink(e));
    }
    if (one) {
      const e = store.get(one); if (!e) return rep(404, { error: { code: 404 } });
      if (m === "DELETE") { store.delete(one); return rep(204); }
      if (m === "PATCH" || m === "PUT") Object.assign(e, JSON.parse(init.body));
      return rep(200, withLink(e));
    }
    return rep(200, { items: [], nextSyncToken: "s1" });
  }
  if (u.pathname.endsWith("/profile")) return rep(200, { emailAddress: sub, historyId: "500" });
  if (u.pathname.endsWith("/messages")) return rep(200, { messages: [] });
  if (u.pathname.endsWith("/history")) return rep(200, { history: [], historyId: "600" });
  if (u.pathname.endsWith("/files")) return rep(200, { files: [] });
  if (u.pathname.includes("/changes")) return rep(200, { changes: [], newStartPageToken: "2" });
  if (u.hostname === "admin.googleapis.com") return rep(200, { users: [] });
  return rep(200, {});
};
const key = () => `exm-${Math.random().toString(36).slice(2)}`;
const planner: OpenSession = async (spec) => {
  const base = await model(spec);
  const wait = new Map<string, (r: ToolResult) => void>();
  let c = 0;
  return {
    ...base,
    warm: true,
    async *send(input) {
      const m = /PLANIT (\{.*\})/s.exec(String((input.trigger as { body?: unknown } | undefined)?.body ?? ""));
      if (!m) return yield* base.send(input);
      const want = JSON.parse(m[1]!) as { q: string; tool: string; input: Json };
      const out: ToolResult[] = [];
      for (const [name, inp] of [["tool_search", { query: want.q }], [want.tool, want.input]] as const) {
        const id = `pl_${++c}`;
        const got = new Promise<ToolResult>((r) => wait.set(id, r));
        yield { type: "tool_call", id, name, input: inp };
        out.push(await got);
      }
      yield { type: "text", text: "PLANNED " + JSON.stringify(out[1]).slice(0, 500) };
      yield { type: "done" };
    },
    sendToolResult(id, r) {
      const done = wait.get(id);
      if (!done) return base.sendToolResult(id, r);
      wait.delete(id);
      done(r);
    },
  };
};
before(async () => { h = await bootHour("meetgrant", { http, engineOpenSession: planner }); });
after(async () => { await h?.stop(); });
test("an agent without the calendar is told at once, and with it a yes plans the meeting", async () => {
  const times = { startsAt: NOW + DAY, endsAt: NOW + DAY + 1_800_000, attendees: [] };
  await h.owner.call("company.start", { provider: "google" });
  const folder = (await h.owner.call("vault.folders.create", { name: "Conn", scope: "shared", idempotencyKey: key() })).folder.id;
  const item = await h.owner.call("vault.item.put", { folderId: folder, name: "Google_DWD", kind: "other", idempotencyKey: key(), fields: [{ key: "json", value: SA_KEY_JSON, secret: true }] });
  await h.owner.call("google.dwd.setup", { vaultItem: item.item.handle, adminEmail: `ilian@${DOMAIN}`, idempotencyKey: key() });
  ({ a } = await twoMembers(h));
  await h.d.hooks?.pump?.();
  await h.owner.call("company.connect", { idempotencyKey: key() });
  await h.d.hooks!.runPeriodic("google.adopt_polls");
  const g = ((await a.call("calendar.list_calendars", { scope: "mine" })) as unknown as Listed).calendars.find((c) => c.provider === "google");
  const own = (await a.call("agents.create", { name: "Aina helper", role: "Helps Aina." })).agent.agentId as string;
  const plan = async (title: string, provider = "meet") => {
    const seen = new Set(((await a.call("gate.holds.list", {})) as unknown as Listed).holds.map((x) => x.taskId));
    const threadId = (await a.call("chat.start", { kind: "chat", agentIds: [own] })).thread.threadId;
    const input = { title, provider, ...times, idempotencyKey: key() };
    await a.call("chat.post", { threadId, body: "PLANIT " + JSON.stringify({ tool: "meetings_schedule", q: "meetings schedule plan a meeting", input }), mentions: [{ kind: "agent", id: own }] });
    let hold: { taskId: string } | undefined, reply = "";
    for (let i = 0; i < 120 && !hold && !reply; i++) {
      hold = ((await a.call("gate.holds.list", { states: ["held"] })) as unknown as Listed).holds.find((x) => !seen.has(x.taskId));
      reply = /PLANNED .{0,400}/.exec(JSON.stringify(await a.call("chat.messages.list", { threadId })))?.[0] ?? "";
      if (!hold && !reply) await new Promise((r) => setTimeout(r, 100));
    }
    return { hold, reply };
  };
  const without = await plan("Without the calendar");
  assert.equal(without.hold, undefined, "nobody is asked for a yes");
  assert.match(without.reply, /not been given this calendar/);
  assert.equal(store.size, 0);
  // a Zoom call is refused at the same point, so no Zoom meeting is made for a meeting that can not be planned
  const zoom = await plan("A Zoom call without the calendar", "zoom");
  assert.equal(zoom.hold, undefined, "nobody is asked for a yes");
  assert.match(zoom.reply, /not been given this calendar/);
  await a.call("access.share", { resource: { type: "calendar", id: g.id }, subject: { kind: "agent", id: own }, level: "edit", idempotencyKey: key() });
  const withIt = await plan("With the calendar");
  assert.ok(withIt.hold, `a person is asked: ${withIt.reply}`);
  await a.call("tasks.act", { taskId: withIt.hold.taskId, action: "approve", idempotencyKey: key() });
  assert.deepEqual([...store.values()].map((e) => e.summary), ["With the calendar"]);
});
