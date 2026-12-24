// A chat's sensitivity label, for the Space's AI rule. The label is kept by access, not on the chat: it is the highest one on the chat itself, on the chat it replies in,
// on its channel, and on whatever access keeps above those (project, Space). Public, the label nothing was set to, is answered as none.
import { LABELS } from "../../../packages/contracts/src/labels.ts";
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";

export interface ChatLabelPorts {
  resource(id: string): ResourceRow | undefined;
  /** The chat's own row; undefined for an id that names no chat. */
  thread(id: string): { channelId?: string | null; parentThreadId?: string | null } | undefined;
}

export function chatLabel(d: ChatLabelPorts, chatId: string): string | undefined {
  let rank = 0;
  const seen = new Set<string>();
  const next = [chatId];
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (seen.has(id) || seen.size > 32) continue;
    seen.add(id);
    const r = d.resource(id);
    const t = d.thread(id);
    rank = Math.max(rank, r?.label ?? 0);
    for (const up of [r?.parent_id, r?.home, t?.channelId, t?.parentThreadId]) if (up) next.push(up);
  }
  return rank > 0 ? LABELS[Math.min(rank, LABELS.length - 1)] : undefined;
}
