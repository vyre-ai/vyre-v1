// @reads /modules/chat/call-key.ts
// "Say this to my Assistant" as one question (DESIGN-FAST-CHAT-2026-12-25.md, A2). The app used to ask four in a row before a sentence typed on Home was saved, and far from the server each one is a wait.
// What is said from Home starts a talk of its own (fresh-context.ts). For the rest it decides nothing itself: the main chat comes from threads.main and the words go through chat.post, so both are judged at the door exactly as when the app asked for them one by one.
import { askerOf, ensure, messageBy, raise, together } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { callKey } from "../call-key.ts";
import { approveInChat } from "./agent-dm.ts";
import { atWork, startFresh } from "./fresh-context.ts";

interface Input {
  body: string;
  attachments?: string[];
  mentions?: Array<{ kind: "person" | "agent"; id: string }>;
  idempotencyKey?: string;
}
type Posted = { message: { messageId: string } & Record<string, unknown> };

/** Whether an AI account could answer. When that cannot be read the message goes in all the same: the chat itself says what is wrong when nobody answers. */
async function canAnswer(ctx: ChatCtx): Promise<boolean> {
  try {
    const got = (await ctx.call!("engine.accounts.list", {})) as { accounts?: Array<{ status?: string }> };
    return (got.accounts ?? []).some((a) => a.status === "ok" || a.status === "untested");
  } catch (e) {
    ctx.log.warn("the AI accounts could not be read, so the message is posted without knowing who answers", {
      error: e instanceof Error ? e.message : String(e),
    });
    return true;
  }
}

export async function toAssistant(ctx: ChatCtx, input: Input) {
  const person = askerOf(ctx);
  if (ctx.principal.kind !== "person" || !person.startsWith("usr_"))
    raise(ctx, "validation.precondition_failed", "Only a person writes to their own Assistant.");
  if (!ctx.call)
    raise(ctx, "internal.unavailable", "Your Assistant cannot be reached just now. Try again in a moment.");
  if (input.body.trim() === "" && !input.attachments?.length)
    raise(ctx, "validation.bad_input", "Write something first.");
  ensure(ctx.db);
  // which chat it goes to is written down before the message is: asked again after a stop at any point, the same words go to the same chat, and chat.post keeps them to one message
  const once = callKey<{ agentId: string; name: string; threadId: string }>(ctx, "chat.to_assistant", input);
  let to = once.made();
  if (!to) {
    const { agentId } = (await ctx.call("agents.assistant_of", { personId: person })) as { agentId?: string };
    if (!agentId) return { sent: false, reason: "no_assistant" as const };
    const [main, got, answers] = await Promise.all([
      ctx.call("threads.main", {
        agentId,
        ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: `${input.idempotencyKey}:main` }),
      }) as Promise<{ thread: { threadId: string } }>,
      ctx.call("agents.get", { agentId }) as Promise<{ agent?: { name?: string } }>,
      canAnswer(ctx),
    ]);
    to = { agentId, name: got.agent?.name?.trim() || "Assistant", threadId: main.thread.threadId };
    if (!answers) return { sent: false, reason: "no_account" as const, ...to };
    const chosen = to;
    const busy = await atWork(ctx, chosen.threadId);
    // the line and the choice of the chat are one step: asked again after a stop, there is no second line
    to = together(ctx, () => {
      const made = once.made();
      if (made) return made;
      if (!busy) startFresh(ctx, chosen.threadId, person);
      once.keep(chosen);
      return chosen;
    });
  }
  const words = {
    threadId: to.threadId,
    body: input.body,
    ...(input.attachments === undefined ? {} : { attachments: input.attachments }),
    ...(input.mentions === undefined ? {} : { mentions: input.mentions }),
    ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
  };
  const again = callKey<{ messageId: string }>(ctx, "chat.post", words).made() !== undefined;
  const { message } = (await ctx.call("chat.post", words)) as Posted;
  // a typed "send it" presses the card that waits in this chat. chat.post does that only for words that come straight from the person, and here it was asked by this call, which did
  // only cards from before these words count, so words whose place in the chat is not known press nothing
  const said = messageBy(ctx.db, message.messageId);
  if (said && !again && ctx.depth === 0 && (ctx.origin === "user" || ctx.origin === "sync"))
    await approveInChat(ctx, to.threadId, input.body, { seq: said.seq });
  return { sent: true, ...to, message };
}
