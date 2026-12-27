// What the cards of a chat settled and what they still wait for, for the chat's one page (chat.transcript.brief). A card stands in the shared chat, so its words are nobody's private detail;
// a card on a deleted message, one from before the reader's floor, a question taken back and a sign-in are left off.
import type { Db, PlanStep } from "../projections.ts";
import type { StillOpen } from "../../../agent/src/transcript/page.ts";

type Row = Record<string, unknown>;
type Data = { prompt?: unknown; title?: unknown; options?: Array<{ key?: unknown; label?: unknown }>; card?: { kind?: unknown } };

const parsed = <T>(raw: unknown, none: T): T => {
  if (typeof raw !== "string") return none;
  try {
    return (JSON.parse(raw) as T) ?? none;
  } catch {
    return none; // a card nobody can read is no reason to keep the page back
  }
};

/** An answer in the words the person saw: the labels of what they picked, and what they typed. */
function answerWords(answer: unknown, options: Data["options"]): string {
  const one = (a: unknown): string => {
    if (a !== null && typeof a === "object") return String((a as { other?: unknown }).other ?? "");
    return String(options?.find((o) => o.key === a)?.label ?? a ?? "");
  };
  return (Array.isArray(answer) ? answer : [answer]).map(one).filter((w) => w !== "").join(", ");
}

export function pageCards(db: Db, threadId: string, floor: number): { decided: string[]; open: StillOpen } {
  const cards = db.all(
    `SELECT b.type, b.state, b.data, b.answer, b.answeredBy, p.title AS planTitle, p.state AS planState, p.steps FROM chat_block b
     JOIN chat_message m ON m.id = b.message LEFT JOIN chat_plan p ON p.block = b.id
     WHERE b.thread = ? AND m.deleted_at IS NULL AND m.createdAt >= ? ORDER BY COALESCE(b.answeredAt, b.createdAt), m.threadSeq`,
    threadId,
    floor,
  ) as Row[];
  const decided: string[] = [];
  const waiting: string[] = [];
  const plans: Array<{ title: string; steps: string[] }> = [];
  for (const c of cards) {
    const data = parsed<Data>(c["data"], {});
    if (c["type"] === "plan") {
      const title = String(c["planTitle"] ?? data.title ?? "");
      const plan = `the plan "${title}"`;
      const note = parsed<{ note?: unknown }>(c["answer"], {}).note;
      if (c["planState"] === "proposed") waiting.push(`No answer yet to ${plan}`);
      else if (c["planState"] === "rejected") decided.push(`Sent back: ${plan}${typeof note === "string" ? `. ${note}` : ""}`);
      else decided.push(`Approved: ${plan}`);
      if (c["planState"] === "approved") {
        const all = parsed<PlanStep[]>(c["steps"], []);
        const steps = all.flatMap((s, i) => (s.state === "todo" || s.state === "doing" ? [`Step ${i + 1} of ${all.length}: ${s.text}`] : []));
        if (steps.length > 0) plans.unshift({ title, steps }); // the plan approved last is the one to go on with
      }
    } else if (c["type"] === "question" && data.card?.kind !== "signin") {
      const asked = String(data.prompt ?? "");
      if (c["state"] === "waiting") waiting.push(`No answer yet: ${asked}`);
      else if (c["answeredBy"]) decided.push(`${asked} Answer: ${answerWords(parsed<unknown>(c["answer"], null), data.options)}`);
    }
  }
  return { decided, open: { waiting, plans } };
}
