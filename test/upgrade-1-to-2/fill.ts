// Fills a 1.0 Space with every kind of thing, through 1.0's own capabilities, with made-up data only (no customer's).
//   node test/upgrade-1-to-2/fill.ts <fixture dir> <base url>        (fixture dir holds data/, OWNER.txt; the claim has been done)
// It writes <fixture dir>/WITNESS.json (mode 600): the sign-ins, every id it made and the secret values it stored, so the checks after an upgrade can ask the same questions and compare.
// A call that is refused is recorded under "gaps" in <fixture dir>/FILL-REPORT.txt and the run goes on. No secret is printed.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { makeBundle } from "../../client/src/crypto/keys.ts";
import { unlockVault } from "./lib.ts";

const [fixture, base] = process.argv.slice(2);
if (!fixture || !base) {
  console.error("usage: node test/upgrade-1-to-2/fill.ts <fixture dir> <base url>");
  process.exit(2);
}
const verbose = process.env["FILL_VERBOSE"] === "1";
const DAY = 86_400_000;
const NOW = Date.now();
type Json = Record<string, any>; // standard-ok: JSON of unknown shape, read by a test tool
const done: string[] = [];
const gaps: string[] = [];
const rand = (n: number): string => crypto.randomBytes(n).toString("base64url");
const field = (txt: string, k: string): string => new RegExp(`^${k}: (.*)$`, "m").exec(txt)?.[1] ?? "";

