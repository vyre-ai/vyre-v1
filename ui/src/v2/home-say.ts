// Words typed on Home, on a computer or a phone: they go to your own Assistant and start a talk of their own there. Words typed inside a chat stay chat.post.
import { NO_AGENT_LINE } from "../../../lib/agent-kind.ts";
import type { CapMap } from "../../../generated/types.ts";
import { storeOnce } from "./chat-upload.ts";
import type { Unsent } from "./outbox.ts";
import type { LiveMap } from "./provider/types.ts";
import { called } from "./room/called.ts";

export const NO_AI = "No AI account is set up, so nobody can answer yet.";

/** Home's box has no chat of its own: what was typed there is kept under the empty name. */
export const fromHome = (e: Unsent): boolean => (e.from ?? e.thread) === "";

export interface HomeSayIn {
  text: string;
  key: string;
  files?: File[];
  answering?: string;
}
export interface HomeSaid {
  sent: boolean;
  reason: string;
  agentId: string;
  name: string;
  threadId: string;
}

export const homeSayMap: LiveMap = {
  cap: "chat.to_assistant",
  input: async (i, _call, client) => {
    const { text, key, files, answering } = i as HomeSayIn;
    const say = { body: text, idempotencyKey: key, ...(answering ? { answering } : {}), ...called(text, client) };
    return files?.length && client ? { ...say, attachments: await storeOnce(client, files, key) } : say;
  },
  out: (raw) => {
    const r = raw as CapMap["chat.to_assistant"]["out"];
    return { sent: r.sent, reason: r.reason ?? "", agentId: r.agentId ?? "", name: r.name ?? "", threadId: r.threadId ?? "" };
  },
};

/** The answer to a say that went. One that did not throws, with the sentence to show; it carries no code, so the words are kept. */
export function homeSaid(answer: unknown): HomeSaid {
  const a = answer as HomeSaid | null | undefined;
  if (a?.sent && a.threadId) return a;
  const sentence = a?.reason === "no_account" ? NO_AI : a?.reason === "no_assistant" ? NO_AGENT_LINE : "";
  throw Object.assign(new Error("not sent"), sentence ? { sentence, reason: a?.reason } : {});
}
