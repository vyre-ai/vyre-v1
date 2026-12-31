// @reads /modules/chat/call-key.ts
// "Say this to my Assistant" as one question (DESIGN-FAST-CHAT-2026-12-25.md, A2). The app used to ask four in a row before a sentence typed on Home was saved, and far from the server each one is a wait.
// What is said from Home starts a new talk in that chat, unless it answers the agent's open question (home-question.ts). For the rest it decides nothing itself: the main chat comes from threads.main and the words go through chat.post, so both are judged at the door exactly as when the app asked for them one by one.
import { askerOf, ensure, raise, together } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { callKey } from "../call-key.ts";
import { newTalkFromHome } from "./home-question.ts";

interface Input {
  body: string;
  attachments?: string[];
  mentions?: Array<{ kind: "person" | "agent"; id: string }>;
  idempotencyKey?: string;
  /** the question Home showed above its box when this was sent */
  answering?: string;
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
    // the line and the choice of the chat are one step: asked again after a stop, there is no second line
    together(ctx, () => {
      if (once.made()) return;
      newTalkFromHome(ctx, chosen.threadId, person, chosen.name, input.body, input.answering);
      once.keep(chosen);
    });
  }
  const words = {
    threadId: to.threadId,
    body: input.body,
    ...(input.attachments === undefined ? {} : { attachments: input.attachments }),
    ...(input.mentions === undefined ? {} : { mentions: input.mentions }),
    ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
  };
  // a "yes" said here presses no card in the chat (chat.post presses one only for words typed there): Home does not show the card, so the person cannot see what they would say yes to
  const { message } = (await ctx.call("chat.post", words)) as Posted;
  return { sent: true, ...to, message };
}
