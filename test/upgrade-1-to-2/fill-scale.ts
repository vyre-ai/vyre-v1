// Makes a fixture bigger, for timing: one channel with many roots, each with a reply chain, and a large table. Made-up words only.
//   node test/upgrade-1-to-2/fill-scale.ts <fixture dir> <base url> [chains, default 1500] [records, default 5000]
// Run it against a 1.0 server on a copy of the fixture, then stop the server and snapshot the folder. It adds to WITNESS.json under ids.scale so the check can read a sample back.
import fs from "node:fs";
import path from "node:path";
import { makeBundle } from "../../client/src/crypto/keys.ts";

const [fixture, base, chainsArg, recordsArg] = process.argv.slice(2);
if (!fixture || !base) {
  console.error("usage: node test/upgrade-1-to-2/fill-scale.ts <fixture dir> <base url> [chains] [records]");
  process.exit(2);
}
const CHAINS = Number(chainsArg ?? 1500);
const RECORDS = Number(recordsArg ?? 5000);
type Json = Record<string, any>; // standard-ok: JSON of unknown shape, read by a test tool
const W = JSON.parse(fs.readFileSync(path.join(fixture, "WITNESS.json"), "utf8")) as Json;
const tokenOf = (p: string): string => (W.sessions as Json[]).find((s) => s["person"] === p)!["token"];
let n = 0;
async function call(token: string, cap: string, input: Json): Promise<Json> {
  // chat.post is limited to 120 a minute for each person: the work waits its turn rather than going round the limit
  for (let tries = 0; tries < 600; tries++) {
    const r = await fetch(`${base}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ idempotencyKey: `scale:${n++}:${Math.random().toString(36).slice(2)}`, ...input }),
    });
    const b = (await r.json().catch(() => ({}))) as Json;
    if (r.status === 429) {
      await new Promise((res) => setTimeout(res, 1500));
      continue;
    }
    if (r.status !== 200) throw new Error(`${cap}: HTTP ${r.status} ${b.error?.code ?? ""} ${b.error?.message ?? ""}`);
    return (b.data ?? {}) as Json;
  }
  throw new Error(`${cap}: still rate limited after 15 minutes`);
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
const O = tokenOf("owner");
const P = tokenOf("priya");
const S = tokenOf("sam");
const who = [O, P, S];
const t0 = Date.now();
const ch = await call(O, "channels.create", { name: "scale-room", visibility: "public" });
const room = String(find(ch, "mainThreadId"));
// EXTRA_POSTERS=n: n more members join by invitation, because chat.post is limited for each person and a Space of a real size has many people writing
const extraIds: string[] = [];
const roles = await call(O, "access.roles.list", {});
const memberRole = ((roles["roles"] as Json[]) ?? []).find((r) => r["name"] === "Member")?.["id"] as string | undefined;
for (let k = 0; k < Number(process.env["EXTRA_POSTERS"] ?? 0); k++) {
  const user = `poster${k}`;
  const inv = await call(O, "members.invites.create", { role: memberRole ?? "rol_member", email: `${user}@fixture.example` });
  const link = String(find(inv, "link"));
  const password = `${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  const made = await makeBundle(password, `${Math.random().toString(36).slice(2, 5)}-${Math.random().toString(36).slice(2, 5)}`.toUpperCase(), { spaceId: W.spaceId });
  const keys = { personKeyByPassword: made.personKeyByPassword, ...(made.personKeyByRecovery ? { personKeyByRecovery: made.personKeyByRecovery } : {}), publicKey: made.publicKey, privateKeyWrapped: made.privateKeyWrapped, spaceKeys: made.spaceKeys };
  let acc: Response;
  for (let tries = 0; ; tries++) {
    acc = await fetch(`${base}/v1/members/accept`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idempotencyKey: `scale-accept-${k}-${Math.random().toString(36).slice(2)}`, code: decodeURIComponent(new URL(link).pathname.split("/").pop() ?? ""), username: user, displayName: `Poster ${k}`, password, deviceName: "Laptop", deviceClass: "web", keys }) });
    if (acc.status !== 429 || tries > 40) break;
    await new Promise((res) => setTimeout(res, 10_000)); // sign-up is limited for each address: wait it out
  }
  const accBody = (await acc.json()) as Json;
  const tok = String(find(accBody, "token"));
  if (acc.status !== 200 || tok === "undefined") throw new Error(`accept ${user}: HTTP ${acc.status}`);
  const who2 = await call(tok, "identity.whoami", {});
  extraIds.push(String(find(who2, "personId") ?? find(who2, "id")));
  who.push(tok);
}
await call(O, "channels.members.add", { channelId: find(ch, "channelId"), personIds: [(W.people["priya"] as Json)["personId"], (W.people["sam"] as Json)["personId"], ...extraIds] });
const lengths = [1, 2, 3, 4, 5, 8];
const sample: Json[] = [];
let posted = 0;
async function one(i: number): Promise<void> {
  const len = lengths[i % lengths.length]!;
  const root = String(find(await call(who[i % who.length]!, "chat.post", { threadId: room, body: `scale root ${i}: made-up words` }), "messageId"));
  const th = String(find(await call(O, "chat.thread", { threadId: room, messageId: root }), "threadId"));
  const replies: string[] = [];
  for (let k = 0; k < len; k++) replies.push(String(find(await call(who[(i + k + 1) % who.length]!, "chat.post", { threadId: th, body: `scale reply ${i}.${k}` }), "messageId")));
  posted += 1 + len;
  if (i % 150 === 0) sample.push({ parentThreadId: room, parentMessageId: root, replyThreadId: th, length: len, replies });
}
const POOL = Math.max(8, who.length);
let next = 0;
await Promise.all(Array.from({ length: POOL }, async () => { for (;;) { const i = next++; if (i >= CHAINS) return; await one(i); } }));
const rows = Array.from({ length: RECORDS }, (_, i) => ({ name: `Scale customer ${i}`, plan: ["Starter", "Team", "Business"][i % 3], seats: String(i % 9) }));
for (let i = 0; i < rows.length; i += 1000) await call(O, "records.bulk_upsert", { type: "customer", match: ["name"], rows: rows.slice(i, i + 1000) });
W.ids["scale"] = { room, chains: CHAINS, messages: posted + CHAINS, records: RECORDS, sample };
fs.writeFileSync(path.join(fixture, "WITNESS.json"), JSON.stringify(W, null, 1), { mode: 0o600 });
console.log(`added ${CHAINS} reply chains (${posted + CHAINS} messages incl. roots) and ${RECORDS} records in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
