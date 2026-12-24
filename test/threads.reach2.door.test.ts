// R-3 on the per-person design, through the real door: the chat module tells the access module where a thread lives (the project when it is open to the project, the Space when it is narrowed) and who is let into it
// (a grant of their own each, tagged reach:<thread>); the kernel's authorize, which search, huddles and the engine all ask, then refuses a project member who is not seated. The gateway's move of the thread is
// done here by reading the home the chat module last told the door (chat_thread_door), as the gateway does from the thread.updated event.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers as chat } from "../modules/chat/impl.ts";
import { harness } from "../modules/chat/fixtures/harness.ts";
import type { Harness } from "../modules/chat/fixtures/harness.ts";
import { putPrincipal } from "../modules/access/handlers/roles.ts";
import { reachGrant, share, unshare } from "../modules/access/handlers/share.ts";
import type { ShareCtx } from "../modules/access/handlers/share.ts";
import { MemoryDb } from "../modules/access/fixtures/db.ts";
import { EVERYONE, storeOf } from "../modules/access/projections.ts";
import { authorize } from "../kernel/src/authorize/index.ts";
import { evalPred, scopeFor } from "../kernel/src/authorize/scope.ts";

const NOW = 1_700_000_000_000;
const DANA = "usr_dana";
const MAYA = "usr_maya";
const LEO = "usr_leo";
const PRJ = "prj_alpha";
type Out = { thread: { threadId: string } } & Record<string, unknown>;
type Fn = (ctx: Harness["ctx"], input: Record<string, unknown>) => Promise<Out>;
const c = chat as unknown as Record<string, Fn>;
let n = 0;
const k = () => `k${++n}`;

function world() {
  const db = new MemoryDb();
  const base: ShareCtx = { space: "spc_chattest", principal: { kind: "person", id: DANA }, trace: { traceId: "0123456789abcdef0123456789abcdef" }, now: () => NOW, db, emit() {} };
  const store = storeOf(base);
  const everyone = store.groups.get(EVERYONE)!;
  for (const id of [DANA, MAYA, LEO]) {
    putPrincipal(store, { id, kind: "person", name: id });
    store.setRoles(id, ["rol_member"]);
    everyone.members.push({ kind: "person", id });
  }
  store.resources.set("spc_chattest", { id: "spc_chattest", type: "space", parentId: null, label: "public", ownerId: DANA, holds: 0, row: {} } as never);
  store.resources.set(PRJ, { id: PRJ, type: "project", parentId: "spc_chattest", label: "public", ownerId: DANA, holds: 0, row: { title: "Alpha" } } as never);
  store.bump();
  const as = (id: string): ShareCtx => ({ ...base, principal: { kind: "person", id } });
  return { store, as, base };
}
type W = ReturnType<typeof world>;

async function wired(w: W, caller: { kind: "person" | "service"; id: string } = { kind: "person", id: DANA }) {
  const hn = harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_alpha" } }),
      "projects.members.list": () => ({ members: [DANA, MAYA, LEO].map((p) => ({ principal: p, role: "member", kind: "person" })) }),
      "access.share": (i) => share({ ...w.base, principal: caller }, i as never),
      "access.unshare": (i) => unshare({ ...w.base, principal: caller }, i as never),
      // chat calls it nested (depth 1), or the host service does the backfill: the two ways it is allowed
      "access.reach_grant": (i) => reachGrant({ ...w.base, principal: caller, depth: 1, callerCap: "threads.set_reach", callerModule: "chat" } as never, i as never),
    },
  });
  for (const p of [MAYA, LEO]) await share(w.as(DANA), { resource: { type: "project", id: PRJ }, subject: { kind: "person", id: p }, level: "edit" } as never);
  /** the gateway's registration and move: a thread lives where the chat module last told the door (its project when open, else the Space) */
  const place = (id: string): void => {
    const told = hn.rows("SELECT home FROM chat_thread_door WHERE thread = ?", id)[0] as { home?: string } | undefined;
    const home = told?.home ?? "spc_chattest";
    w.store.resources.set(id, { id, type: "thread", parentId: home, label: "public", ownerId: DANA, holds: 0, row: {} } as never);
    w.store.bump();
  };
  const open = async (): Promise<string> => {
    const id = (await c["threads.start"]!(hn.ctx, { kind: "chat", agentIds: ["agt_intake"], projectId: PRJ, idempotencyKey: k() })).thread.threadId;
    place(id);
    return id;
  };
  return { hn, open, place };
}
const may = (w: W, who: string, id: string, level: "view" | "edit" = "view") =>
  authorize(w.store.snapshot(), { principal: who, action: { perm: null, level }, resource: { type: "thread", id }, now: NOW }).effect;

test("a chat open to the project lives in the project: every project member reaches it, and a person outside the project does not", async () => {
  const w = world();
  const { open } = await wired(w);
  const id = await open();
  for (const p of [DANA, MAYA, LEO]) assert.equal(may(w, p, id), "allow", p);
});