async function raw(token: string | null, cap: string, input: Json, key?: string): Promise<{ status: number; data: Json; error?: Json }> {
  const r = await fetch(`${base}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ idempotencyKey: `fill:${key ?? cap}:${rand(4)}`, ...input }),
  });
  const b = (await r.json().catch(() => ({}))) as Json;
  return { status: r.status, data: (b.data ?? {}) as Json, ...(b.error ? { error: b.error as Json } : {}) };
}
async function call(token: string, label: string, cap: string, input: Json): Promise<Json | null> {
  const r = await raw(token, cap, input, label);
  if (r.status === 200) {
    done.push(`${cap} ${label}`);
    if (verbose) console.log("ok", cap, label, JSON.stringify(r.data).slice(0, 240));
    return r.data;
  }
  const why = `${r.error?.code ?? r.status}: ${(r.error?.details?.errors as string[] | undefined)?.join("; ") ?? r.error?.message ?? ""}`;
  gaps.push(`${cap} ${label}: ${why}`.slice(0, 300));
  if (verbose) console.log("GAP", cap, label, why);
  return null;
}
/** The first value under this key name anywhere in an answer. */
function find(v: unknown, key: string): unknown {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Json;
  if (key in o && o[key] !== undefined && o[key] !== null) return o[key];
  for (const x of Object.values(o)) {
    const f = find(x, key);
    if (f !== undefined) return f;
  }
  return undefined;
}
const str = (v: unknown, key: string): string | undefined => {
  const f = find(v, key);
  return typeof f === "string" ? f : undefined;
};
const deviceIn = (name: string): Json => ({ deviceName: name, deviceClass: "web" });
async function signIn(username: string, password: string, device: string): Promise<{ token: string; personId: string }> {
  const r = await raw(null, "identity.sign_in", { username, password, ...deviceIn(device) }, `signin:${username}:${device}`);
  const s = r.data["session"] as Json | undefined;
  if (!s?.["token"]) throw new Error(`sign in as ${username}: ${r.status} ${JSON.stringify(r.error ?? r.data).slice(0, 200)}`);
  const who = await raw(s["token"] as string, "identity.whoami", {}, `whoami:${rand(3)}`);
  const pid = (str(who.data, "personId") ?? str(who.data, "id") ?? "") as string;
  return { token: s["token"] as string, personId: pid };
}

const witness: Json = { made: new Date(NOW).toISOString(), base, people: {}, agents: {}, sessions: [], ids: {}, secrets: {}, files: {}, notes: "made-up data only" };
const ownerTxt = fs.readFileSync(path.join(fixture, "OWNER.txt"), "utf8");
const spaceId = field(ownerTxt, "Space");
witness.spaceId = spaceId;
const owner = await signIn(field(ownerTxt, "Username"), field(ownerTxt, "Password"), "Laptop");
const O = owner.token;
const spaceInfo = await raw(O, "spaces.get", {}, "space");
owner.personId = ((spaceInfo.data["space"] as Json | undefined)?.["owner"] as string) ?? owner.personId;
witness.people["owner"] = { username: field(ownerTxt, "Username"), password: field(ownerTxt, "Password"), personId: owner.personId };
witness.sessions.push({ person: "owner", device: "Laptop", token: O });
const tokens: Record<string, string> = { owner: O };
const ids: Record<string, string> = { owner: owner.personId };

// ---- people: two members join by invitation, each signs in on three devices -----------------------------------------------------------
for (const [user, name] of [["priya", "Priya Nair"], ["sam", "Sam Ortiz"]] as const) {
  const roles = await raw(O, "access.roles.list", {}, `roles:${user}`);
  const member = ((roles.data["roles"] as Json[] | undefined) ?? []).find((r) => r["name"] === "Member")?.["id"] as string | undefined;
  const inv = await call(O, `invite:${user}`, "members.invites.create", { role: member ?? "rol_member", email: `${user}@fixture.example` });
  const link = inv?.["link"] as string | undefined;
  if (!link) continue;
  const password = `${rand(9)}-${rand(9)}`;
  const recovery = `${rand(3)}-${rand(3)}-${rand(3)}`.toUpperCase();
  const made = await makeBundle(password, recovery, { spaceId });
  const keys = { personKeyByPassword: made.personKeyByPassword, ...(made.personKeyByRecovery ? { personKeyByRecovery: made.personKeyByRecovery } : {}), publicKey: made.publicKey, privateKeyWrapped: made.privateKeyWrapped, spaceKeys: made.spaceKeys };
  const acc = await raw(null, "members.accept", { code: decodeURIComponent(new URL(link).pathname.split("/").pop() ?? ""), username: user, displayName: name, password, ...deviceIn("Laptop"), keys }, `accept:${user}`);
  if (acc.status !== 200) { gaps.push(`members.accept ${user}: ${acc.error?.code ?? acc.status}`); continue; }
  const s = await signIn(user, password, "Laptop");
  tokens[user] = s.token;
  ids[user] = s.personId;
  witness.people[user] = { username: user, password, recovery, personId: s.personId };
  witness.sessions.push({ person: user, device: "Laptop", token: s.token });
}
for (const user of Object.keys(tokens)) {
  const p = witness.people[user] as Json;
  for (const device of ["Phone", "Chrome extension"]) {
    const s = await signIn(p["username"] as string, p["password"] as string, device);
    witness.sessions.push({ person: user, device, token: s.token });
  }
}
for (const k of ["owner", "priya", "sam"]) if (!ids[k]) throw new Error(`stopped: no person id for ${k}`);

// ---- agents -------------------------------------------------------------------------------------------------------------------------
const agent: Record<string, string> = {};
for (const a of [{ key: "mira", name: "Mira", role: "Builder", by: "owner" }, { key: "otto", name: "Otto", role: "Reviewer", by: "priya" }, { key: "sage", name: "Sage", role: "Research", by: "sam" }] as const) {
  const r = await call(O, a.key, "agents.create", { name: a.name, role: a.role, ownerId: ids[a.by], instructions: `You are ${a.name}, a ${a.role.toLowerCase()} for a made-up team.`, sharing: "everyone" });
  const id = r ? str(r, "agentId") ?? str(r, "id") : undefined;
  if (id) agent[a.key] = id;
}
witness.agents = agent;

// ---- two agents with limits, written as 1.0 let them be written: the tool's own name, a whole kind of tool, and the dotted spelling the 1.0 kits used --------
const limits: Json[] = [];
for (const l of [
  { key: "blocked", name: "Nils", allowed: [], denied: ["records.query", "files_read", "terminal"], refuses: [["records_query", "records"], ["files_read", "files"]], gives: [["files_list", "files"]] },
  // "Only these": the old spelling gave nothing on 1.0, so the upgrade gives nothing either until the owner says yes (onYes is what they get then)
  { key: "only", name: "Odile", allowed: ["records.query", "files.read", "files_list"], denied: [], refuses: [["records_query", "records"], ["files_read", "files"], ["records_update", "records"]], gives: [["files_list", "files"]], onYes: [["records_query", "records"], ["files_read", "files"]] },
]) {
  const r = await call(O, `limit:${l.key}`, "agents.create", { name: l.name, role: "Clerk", ownerId: ids["owner"], instructions: `You are ${l.name}.`, tools: { allowed: l.allowed, denied: l.denied }, sharing: "everyone" });
  const id = r ? str(r, "agentId") ?? str(r, "id") : undefined;
  if (id) limits.push({ agentId: id, name: l.name, allowed: l.allowed, denied: l.denied, refuses: l.refuses, gives: l.gives, ...("onYes" in l ? { onYes: l.onYes } : {}) });
}
witness.ids["limits"] = limits;

// ---- projects, goals, tasks ----------------------------------------------------------------------------------------------------------
const projects: Json = {};
for (const [key, title, got] of [["site", "Fixture website", 3], ["prices", "Fixture price change", 2], ["empty", "Fixture empty project", 0]] as const) {
  const members = [{ principal: ids["owner"]!, role: "lead" as const }, ...(ids["priya"] ? [{ principal: ids["priya"], role: "member" as const }] : []), ...(agent["mira"] ? [{ principal: agent["mira"], role: "member" as const }] : [])];
  const r = await call(O, key, "projects.create", { type: "project", title, summary: `${title}, made for the upgrade test`, goal: `${title} is done`, lead: ids["owner"], members });
  if (!r) continue;
  const pid = str(r, "projectId") ?? str(r, "id");
  const prec = str(r, "recordId");
  const projectChannel = str(r, "channelId");
  const mainChat = projectChannel ? await call(O, `${key}:channel`, "channels.get", { channelId: projectChannel }) : null;
  projects[key] = { projectId: pid, recordId: prec, channelId: projectChannel, threadId: mainChat ? str(mainChat, "mainThreadId") : undefined, tasks: [] as string[] };
  if (key !== "empty" && pid && agent["mira"]) {
    const g = await call(O, key, "goals.create", { title: `${title} goal`, outcome: "made up", projectId: pid, leadAgentId: agent["mira"], deadline: NOW + 20 * DAY, start: false, finish: { kind: "number", line: "Pages done", target: 10, unit: "pages", direction: "up", source: { kind: "manual", label: "by hand" } } });
    const gid = g ? str(g, "goalId") ?? str(g, "id") : undefined;
    if (gid) {
      projects[key].goalId = gid;
      for (const [d, v] of [[5, 1], [3, 2], [1, got]] as const) await call(O, `${key}:${d}`, "goals.number.set", { goalId: gid, value: v, at: NOW - d * DAY });
    }
  }
  for (const [t, st] of [["First task", "open"], ["Second task", "open"], ["Finished task", "done"]] as const) {
    const t2 = await call(O, `${key}:${t}`, "tasks.create", { title: t, summary: "made up", assigned: { kind: "person", id: ids["owner"]! }, priority: "normal", due: NOW + 2 * DAY });
    const tid = t2 ? str(t2, "taskId") ?? str(t2, "id") : undefined;
    if (!tid) continue;
    projects[key].tasks.push(tid);
    if (prec) await call(O, `${key}:${t}`, "tasks.links.add", { taskId: tid, recordId: prec });
    if (st === "done") { await call(O, `${key}:${t}`, "tasks.transition", { taskId: tid, to: "doing" }); await call(O, `${key}:${t}`, "tasks.transition", { taskId: tid, to: "done" }); }
  }
}
witness.ids["projects"] = projects;

// ---- chats: a direct chat and a channel with reply chains of every length ------------------------------------------------------------------
const chats: Json = {};
const msgIds = (r: Json | null): string | undefined => (r ? str(r, "messageId") ?? str(r, "id") : undefined);
const threadOf = (r: Json | null): string | undefined => (r ? str(r, "threadId") : undefined);
let pair = ["owner", "priya"];
const who = (i: number): string => pair[i % pair.length]!;

/** One thread with `n` root messages, and under chosen roots a reply chain of the given length, written by two people in turn. */
async function chatWithChains(label: string, threadId: string, chains: number[], members: string[]): Promise<void> {
  pair = members;
  const rec: Json = { threadId, roots: [] as string[], chains: [] as Json[], members };
  for (let i = 0; i < chains.length + 2; i++) {
    const m = await call(tokens[who(i)] ?? O, `${label}:root${i}`, "chat.post", { threadId, body: `${label} message ${i}: made-up words about the plan` });
    const mid = msgIds(m);
    if (!mid) continue;
    rec.roots.push(mid);
    const len = chains[i];
    if (len === undefined) continue;
    const th = await call(O, `${label}:thread${i}`, "chat.thread", { threadId, messageId: mid });
    const replyThread = th ? str(th, "threadId") : undefined;
    if (!replyThread) continue;
    const replies: string[] = [];
    for (let k = 0; k < len; k++) {
      const r = await call(tokens[who(k)] ?? O, `${label}:reply${i}.${k}`, "chat.post", { threadId: replyThread, body: `${label} reply ${i}.${k}` });
      const rid = msgIds(r);
      if (rid) replies.push(rid);
    }
    rec.chains.push({ parentMessageId: mid, replyThreadId: replyThread, length: len, replies });
  }
  chats[label] = rec;
}
const dm = await call(O, "dm", "chat.start", { kind: "chat", title: "Owner and Priya", agentIds: [], personId: ids["priya"], first: "Hello from the fixture" });
const dmThread = threadOf(dm);
if (dmThread) await chatWithChains("dm", dmThread, [1, 2, 3, 4, 6, 10], ["owner", "priya"]);
const sam = await call(O, "dm2", "chat.start", { kind: "chat", title: "Owner and Sam", agentIds: [], personId: ids["sam"] });
if (threadOf(sam)) await chatWithChains("dm2", threadOf(sam)!, [2], ["owner", "sam"]);
const ch = await call(O, "channel", "channels.create", { name: "fixture-team", visibility: "public" });
const chThread = ch ? str(ch, "mainThreadId") : undefined;
if (!chThread) gaps.push("channels.create: no main thread in the answer, so no channel chains were made");
if (chThread) {
  await call(O, "ch:members", "channels.members.add", { channelId: str(ch, "channelId"), personIds: [ids["priya"]!, ids["sam"]!] });
  await chatWithChains("channel", chThread, [1, 3, 5], ["owner", "priya", "sam"]);
}
// project chats: the project's own main chat, and a chat moved into a project by its record
for (const key of ["site", "prices"]) {
  const t = projects[key]?.threadId as string | undefined;
  if (t) await chatWithChains(`project-${key}`, t, key === "site" ? [2, 5] : [1], ["owner", "priya"]);
}
const moved = await call(O, "moved", "chat.start", { kind: "chat", title: "A chat about the website", agentIds: agent["mira"] ? [agent["mira"]] : [], ...(projects["site"]?.recordId ? { recordId: projects["site"].recordId } : {}), first: "Please draft the home page copy" });
if (threadOf(moved)) chats["agent-chat"] = { threadId: threadOf(moved), members: ["owner", "mira"] };
const ask = await call(O, "ask", "chat.start", { kind: "ask", agentIds: agent["otto"] ? [agent["otto"]] : [], scopeType: "project", scopeId: projects["site"]?.projectId, title: "Ask about prices", first: "What is the price of Team?" });
if (threadOf(ask)) chats["ask-pane"] = { threadId: threadOf(ask) };
// a task made from a message inside a reply chain (a chain that must never fold)
const dmRec = chats["dm"] as Json | undefined;
const chain4 = (dmRec?.["chains"] as Json[] | undefined)?.find((c) => c["length"] === 4);
if (chain4?.["replies"]?.[0]) {
  const t = await call(O, "chain-task", "chat.make_task", { threadId: chain4["replyThreadId"], messageId: chain4["replies"][0], title: "Task made from a reply" });
  chats["taskFromReply"] = { taskId: t ? str(t, "taskId") ?? str(t, "id") : undefined, replyThreadId: chain4["replyThreadId"], messageId: chain4["replies"][0] };
}
// a reaction and a pin on a reply that a fold must carry
const chain2 = (dmRec?.["chains"] as Json[] | undefined)?.find((c) => c["length"] === 2);
if (chain2?.["replies"]?.[1]) {
  await call(O, "react", "chat.react", { threadId: chain2["replyThreadId"], messageId: chain2["replies"][1], emoji: "+1" });
  await call(O, "pin", "chat.pin", { threadId: chain2["replyThreadId"], messageId: chain2["replies"][1] });
}
witness.ids["chats"] = chats;

// a question asked in the private chat of the owner and Priya, with the task 1.0 makes of it (the shape of chat's openAsk: kind answer, source the chat; a real one needs a model turn this box does not have)
if (dmThread && ids["priya"]) {
  const q = await call(O, "private-question", "tasks.create", { kind: "answer", title: "Should the Zebrafinch offer go out on Friday?", summary: "Zebrafinch pricing, asked in a private chat", assigned: { kind: "person", id: ids["priya"] }, source: { kind: "chat", id: dmThread }, actions: [{ key: "answer", label: "Answer", note: "required" }] });
  const taskId = q ? str(q, "taskId") ?? str(q, "id") : undefined;
  if (taskId) witness.ids["privateQuestion"] = { taskId, word: "Zebrafinch", inChat: "priya", outside: "sam" };
}

// ---- files: text, markdown and binary, in folders ---------------------------------------------------------------------------------------
const tree = await raw(O, "files.tree", {}, "tree");
const root = ((tree.data["roots"] as Json[] | undefined) ?? []).find((r) => r["key"] === "shared_knowledge")?.["folderId"] as string | undefined;
const files: Json = {};
if (root) {
  const folder = await call(O, "Fixture", "files.folder.create", { name: "Fixture", parentId: root });
  const fid = folder ? str(folder, "folderId") ?? str(folder, "id") : undefined;
  if (fid) {
    witness.ids["folderId"] = fid;
    for (const [name, kind, text] of [["plan.md", "markdown", "# Plan\n\nMade-up text for the upgrade test.\n"], ["notes.txt", "text", "plain notes\nline two\n"], ["table.csv", "text", "a,b\n1,2\n3,4\n"]] as const) {
      const f = await call(O, name, "files.create", { folderId: fid, name, kind, content: { text } });
      const id = f ? str(f, "fileId") ?? str(f, "id") : undefined;
      if (id) files[name] = { fileId: id, sha256: crypto.createHash("sha256").update(text).digest("hex"), bytes: Buffer.byteLength(text) };
    }
    for (const [name, size] of [["picture.bin", 300_000], ["small.bin", 2_000]] as const) {
      const bytes = crypto.randomBytes(size);
      const up = await call(O, name, "files.upload_url", { size, mime: "application/octet-stream" });
      const url = up ? str(up, "url") : undefined;
      const blobId = up ? str(up, "blobId") : undefined;
      if (url && blobId) {
        const put = await fetch(url.startsWith("http") ? url : `${base}${url}`, { method: "PUT", headers: { authorization: `Bearer ${O}`, "content-type": "application/octet-stream" }, body: bytes });
        if (put.status >= 300) { gaps.push(`blob put ${name}: HTTP ${put.status}`); continue; }
        const f = await call(O, name, "files.create", { folderId: fid, name, kind: "other", content: { blobId } });
        const id = f ? str(f, "fileId") ?? str(f, "id") : undefined;
        if (id) files[name] = { fileId: id, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), bytes: size, blobId };
      }
    }
  }
} else gaps.push("files: no Shared knowledge folder");
witness.files = files;

// ---- records: a table of customers (300 rows) ---------------------------------------------------------------------------------------------
await call(O, "types", "schema.apply", { reason: "fixture tables", ops: [{ op: "type.create", type: "customer", def: { title: "Customer", plural: "Customers", icon: "building", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }, { key: "plan", type: "text", title: "Plan" }, { key: "seats", type: "text", title: "Seats" }] } }] });
const rows = Array.from({ length: 300 }, (_, i) => ({ name: `Customer ${String(i).padStart(3, "0")}`, plan: ["Starter", "Team", "Business"][i % 3], seats: String((i % 7) + 1) }));
await call(O, "customers", "records.bulk_upsert", { type: "customer", match: ["name"], rows });
witness.ids["customers"] = 300;

// ---- notes, skills, automations ---------------------------------------------------------------------------------------------------------
const notes: string[] = [];
for (let i = 0; i < 4; i++) {
  const n = await call(O, `note${i}`, "notes.create", { title: `Note ${i}`, body: `Made-up note ${i}`, pinned: i === 0, labels: ["fixture"] });
  const id = n ? str(n, "noteId") ?? str(n, "id") : undefined;
  if (id) notes.push(id);
}
witness.ids["notes"] = notes;
const skills: string[] = [];
for (const [name, desc] of [["fixture-greeting", "Greets a person in a friendly way"], ["fixture-summary", "Summarises a page in five lines"]] as const) {
  const s = await call(O, name, "skills.save", { text: `---\nname: ${name}\ndescription: ${desc}\n---\n\nWhen asked, do this: ${desc}.\n` });
  const id = s ? str(s, "skillId") : undefined;
  if (id) skills.push(id);
}
if (skills[0]) await call(O, "skill-v2", "skills.save", { skillId: skills[0], text: `---\nname: fixture-greeting\ndescription: Greets a person, second version\n---\n\nSecond version of the greeting.\n` });
witness.ids["skills"] = skills;
const autos: string[] = [];
const tpl = await raw(O, "automations.templates.list", {}, "tpl");
witness.ids["automationTemplates"] = Array.isArray(tpl.data["templates"]) ? (tpl.data["templates"] as Json[]).length : 0;
const a1 = await call(O, "auto1", "automations.create", { name: "Fixture: new customer note", description: "made up", definition: { triggers: [{ key: "record_change", filter: { type: "customer", op: "updated" } }], nodes: [{ id: "a", key: "records.create", input: { type: "customer", fields: { name: "Made by an automation" } } }] } });
const a1id = a1 ? str(a1, "id") ?? str(a1, "automationId") : undefined;
if (a1id) autos.push(a1id);
witness.ids["automations"] = autos;

// ---- the Vault: items of several kinds, values recorded so the check can reveal them again ----------------------------------------------------------
const vf = await raw(O, "vault.folders.list", { scope: "mine" }, "vf");
let vfolder = ((vf.data["folders"] as Json[] | undefined) ?? [])[0]?.["id"] as string | undefined;
if (!vfolder) {
  const made = await call(O, "vault-folder", "vault.folders.create", { name: "Fixture secrets", scope: "mine" });
  vfolder = made ? str(made, "id") : undefined;
}
if (!vfolder) gaps.push("vault: no folder to put items in");
const vault: Json[] = [];
if (vfolder) {
  for (const [name, kind, fields] of [
    ["Fixture login", "login", [{ key: "username", value: "fixture-user", secret: false }, { key: "password", value: `pw-${rand(8)}`, secret: true }]],
    ["Fixture API key", "api_key", [{ key: "API_KEY", value: `key-${rand(12)}`, secret: true }]],
    ["Fixture env", "env", [{ key: "DB_URL", value: `postgres://x:${rand(6)}@h/db`, secret: true }, { key: "MODE", value: "test", secret: false }]],
    ["Fixture note", "note", [{ key: "text", value: `secret note ${rand(6)}`, secret: true }]],
  ] as const) {
    // the first item is put before the server holds the person's key (sealed to their public key), the rest after (sealed under their key): both shapes of a Mine item
    if (vault.length === 1) {
      const u = await unlockVault(base, O, (witness.people["owner"] as Json)["password"] as string);
      if (!u.ok) gaps.push(`vault unlock: ${u.why ?? ""}`);
    }
    const r = await call(O, name, "vault.item.put", { folderId: vfolder, name, kind, fields: fields as unknown as Json[] });
    const id = r ? str(r, "id") : undefined;
    if (id) vault.push({ itemId: id, name, kind, fields });
  }
}
witness.secrets = vault;

