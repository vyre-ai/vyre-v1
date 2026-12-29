// A helper's question used to be saved with the name of its job in the words everybody in the chat reads. Run with the repair of the old cards (projections.ts), it gives those messages the shape of today:
// a plain line for everybody, the whole words in data.words for the person the job was given for. A message that has data.words is left alone, so this may run again.
import { HELPER_ASKED } from "../../lib/job-card.ts";
import type { Db } from "./projections.ts";

type Row = Record<string, unknown>;
type Data = Record<string, unknown>;
type Block = { type: string; id?: string; data?: Data };
type Rows = (db: Db, sql: string, ...args: unknown[]) => Row[];
type AskerOf = (db: Db, message: Row, type: string, data: Data) => string | null;

/** Takes the messages the repair already read, so the whole table is read once. Answers the chats whose words changed. */
export function repairOldHelperQuestions(db: Db, saved: readonly Row[], rows: Rows, askerOf: AskerOf): Set<string> {
  const touched = new Set<string>();
  for (const r of saved) {
    const blocks = JSON.parse(String(r["blocks"])) as Block[];
    let body = String(r["body"] ?? "");
    let of: Data | undefined;
    for (const b of blocks) {
      const d = b.data;
      if (!d || typeof d["helperThreadId"] !== "string" || typeof d["words"] === "string") continue;
      if (b.type === "helper_note" && d["direction"] === "up") {
        const title = /^Helper "(.*?)" asks\./.exec(body)?.[1];
        b.data = { ...d, ...(title === undefined ? {} : { title }), words: body };
        body = HELPER_ASKED;
        of = d;
      } else if (b.type === "question") {
        const name = String(rows(db, "SELECT title FROM chat_thread WHERE id = ?", d["helperThreadId"])[0]?.["title"] ?? "a helper");
        const words = String(d["prompt"] ?? "");
        // a renamed job no longer matches its question: everything up to " asks: " goes then
        const from = words.startsWith(`${name} asks: `) ? `${name} asks: `.length : words.indexOf(" asks: ") + " asks: ".length;
        const prompt = `A helper asks: ${words.slice(from)}`;
        b.data = { ...d, prompt, words };
        const open = rows(db, "SELECT data FROM chat_block WHERE id = ?", b.id ?? "")[0];
        if (open) db.run("UPDATE chat_block SET data = ? WHERE id = ?", JSON.stringify({ ...(JSON.parse(String(open["data"])) as Data), prompt }), b.id);
        of = d;
      }
    }
    if (!of) continue;
    const askedBy = (r["askedBy"] as string | null) ?? askerOf(db, r, "helper", of);
    db.run("UPDATE chat_message SET body = ?, blocks = ?, askedBy = ?, version = version + 1 WHERE id = ?", body, JSON.stringify(blocks), askedBy, r["id"]);
    touched.add(String(r["thread"]));
  }
  return touched;
}
