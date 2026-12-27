// A quiet line in a chat for each thing its agent posted where others can read it, with Take back on it.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveCall } from "../provider/types.ts";
import type { Message } from "./queries.ts";

type Row = CapMap["forum.from_chat"]["out"]["posts"][number];

const where = (p: Row): string => (p.topic ? "in " + p.topic : p.place === "everyone" ? "to everyone" : "in the project");

/** Only the person the agent works for is told of any; for anybody else, and when it cannot be asked, there are none. */
export async function posted(call: LiveCall, threadId: string): Promise<Message[]> {
  const got = (await call("forum.from_chat", { threadId }).catch(() => null)) as CapMap["forum.from_chat"]["out"] | null;
  return (got?.posts ?? []).map((p): Message => ({ k: "line", id: "post:" + p.postId, day: "", at: "", ts: p.createdAt, text: (p.reply ? "replied " : "posted ") + where(p), post: { id: p.postId, by: p.agentId, back: p.takenBack } }));
}

/** Each line before the first message written after it. `more`: there are older messages not shown, so a line from before them is not shown either. */
export function placed(messages: Message[], lines: Message[], more: boolean): Message[] {
  const out = [...messages];
  for (const line of lines) {
    const at = out.findIndex((m) => (m.ts ?? 0) > (line.ts ?? 0));
    if (at === 0 && more) continue;
    out.splice(at < 0 ? out.length : at, 0, line);
  }
  return out;
}