// ---- mail, calls, texts, a meeting: landed through the capabilities the provider webhooks use, with the Space's own admin token --------------------------------
const adminToken = fs.readFileSync(path.join(fixture, "data", "admin.token"), "utf8").trim();
const A = adminToken;
const mb = await call(O, "mailbox", "mail.mailbox.create", { kind: "shared", address: "team@fixture.example", title: "Team inbox", provider: "inbound_only", privacy: "space" });
const mailboxId = mb ? str(mb, "mailboxId") ?? str(mb, "id") : undefined;
const mail: string[] = [];
for (let i = 0; i < 6; i++) {
  const r = await call(A, `mail${i}`, "mail.ingest", { source: "imap", ...(mailboxId ? { mailboxId } : { envelopeTo: "team@fixture.example" }), providerId: `fx-${i}`, rfcMessageId: `<fx-${i}@fixture.example>`, threadKey: i < 3 ? "fx-thread-a" : `fx-thread-${i}`, direction: "in", from: { address: `customer${i}@fixture.example`, name: `Customer ${i}` }, to: [{ address: "team@fixture.example" }], subject: `Question ${i} about the plan`, text: `Made-up message ${i}.`, receivedAt: NOW - i * 3_600_000 });
  if (r) mail.push(`fx-${i}`);
}
await call(O, "draft", "mail.draft", { ...(mailboxId ? { mailboxId } : {}), to: [{ address: "customer0@fixture.example" }], subject: "Draft reply", text: "A made-up draft" });
witness.ids["mail"] = mail;
// A number is bought from Twilio, which this box cannot do, so the number row is written straight into the telephony table (the one thing here not made through a capability).
{
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path.join(fixture, "data", "modules.db"));
  db.exec("PRAGMA busy_timeout=5000");
  db.prepare("INSERT OR IGNORE INTO telephony_number (id, e164, title, capabilities, state, version, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?)").run("num_fixture1", "+16505550199", "Fixture line", "voice,sms", "active", NOW);
  db.close();
  done.push("telephony_number direct insert");
}
for (let i = 0; i < 3; i++) {
  await call(A, `call${i}`, "telephony.ingest_voice", { callSid: `CAfixture${i}`, from: `+1650555010${i}`, to: "+16505550199", status: "ringing" });
  await call(A, `callend${i}`, "telephony.ingest_status", { sid: `CAfixture${i}`, kind: "call", status: "completed", durationSec: 30 + i, at: NOW - i * 600_000 });
}
await call(A, "sms0", "telephony.ingest_sms", { messageSid: "SMfixture0", from: "+16505550100", to: "+16505550199", body: "Hello from a made-up number", at: NOW - 60_000 });
await call(A, "meeting", "meetings.ingest", { source: "zoom", providerRef: "fx-meeting-1", title: "Fixture call", startsAt: NOW - DAY, endsAt: NOW - DAY + 1_800_000, attendees: [{ email: "customer0@fixture.example", name: "Customer 0" }], status: "ended" });

