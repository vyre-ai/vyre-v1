// An agent looks up what the team knows before it starts (design parts 6 and 27). Code picks the Forum posts that share words with the message, so it costs no model time.
// The posts are read as the agent in its chat, never as the person: the Forum then gives only what everyone in that chat may read, and words from outside mark the chat (kernel law 6).
import { listsTool } from "../../agent/src/tools/access.ts";
import { recallable } from "../../lib/recall-intent.ts";
import type { RecallLine, TurnInput } from "../../agent/src/turn-engine/types.ts";

export type AsAgent = (
  cap: string,
  input: unknown,
  who: { agentId: string; asker: string; threadId: string },
) => Promise<unknown>;

export type ToolRules = (agentId: string, asker: string) => Promise<{ toolsAllowed?: string[]; toolsDenied?: string[] }>;

/** The lookup reads the Forum for the agent, so an agent kept from this tool is not given what it would have read with it. */
export const LOOKUP = { name: "forum_feed", toolset: "chats" };

const CHARS = 300;
/** Agents in chats remembered for "given once"; the oldest is forgotten past this. */
const REMEMBERED = 500;
const EXCEPT = 200;

interface Post {
  postId: string;
  by: { kind: string };
  body: string;
  createdAt: number;
}

export interface TeamKnows {
  look(input: TurnInput): Promise<RecallLine[]>;
  /** The turn answered, so these were really read: not given to this chat again. */
  gave(input: TurnInput, lines: readonly RecallLine[]): void;
}

export function teamKnows(asAgent: AsAgent, rulesOf: ToolRules): TeamKnows {
  const given = new Map<string, string[]>();
  // given once to each agent in each chat: what one agent read, another has not
  const key = (i: TurnInput): string => `${i.threadId} ${i.agent.id}`;
  const may = async (i: TurnInput, asker: string): Promise<boolean> => {
    const { toolsAllowed: allow, toolsDenied: deny } = await rulesOf(i.agent.id, asker);
    return !listsTool(deny, LOOKUP) && (!allow?.length || listsTool(allow, LOOKUP));
  };
  return {
    async look(input) {
      const t = input.trigger;
      if (input.resumed || !t || !input.asker || !recallable(t.body)) return [];
      let posts: Post[];
      try {
        if (!(await may(input, input.asker))) return [];
        const except = given.get(key(input)) ?? [];
        const out = (await asAgent(
          "forum.feed",
          { match: t.body.slice(0, 2000), ...(except.length ? { except } : {}) },
          { agentId: input.agent.id, asker: input.asker, threadId: input.threadId },
        )) as { posts?: Post[] };
        posts = out.posts ?? [];
      } catch {
        return [];
      }
      return posts.map((p): RecallLine => {
        // one post is one line: no line break or control character in it can start a line of its own
        const flat = p.body.replace(/[\s\u0085\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
        return {
          kind: "forum",
          ref: p.postId,
          title: p.by.kind === "agent" ? "an agent" : "a person",
          fact: flat.length > CHARS ? `${flat.slice(0, CHARS)}...` : flat,
          path: "forum",
          at: p.createdAt,
        };
      });
    },
    gave(input, lines) {
      const refs = lines.flatMap((l) => (l.kind === "forum" && l.ref ? [l.ref] : []));
      if (!refs.length) return;
      const k = key(input);
      const all = [...(given.get(k) ?? []), ...refs].slice(-EXCEPT);
      given.delete(k);
      given.set(k, all);
      if (given.size > REMEMBERED) given.delete(given.keys().next().value as string);
    },
  };
}
