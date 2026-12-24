// A phone that was offline through the upgrade comes back and replays what it did against the old reply threads (read marks, opening, listing, catching up). Run against an upgraded Space.
//   node test/upgrade-1-to-2/replay.ts <work dir with WITNESS.json> <base url>
// For every reply chain the fill made: the same calls the phone would send, as each person, against the old reply thread id. Prints the status of each, and where the answer says the thread now is.
import fs from "node:fs";
import path from "node:path";

const [work, base] = process.argv.slice(2);
if (!work || !base) {
  console.error("usage: node test/upgrade-1-to-2/replay.ts <work dir> <base url>");
  process.exit(2);
}
type Json = Record<string, any>; // standard-ok: JSON of unknown shape, read by a test tool
const W = JSON.parse(fs.readFileSync(path.join(work, "WITNESS.json"), "utf8")) as Json;
let n = 0;
async function raw(token: string, cap: string, input: Json): Promise<{ status: number; data: Json; error?: Json }> {
  const r = await fetch(`${base}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ idempotencyKey: `replay:${n++}:${Math.random().toString(36).slice(2)}`, ...input }),
  });
  const b = (await r.json().catch(() => ({}))) as Json;
  return { status: r.status, data: (b.data ?? {}) as Json, ...(b.error ? { error: b.error as Json } : {}) };
}
const tokenOf = (p: string): string => (W.sessions as Json[]).find((s) => s["person"] === p)!["token"];
let bad = 0;
let total = 0;
const tally: Record<string, Record<string, number>> = {};
for (const [label, c] of Object.entries((W.ids["chats"] ?? {}) as Json)) {
  for (const ch of ((c as Json)["chains"] as Json[] | undefined) ?? []) {
    const old = ch["replyThreadId"] as string;
    const parent = (c as Json)["threadId"] as string;
    for (const who of ((c as Json)["members"] as string[]).filter((m) => W.people[m])) {
      const t = tokenOf(who);
      const calls: Array<[string, string, Json]> = [
        ["threads.mark_read (old seq)", "threads.mark_read", { threadId: old, upto: 1 }],
        ["threads.get", "threads.get", { threadId: old }],
        ["chat.messages.list", "chat.messages.list", { threadId: old, limit: 50 }],
        ["chat.catch_up", "chat.catch_up", { threadId: old }],
        ["chat.read_floor", "chat.read_floor", { threadId: old }],
      ];
      for (const [name, cap, input] of calls) {
        const r = await raw(t, cap, input);
        total++;
        const key = `${ch["length"] <= 3 ? "folded" : "listed"} chain`;
        const row = (tally[`${name} / ${key}`] ??= {});
        const outcome = r.status === 200 ? "ok" : `${r.status} ${r.error?.code ?? ""}`;
        row[outcome] = (row[outcome] ?? 0) + 1;
        if (r.status !== 200) bad++;
        if (r.status === 200 && ch["length"] <= 3 && cap === "threads.get") {
          const into = JSON.stringify(r.data).match(/"foldedInto":"([^"]+)"/)?.[1];
          const row3 = (tally["threads.get names the parent (foldedInto)"] ??= {});
          const k3 = into === parent ? "yes" : "no";
          row3[k3] = (row3[k3] ?? 0) + 1;
          if (into !== parent) bad++;
        }
        if (r.status === 200 && ch["length"] <= 3 && cap === "chat.messages.list") {
          const ids = ((r.data["messages"] as Json[]) ?? []).map((m) => m["threadId"]);
          const inParent = ids.length > 0 && ids.every((x) => x === parent);
          const row2 = (tally["chat.messages.list answers with the parent's messages"] ??= {});
          row2[inParent ? "yes" : ids.length === 0 ? "empty" : "no"] = (row2[inParent ? "yes" : ids.length === 0 ? "empty" : "no"] ?? 0) + 1;
        }
      }
    }
    void label;
  }
}
for (const [k, v] of Object.entries(tally)) console.log(k.padEnd(62), JSON.stringify(v));
console.log(`${total} calls, ${bad} not answered ok`);
process.exit(bad ? 1 : 0);