// Engine sessions: a session is made by a real model turn, which this box has no account for, so the rows are written straight into the engine table with the 1.0 shape (the second thing here not made
// through a capability). Two people in one chat with one agent give the re-key its collision; the newest row must survive it.
{
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path.join(fixture, "data", "modules.db"));
  db.exec("PRAGMA busy_timeout=5000");
  db.exec("CREATE TABLE IF NOT EXISTS engine_cli_sessions (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL, driver TEXT NOT NULL, session_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id, person, driver))");
  const t = (chats["agent-chat"] as Json | undefined)?.["threadId"] as string | undefined;
  const sessions: Json[] = [];
  if (t && agent["mira"]) {
    for (const [person, driver, sid, at] of [
      [ids["owner"]!, "claude", "sess-owner-old", NOW - 5 * DAY],
      [ids["priya"]!, "claude", "sess-priya-new", NOW - DAY],
      [ids["sam"]!, "claude", "sess-sam-mid", NOW - 3 * DAY],
      [ids["owner"]!, "codex", "sess-owner-codex", NOW - 2 * DAY],
    ] as const) {
      db.prepare("INSERT OR REPLACE INTO engine_cli_sessions (thread_id, agent_id, person, driver, session_id, at) VALUES (?, ?, ?, ?, ?, ?)").run(t, agent["mira"], person, driver, sid, at);
      sessions.push({ threadId: t, agentId: agent["mira"], person, driver, sessionId: sid, at });
    }
    done.push("engine_cli_sessions direct insert");
  }
  db.close();
  witness.ids["engineSessions"] = sessions;
}

