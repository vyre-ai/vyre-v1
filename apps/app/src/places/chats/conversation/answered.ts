// The post a held reply answers, for its card. Read here as the person looking, so nobody sees a post they may not open.
import { visibleText } from "../../../../../../lib/visible-text.ts";
import type { ConversationData } from "./data.tsx";

/** Enough to know which post it is. It is not what goes out, so it may be cut. */
const MOST = 200;

export async function answeredPost(data: Pick<ConversationData, "call">, postId: string): Promise<string> {
  try {
    const { post } = (await data.call("forum.get", { postId })) as { post: { by: { kind: string; id: string }; body: string } };
    const who = await Promise.resolve(data.call("access.principals.get", { principal: { kind: post.by.kind, id: post.by.id } })).then(
      (r) => (r as { principal?: { name?: string } }).principal?.name,
      () => undefined,
    );
    // one line on the card: a line break reads as a space, not as its code
    const said = visibleText(post.body.replace(/\s+/g, " "), MOST);
    return `${who ? visibleText(who, 80) : post.by.kind === "agent" ? "An agent" : "Someone"}: ${said}${post.body.length > MOST ? "\u2026" : ""}`;
  } catch {
    return "A post that could not be opened here";
  }
}
