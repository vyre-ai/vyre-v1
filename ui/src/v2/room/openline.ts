// The "Opened" line: what it leads to, and the file's own name for it. An agent that names nothing leaves the server only an id (or, in a sealed chat, the word "file"), and neither is for a person to read.
import type { CapMap } from "../../../../generated/types.ts";
import type { LiveClient } from "../provider/types.ts";
import { opensAs } from "../md.ts";
import type { Message } from "./queries.ts";

const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** The block's data with a title only when it is a name. */
export function named(d: Record<string, unknown>): Record<string, unknown> {
  const title = str(d["title"]);
  return title === str(d["targetId"]) || title === str(d["targetType"]) ? { ...d, title: "" } : d;
}

/** What a tab_opened line leads to, by the same ids a pressed name opens, and who it was opened for. */
export function openedOf(d: Record<string, unknown>): { open?: { kind: string; id: string; title?: string; close?: boolean }; for?: string; offer?: { why: string }; text?: string } {
  const id = str(d["targetId"]);
  const kind = opensAs(id);
  const title = str(named(d)["title"]);
  if (!kind) return {};
  return {
    open: { kind, id, ...(title ? { title } : {}), ...(d["closed"] === true ? { close: true } : {}) },
    ...(str(d["personId"]) ? { for: str(d["personId"]) } : {}),
    ...(d["offer"] === true ? { offer: { why: str(d["why"]) }, text: `Watch beside: ${title}` } : {}),
  };
}

const nameless = (m: Message): boolean => m.k === "line" && m.open?.kind === "file" && !m.open.title;

/** A line that has to ask about its file: it came without a name, or it offers one, and somebody who may not open it gets no card and not its name. */
export const unread = (m: Message): boolean => nameless(m) || (m.k === "line" && !!m.offer && !!m.open?.id.startsWith("fil_"));

/** Names read once for each client; one this person may not open is asked again next time. */
const names = new WeakMap<LiveClient, Map<string, string>>();

export async function withNames(client: LiveClient, messages: Message[]): Promise<Message[]> {
  const known = names.get(client) ?? new Map<string, string>();
  names.set(client, known);
  return Promise.all(
    messages.map(async (m) => {
      if (m.k !== "line" || !m.open || !unread(m)) return m;
      let name = known.get(m.open.id);
      if (!name) {
        try {
          name = ((await client.call("files.get", { fileId: m.open.id })) as CapMap["files.get"]["out"]).file.name;
          known.set(m.open.id, name);
        } catch {
          const { offer: _offer, ...line } = m;
          return { ...line, text: "Opened a file", open: { kind: m.open.kind, id: m.open.id } };
        }
      }
      return { ...m, text: m.offer ? `Watch beside: ${name}` : `${m.open.close ? "Closed" : "Opened"} ${name}`, open: { ...m.open, title: name } };
    }),
  );
}