test("narrowed to some people it leaves the project: an unseated project member is refused, the seated and the owner are in", async () => {
  const w = world();
  const { hn, open, place } = await wired(w);
  const id = await open();
  await c["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  place(id);
  assert.equal(may(w, DANA, id), "allow", "its owner stays in");
  assert.equal(may(w, MAYA, id), "allow", "a seated person");
  assert.equal(may(w, LEO, id), "deny", "a project member who is not seated");
  assert.equal(may(w, LEO, id, "edit"), "deny");
});

test("seating someone lets them in, unseating takes it away, opening the thread gives it back to the project", async () => {
  const w = world();
  const { hn, open, place } = await wired(w);
  const id = await open();
  await c["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  place(id);
  await c["threads.members.add"]!(hn.ctx, { threadId: id, personId: LEO, idempotencyKey: k() });
  assert.equal(may(w, LEO, id), "allow", "seated now");
  await c["threads.members.remove"]!(hn.ctx, { threadId: id, personId: LEO, idempotencyKey: k() });
  assert.equal(may(w, LEO, id), "deny", "and out again");
  await c["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "project", idempotencyKey: k() });
  place(id);
  assert.equal(may(w, LEO, id), "allow", "open to the project again");
});

test("a chat on its own moved into a project stays with its people, and a seated person of it is let in", async () => {
  const w = world();
  const { hn, place } = await wired(w);
  const own = (await c["threads.start"]!(hn.ctx, { kind: "chat", agentIds: ["agt_intake"], idempotencyKey: k() })).thread.threadId;
  place(own);
  await c["threads.members.add"]!(hn.ctx, { threadId: own, personId: MAYA, idempotencyKey: k() });
  await c["threads.move"]!(hn.ctx, { threadId: own, projectId: PRJ });
  place(own);
  assert.equal(may(w, LEO, own), "deny", "a private chat moved into the project is not opened to the project");
  assert.equal(may(w, MAYA, own), "allow", "a person already in it keeps it");
});

test("LEAVE: a seated person who leaves a narrowed thread no longer reaches it", async () => {
  const w = world();
  const { hn, open, place } = await wired(w);
  const id = await open();
  await c["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  place(id);
  assert.equal(may(w, MAYA, id), "allow");
  await c["threads.leave"]!(hn.as({ kind: "person", id: MAYA }), { threadId: id, idempotencyKey: k() });
  place(id);
  assert.equal(may(w, MAYA, id), "deny", "left, so out at the door too");
});

test("FOLLOW: a person who follows and then stops following a narrowed thread is not left with its grant", async () => {
  const w = world();
  const { hn, open, place } = await wired(w);
  const id = await open();
  await c["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  place(id);
  await c["threads.members.add"]!(hn.ctx, { threadId: id, personId: LEO, idempotencyKey: k() });
  assert.equal(may(w, LEO, id), "allow");
  const asLeo = hn.as({ kind: "person", id: LEO });
  await c["threads.follow"]!(asLeo, { threadId: id, follow: false, idempotencyKey: k() }).then(() => null, (e: unknown) => e);
  await c["threads.leave"]!(asLeo, { threadId: id, idempotencyKey: k() }).then(() => null, (e: unknown) => e);
  place(id);
  assert.equal(may(w, LEO, id), "deny", "gone from the thread, gone from the door");
});

test("BACKFILL: the host service puts an old chat under its project with its people, and the door follows", async () => {
  const w = world();
  const { hn, place } = await wired(w, { kind: "service", id: "svc_host" });
  const root = (await c["threads.start"]!(hn.ctx, { kind: "chat", agentIds: ["agt_intake"], idempotencyKey: k() })).thread.threadId;
  place(root);
  await c["threads.members.add"]!(hn.ctx, { threadId: root, personId: MAYA, idempotencyKey: k() });
  const host = hn.as({ kind: "service", id: "svc_host" });
  await c["threads.assign_project"]!(host, { links: [{ pointer: 6, projectId: PRJ, threadId: root, reach: "people" }] });
  place(root);
  assert.equal(may(w, LEO, root), "deny");
  assert.equal(may(w, MAYA, root), "allow");
});


test("SEARCH and lists: the same refusal through the door's scope, which search, huddles and the engine use to list; an agent with nobody it acts for sees nothing", async () => {
  const w = world();
  putPrincipal(w.store, { id: "agt_intake", kind: "agent", name: "Intake" });
  w.store.bump();
  // an agent reaches the Space by its own grant, made with the agent
  await share(w.as(DANA), { resource: { type: "space", id: "spc_chattest" }, subject: { kind: "agent", id: "agt_intake" }, level: "use" } as never);
  const { hn, open, place } = await wired(w);
  const id = await open();
  const agentMay = (asker: string): string => authorize(w.store.snapshot(), { principal: "agt_intake", actingFor: asker, action: { perm: null, level: "view" }, resource: { type: "thread", id }, now: NOW }).effect;
  const sees = (who: string, actingFor?: string): boolean => {
    const r = scopeFor(w.store.snapshot(), { principal: who, ...(actingFor ? { actingFor } : {}), entityType: "thread", level: "view", now: NOW });
    return evalPred(r.predicate, { id, owner_id: DANA, label: 0, holds: 0 });
  };
  for (const p of [DANA, MAYA, LEO]) assert.equal(sees(p), true, p + " reads an open chat of the project");
  await c["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [MAYA], idempotencyKey: k() });
  place(id);
  assert.equal(sees(DANA), true, "owner");
  assert.equal(sees(MAYA), true, "seated");
  assert.equal(sees(LEO), false, "a project member who is not seated is not listed it");
  assert.equal(sees("agt_intake", LEO), false, "an agent acting for the unseated person is not either");
  assert.equal(sees("agt_intake", MAYA), true, "an agent acting for a seated person is");
  assert.equal(agentMay(LEO), "deny", "authorize agrees for the agent acting for the unseated person");
  assert.equal(agentMay(MAYA), "allow", "and for the agent acting for a seated one");
  const none = scopeFor(w.store.snapshot(), { principal: "agt_intake", entityType: "thread", level: "view", now: NOW });
  assert.equal(none.emptyBecause, "agent_needs_actor", "an agent with nobody it acts for sees nothing");
});
