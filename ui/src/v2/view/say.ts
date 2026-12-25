// What is typed on a file goes to an agent: its last editor when that is an agent who can work, else the person's own Assistant. It goes into the person's chat with that agent,
// with the file attached and whatever was marked in it quoted. The page says it went only after the server has the message.
import { DataError } from "../provider/types.ts";
import type { LiveMap } from "../provider/types.ts";
import { assistantOf } from "../shell/assistant.ts";

export interface SayIn {
  file: string;
  name: string;
  text: string;
  /** what the person had marked in the file */
  marked?: string;
  /** who saved the newest version */
  by?: string;
  /** the same words pressed again are the same message */
  key: string;
}
export interface SayOut {
  agentId: string;
  name: string;
  thread: string;
  /** the number of our message in that chat */
  seq?: number;
}
type Call = (cap: string, input: unknown) => Promise<unknown>;

const NO_ACCOUNT = "No AI account is set up, so nobody can answer yet.";
const NO_AGENT = "There is no agent here to ask yet.";

async function whoAnswers(call: Call, by: string): Promise<{ agentId: string; name: string }> {
  if (by.startsWith("agt_")) {
    const got = (await call("agents.get", { agentId: by }).catch(() => null)) as { agent?: { name?: string; status?: string } } | null; // standard-ok: one that is gone or closed to this person is passed over
    if (got?.agent?.name && got.agent.status !== "paused") return { agentId: by, name: got.agent.name };
  }
  const own = assistantOf(await call("agents.list", { section: "personal", limit: 100 }));
  if (!own) throw new DataError(NO_AGENT);
  return own;
}

/** The message as the person reads it in the chat. */
export function words(i: Pick<SayIn, "name" | "text" | "marked">): string {
  const marked = i.marked?.trim();
  const quote = marked ? `\n\nMarked in the file:\n${marked.split("\n").map((l) => `> ${l}`).join("\n")}` : "";
  return `About the file "${i.name}":\n${i.text}${quote}`;
}

/** The message to post, and who gets it. */
export async function prepare(call: Call, i: SayIn): Promise<{ who: SayOut; post: Record<string, unknown> }> {
  const accounts = (await call("engine.accounts.list", {}).catch(() => null)) as { accounts?: { status?: string }[] } | null; // standard-ok: a person who may not read the accounts still sends
  if (accounts?.accounts && !accounts.accounts.some((a) => a.status === "ok" || a.status === "untested")) throw new DataError(NO_ACCOUNT);
  const agent = await whoAnswers(call, i.by ?? "");
  const main = (await call("threads.main", { agentId: agent.agentId })) as { threadId?: string; thread?: { threadId?: string } };
  const thread = main.threadId ?? main.thread?.threadId;
  if (!thread) throw new DataError("Could not open the chat. Try again.");
  return { who: { ...agent, thread }, post: { threadId: thread, body: words(i), attachments: [i.file], idempotencyKey: i.key } };
}

/** `file.say` on the product: it finds who and where first, then posts. The answer to the page is who has it, and only once the post went through. */
const told = new WeakMap<object, SayOut>();
export const sayMap: LiveMap = {
  cap: "chat.post",
  input: async (i, _call, client) => {
    if (!client) throw new DataError("This Space is not connected, so nothing was sent.");
    const made = await prepare((c, x) => client.call(c, x), i as SayIn);
    told.set(i as object, made.who);
    return made.post;
  },
  out: (a, i) => {
    const who = told.get(i as object);
    const seq = (a as { message?: { threadSeq?: number } } | null)?.message?.threadSeq;
    return who ? { ...who, ...(typeof seq === "number" ? { seq } : {}) } : null;
  },
};
