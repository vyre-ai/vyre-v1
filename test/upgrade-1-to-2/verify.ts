// Asks a running Space the questions that matter after an upgrade, using what the fill wrote down in WITNESS.json.
//   node test/upgrade-1-to-2/verify.ts <fixture dir> <base url> <out json> [baseline json]
// Hard checks (each prints PASS or FAIL): every sign-in made before still answers as the same person with no new sign-in; every password still signs in; every Vault item reveals the same values; every file reads back
// the same bytes; every message the fill wrote is still readable, with the same words, wherever it lives now; a new message and a new task can be written.
// Probes: a list of questions asked of the Space whose answers (the set of ids in each) are saved to <out json>; with a baseline from before the upgrade, a probe whose answer changed is printed.
// Exit status is 1 when any hard check fails. No secret is printed.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { unlockVault } from "./lib.ts";
import { agentAllows, rulesOf } from "../../agent/src/tools/access.ts";
import type { ToolDef } from "../../agent/src/tools/types.ts";

const [fixture, base, outFile, baselineFile] = process.argv.slice(2);
if (!fixture || !base || !outFile) {
  console.error("usage: node test/upgrade-1-to-2/verify.ts <fixture dir> <base url> <out json> [baseline json]");
  process.exit(2);
}
type Json = Record<string, any>; // standard-ok: JSON of unknown shape, read by a test tool
const W = JSON.parse(fs.readFileSync(path.join(fixture, "WITNESS.json"), "utf8")) as Json;
const results: { name: string; ok: boolean; why?: string }[] = [];
const check = (name: string, ok: boolean, why = ""): void => {
  results.push({ name, ok, ...(ok ? {} : { why }) });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `: ${why}`}`);
};
let n = 0;
async function raw(token: string | null, cap: string, input: Json): Promise<{ status: number; data: Json; error?: Json }> {
  const r = await fetch(`${base}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ idempotencyKey: `verify:${Date.now()}:${n++}`, ...input }),
  });
  const b = (await r.json().catch(() => ({}))) as Json;
  return { status: r.status, data: (b.data ?? {}) as Json, ...(b.error ? { error: b.error as Json } : {}) };
}
const find = (v: unknown, key: string): unknown => {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Json;
  if (key in o && o[key] != null) return o[key];
  for (const x of Object.values(o)) {
    const f = find(x, key);
    if (f !== undefined) return f;
  }
  return undefined;
};
const O: string = (W.sessions as Json[]).find((s) => s["person"] === "owner")!["token"];
// VERIFY_MODE: "read" (default) asks questions only, so the data can be compared before and after; "write" only writes (a message, a task); "all" is read, then write (what the 1.0 baseline is made with)
const mode = process.env["VERIFY_MODE"] ?? "read";
// ---- agents whose "may not use" and "only these" were set on 1.0 ------------------------------------------------------------------------------------------
// The lists are read back from the running server and put to the one rule every engine asks. No model runs here, so no real turn is tried.
async function limitChecks(save: boolean): Promise<void> {
  const limits = (W.ids["limits"] ?? []) as Json[];
  if (!limits.length) return console.log("NOTE this fixture has no agent with limits, so that check did not run");
  for (const l of limits) {
    const read = async (): Promise<Json | undefined> => (await raw(O, "agents.get", { agentId: l["agentId"] })).data["agent"] as Json | undefined;
    let agent = await read();
    if (save && agent) {
      const denied = [...new Set([...(agent["toolsDenied"] as string[]), "terminal"])];
      const r = await raw(O, "agents.update", { agentId: l["agentId"], patch: { toolsAllowed: agent["toolsAllowed"], toolsDenied: denied } });
      check(`${l["name"]}, limited on 1.0, can still be saved`, r.status === 200, `HTTP ${r.status} ${r.error?.["message"] ?? r.error?.["code"] ?? ""}`);
      agent = await read();
    }
    const rules = rulesOf(agent);
    const when = save ? " after a save" : "";
    const may = (name: string, toolset: string): boolean => agentAllows(rules, { name, toolset } as ToolDef);
    for (const [name, toolset] of l["refuses"] as [string, string][]) check(`${l["name"]} still may not use ${name}${when}`, !!agent && !may(name, toolset), agent ? "it is allowed now" : "the agent can not be read");
    for (const [name, toolset] of l["gives"] as [string, string][]) check(`${l["name"]} may use ${name}${when}`, !!agent && may(name, toolset), agent ? "it is refused now" : "the agent can not be read");
  }
}
// The question the upgrade asks the owner about "only these": Done is pressed as the owner, and the tools the list meant are then on.
async function turnOnCheck(): Promise<void> {
  const limits = ((W.ids["limits"] ?? []) as Json[]).filter((l) => l["onYes"]);
  if (!limits.length) return;
  const title = "Turn on your agents tools?".replace("agents", "agents\u0027");
  const listed = (await raw(O, "tasks.list", { scope: "all" })).data["tasks"] as Json[] | undefined;
  const ask = (listed ?? []).find((t) => t["title"] === title);
  check(`the owner is asked: ${title}`, !!ask, `${(listed ?? []).length} tasks listed, none with that title`);
  if (!ask) return;
  const done = await raw(O, "tasks.transition", { taskId: ask["id"], to: "done" });
  check("the owner can press Done on it", done.status === 200, `HTTP ${done.status} ${done.error?.["message"] ?? done.error?.["code"] ?? ""}`);
  for (const l of limits) {
    let missing = "";
    for (let i = 0; i < 40; i++) {
      const agent = (await raw(O, "agents.get", { agentId: l["agentId"] })).data["agent"] as Json | undefined;
      const rules = rulesOf(agent);
      missing = (l["onYes"] as [string, string][]).filter(([name, toolset]) => !agentAllows(rules, { name, toolset } as ToolDef)).map(([n]) => n).join(", ");
      if (!missing) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    check(`${l["name"]} has the tools the old list meant, once the owner said yes`, !missing, `still off: ${missing}`);
  }
}
async function writeChecks(): Promise<void> {
  if (mode === "write") await limitChecks(true);
  const dm = ((W.ids["chats"] ?? {}) as Json)["dm"]?.["threadId"] as string | undefined;
  const post = dm ? await raw(O, "chat.post", { threadId: dm, body: "A message written by the check" }) : null;
  check("a new message can be written", post?.status === 200, post ? `HTTP ${post.status} ${post.error?.code ?? ""}` : "no chat");
  const task = await raw(O, "tasks.create", { title: "Task made by the check", assigned: { kind: "person", id: (W.people["owner"] as Json)["personId"] } });
  check("a new task can be made", task.status === 200, `HTTP ${task.status} ${task.error?.code ?? ""}`);
}
if (mode === "write") {
  await writeChecks();
  await limitChecks(true);
  await turnOnCheck();
  const bad = results.filter((r) => !r.ok).length;
  console.log(`checks: ${results.length - bad} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
}

// ---- 1. nobody is signed out ----------------------------------------------------------------------------------------------------------------
let signedOut = 0;
for (const s of W.sessions as Json[]) {
  const r = await raw(s["token"], "identity.whoami", {});
  const pid = (find(r.data, "personId") ?? find(r.data, "id")) as string | undefined;
  const want = (W.people[s["person"]] as Json)["personId"] as string;
  if (r.status !== 200 || pid !== want) {
    signedOut++;
    console.log(`  session ${s["person"]} on ${s["device"]}: HTTP ${r.status} ${r.error?.code ?? ""} person ${pid ?? "none"}`);
  }
}
check(`every earlier session still answers as the same person (${(W.sessions as Json[]).length} sessions)`, signedOut === 0, `${signedOut} sessions refused or changed person`);
let badPw = 0;
for (const [name, p] of Object.entries(W.people as Json)) {
  // sign-in is rate limited per address: wait out the limit rather than call a refused sign-in a failure
  let r = await raw(null, "identity.sign_in", { username: p["username"], password: p["password"], deviceName: "After the upgrade", deviceClass: "web" });
  for (let tries = 0; r.status === 429 && tries < 8; tries++) {
    await new Promise((res) => setTimeout(res, 15_000));
    r = await raw(null, "identity.sign_in", { username: p["username"], password: p["password"], deviceName: "After the upgrade", deviceClass: "web" });
  }
  if (r.status !== 200 || !(r.data["session"] as Json | undefined)?.["token"]) {
    badPw++;
    console.log(`  password sign-in ${name}: HTTP ${r.status} ${r.error?.code ?? ""}`);
  }
}
check(`every person can sign in again with the same password (${Object.keys(W.people).length} people)`, badPw === 0, `${badPw} refused`);

// ---- 2. the Vault opens -----------------------------------------------------------------------------------------------------------------------
let badVault = 0;
const unlocked = await unlockVault(base, O, (W.people["owner"] as Json)["password"] as string);
check("the owner's own key bundle opens with the same password and the server accepts the key", unlocked.ok, unlocked.why ?? "");
for (const it of W.secrets as Json[]) {
  const r = await raw(O, "vault.item.reveal", { itemId: it["itemId"], reason: "upgrade check" });
  const got = Object.fromEntries(((r.data["fields"] as Json[] | undefined) ?? []).map((f) => [f["key"], f["value"]]));
  const ok = r.status === 200 && (it["fields"] as Json[]).every((f) => got[f["key"]] === f["value"]);
  if (!ok) {
    badVault++;
    console.log(`  vault item ${it["name"]}: HTTP ${r.status} ${r.error?.code ?? ""}`);
  }
}
check(`every Vault item opens with the same values (${(W.secrets as Json[]).length} items)`, badVault === 0 && (W.secrets as Json[]).length > 0, (W.secrets as Json[]).length ? `${badVault} did not` : "the fixture has no Vault items");

// ---- 3. files read back the same --------------------------------------------------------------------------------------------------------------
let badFile = 0;
for (const [name, f] of Object.entries(W.files as Json)) {
  const binary = /\.bin$/.test(name);
  const r = await raw(O, "files.read", { fileId: f["fileId"], as: binary ? "base64" : "text" });
  const bytes = r.status === 200 ? (binary ? Buffer.from(String(r.data["base64"] ?? ""), "base64") : Buffer.from(String(r.data["text"] ?? ""), "utf8")) : Buffer.alloc(0);
  const sha = crypto.createHash("sha256").update(bytes).digest("hex");
  if (r.status !== 200 || sha !== f["sha256"]) {
    badFile++;
    console.log(`  file ${name}: HTTP ${r.status} ${r.error?.code ?? ""} ${sha === f["sha256"] ? "" : "bytes differ"}`);
  }
}
check(`every file reads back the same bytes (${Object.keys(W.files).length} files)`, badFile === 0, `${badFile} differ`);

// ---- 4. every message is still there, with its words, wherever it lives now --------------------------------------------------------------------------
const chats = (W.ids["chats"] ?? {}) as Json;
let msgTotal = 0;
let msgMissing = 0;
let msgMoved = 0;
const where: Json = {};
for (const [label, c] of Object.entries(chats)) {
  const parent = c["threadId"] as string | undefined;
  for (const mid of (c["roots"] as string[] | undefined) ?? []) {
    msgTotal++;
    const r = await raw(O, "chat.message.get", { threadId: parent, messageId: mid });
    if (r.status !== 200) {
      msgMissing++;
      console.log(`  ${label} root ${mid}: HTTP ${r.status} ${r.error?.code ?? ""}`);
    }
  }
  for (const ch of (c["chains"] as Json[] | undefined) ?? []) {
    for (const mid of ch["replies"] as string[]) {
      msgTotal++;
      let r = await raw(O, "chat.message.get", { threadId: ch["replyThreadId"], messageId: mid });
      if (r.status !== 200) {
        r = await raw(O, "chat.message.get", { threadId: parent, messageId: mid });
        if (r.status === 200) msgMoved++;
      }
      if (r.status !== 200) {
        msgMissing++;
        console.log(`  ${label} reply ${mid} (chain of ${ch["length"]}): HTTP ${r.status} ${r.error?.code ?? ""}`);
      } else (where[String(ch["length"])] ??= []).push(find(r.data, "threadId") === parent ? "parent" : "own thread");
    }
  }
}
check(`every message written before is still readable (${msgTotal} messages, ${msgMoved} now in the parent thread)`, msgMissing === 0, `${msgMissing} missing`);
const summary: Json = {};
for (const [len, w] of Object.entries(where)) {
  const counts: Json = {};
  for (const x of w as string[]) counts[x] = (counts[x] ?? 0) + 1;
  summary[`chain of ${len}`] = counts;
}
console.log("  where reply messages live now:", JSON.stringify(summary));
// a bigger Space (fill-scale.ts): a sample of its chains, every reply readable wherever it lives now
const scale = W.ids["scale"] as Json | undefined;
if (scale) {
  let missing = 0;
  let total = 0;
  for (const c of scale["sample"] as Json[])
    for (const mid of c["replies"] as string[]) {
      total++;
      let r = await raw(O, "chat.message.get", { threadId: c["replyThreadId"], messageId: mid });
      if (r.status !== 200) r = await raw(O, "chat.message.get", { threadId: c["parentThreadId"], messageId: mid });
      if (r.status !== 200) missing++;
    }
  const count = await raw(O, "records.counts", { type: "customer" });
  check(`a sample of the big Space's replies is readable (${total} replies), and its table has ${scale["records"] + 300} rows`, missing === 0 && JSON.stringify(count.data).includes(String(scale["records"] + 300)), `${missing} missing; table answer ${JSON.stringify(count.data).slice(0, 80)}`);
}
// the pin and the reaction put on a reply must still be on it, wherever it lives now
const pinned = ((chats["dm"] as Json | undefined)?.["chains"] as Json[] | undefined)?.find((c) => c["length"] === 2);
if (pinned) {
  const mid = (pinned["replies"] as string[])[1]!;
  let r = await raw(O, "chat.message.get", { threadId: pinned["replyThreadId"], messageId: mid });
  if (r.status !== 200) r = await raw(O, "chat.message.get", { threadId: (chats["dm"] as Json)["threadId"], messageId: mid });
  const asText = JSON.stringify(r.data);
  check("a reaction and a pin put on a reply are still on it", r.status === 200 && find(r.data, "pinned") === true && asText.includes("+1"), `HTTP ${r.status}, pinned ${String(find(r.data, "pinned"))}`);
}

// ---- 5. a new write works ----------------------------------------------------------------------------------------------------------------------

// ---- a question in a private chat, searched for by a colleague. 1.0 showed it to them, so this is asked only of the upgraded Space ("read"), not of a 1.0 server --------------------------------------
const pq = W.ids["privateQuestion"] as Json | undefined;
if (mode === "read") {
  if (!pq) console.log("NOTE this fixture has no task from a private chat, so that check did not run");
  else {
    const as = (who: string): string => (W.sessions as Json[]).find((s) => s["person"] === who)!["token"] as string;
    const asks: [string, Json][] = [["search.query", { q: pq["word"] }], ["tasks.list", { scope: "all" }], ["tasks.get", { taskId: pq["taskId"] }]];
    for (const [cap, input] of asks) {
      const inside = await raw(as(pq["inChat"]), cap, input);
      const outside = await raw(as(pq["outside"]), cap, input);
      const names = (r: { status: number; data: Json }): boolean => r.status === 200 && (JSON.stringify(r.data).includes(pq["taskId"]) || JSON.stringify(r.data.hits ?? r.data.results ?? []).includes(pq["word"]));
      check(`somebody in the private chat still finds its question (${cap})`, names(inside), `HTTP ${inside.status} ${inside.error?.code ?? ""}`);
      check(`a colleague outside the private chat does not find its question (${cap})`, !names(outside), "it was shown to them");
    }
  }
}

if (mode === "read") await limitChecks(false);

// ---- probes: the same questions before and after ------------------------------------------------------------------------------------------------
const idPattern = /^[a-z]{2,6}_[0-9a-f]{8,}$/;
const idsIn = (v: unknown, acc: Set<string> = new Set()): Set<string> => {
  if (typeof v === "string") {
    if (idPattern.test(v)) acc.add(v);
  } else if (Array.isArray(v)) for (const x of v) idsIn(x, acc);
  else if (v && typeof v === "object") for (const x of Object.values(v)) idsIn(x, acc);
  return acc;
};
const PROBES: [string, string, Json][] = [
  ["projects", "projects.list", {}],
  ["tasks", "tasks.list", { scope: "all" }],
  ["agents", "agents.list", { teammates: "include" }],
  ["channels", "channels.list", {}],
  ["chats recent", "chat.recent", {}],
  ["notes", "notes.list", {}],
  ["skills", "skills.list", {}],
  ["automations", "automations.list", {}],
  ["vault items", "vault.items.list", { section: "personal" }],
  ["customers table", "records.counts", { type: "customer" }],
  ["calls", "telephony.call.list", {}],
  ["texts", "telephony.sms.list", {}],
  ["meetings", "meetings.list", {}],
  ["mail conversations", "inbox.threads", {}],
  ["types", "schema.types.list", {}],
  ["files tree", "files.tree", {}],
];
// "all" is how the baseline is made: the check's own writes go in first, so the data holds them and the saved answers include them
if (mode === "all") await writeChecks();
const probes: Json = {};
for (const [name, cap, input] of PROBES) {
  const r = await raw(O, cap, input);
  probes[name] = r.status === 200 ? { ids: [...idsIn(r.data)].sort(), numbers: JSON.stringify(r.data).match(/"(count|total)":\d+/g) ?? [] } : { error: `${r.status} ${r.error?.code ?? ""}` };
}
for (const p of PROBES) for (const cap of [p[1]]) void cap;
const callThread = async (label: string, t: string | undefined): Promise<void> => {
  if (!t) return;
  const r = await raw(O, "chat.messages.list", { threadId: t, limit: 200 });
  probes[`messages of ${label}`] = r.status === 200 ? { ids: ((r.data["messages"] as Json[]) ?? []).map((m) => m["messageId"] as string).sort() } : { error: `${r.status} ${r.error?.code ?? ""}` };
};
for (const [label, c] of Object.entries(chats)) await callThread(label, (c as Json)["threadId"]);
fs.writeFileSync(outFile, JSON.stringify({ at:new Date().toISOString(), checks: results, probes }, null, 1), { mode: 0o600 });

if (baselineFile && fs.existsSync(baselineFile)) {
  const before = (JSON.parse(fs.readFileSync(baselineFile, "utf8")) as Json)["probes"] as Json;
  let same = 0;
  for (const [name, a] of Object.entries(before)) {
    const b = probes[name] as Json | undefined;
    if (b && JSON.stringify(a["ids"] ?? a["error"]) === JSON.stringify(b["ids"] ?? b["error"]) && JSON.stringify(a["numbers"]) === JSON.stringify(b["numbers"])) same++;
    else {
      const gone = ((a["ids"] as string[] | undefined) ?? []).filter((x) => !((b?.["ids"] as string[] | undefined) ?? []).includes(x));
      const added = ((b?.["ids"] as string[] | undefined) ?? []).filter((x) => !((a["ids"] as string[] | undefined) ?? []).includes(x));
      console.log(`  probe differs: ${name}: ${gone.length} ids gone, ${added.length} ids new${b?.["error"] ? `, now ${b["error"]}` : ""}`);
    }
  }
  console.log(`probes: ${same} of ${Object.keys(before).length} answer exactly the same as before the upgrade`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(`checks: ${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