fs.writeFileSync(path.join(fixture, "WITNESS.json"), JSON.stringify(witness, null, 1), { mode: 0o600 });
// what the check will rely on: a thing that was meant to be made and silently was not is a gap, not a smaller fixture
const made = (witness.ids["projects"] ? Object.values(witness.ids["projects"] as Json) : []) as Json[];
const chainCount = Object.values(chats).reduce((n: number, c) => n + (((c as Json)["chains"] as unknown[] | undefined)?.length ?? 0), 0);
const wants: Array<[string, number, number]> = [
  ["projects", made.length, 3], ["goals", made.filter((p) => p["goalId"]).length, 2], ["tasks", made.reduce((n, p) => n + ((p["tasks"] as unknown[]) ?? []).length, 0), 9],
  ["chat threads with chains", Object.values(chats).filter((c) => ((c as Json)["chains"] as unknown[] | undefined)?.length).length, 5], ["reply chains", chainCount, 12],
  ["files", Object.keys(files).length, 5], ["notes", notes.length, 4], ["skills", skills.length, 2], ["automations", autos.length, 1], ["Vault items", vault.length, 4], ["mail messages", mail.length, 6], ["agents", Object.keys(agent).length, 3], ["agents with limits", limits.length, 2],
];
for (const [what, got, want] of wants) if (got < want) gaps.push(`fixture is short: ${what} ${got} of ${want}`);
witness.made = Object.fromEntries(wants.map(([what, got]) => [what, got]));
fs.writeFileSync(path.join(fixture, "WITNESS.json"), JSON.stringify(witness, null, 1), { mode: 0o600 });
const report = [`Fill run ${new Date().toISOString()}`, `Calls that worked: ${done.length}`, `Calls refused: ${gaps.length}`, ...gaps.map((g) => `  - ${g}`)].join("\n");
fs.writeFileSync(path.join(fixture, "FILL-REPORT.txt"), report + "\n");
console.log(report);
