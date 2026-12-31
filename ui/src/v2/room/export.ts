// Export: the whole chat as one Markdown file.
import { dateIn, currentZones, clockIn } from "../../../../lib/zones.ts";
import { readAll, withOlder } from "./find.ts";
import type { FindDeps } from "./find.ts";
import { nameOf } from "./view.ts";
import type { Message } from "./queries.ts";
import type { Save } from "../save-file.ts";

const said = (m: Message, who: (id: string) => string): string[] => {
  if (m.k === "m") {
    const files = (m.blocks ?? []).flatMap((b) => (b.kind === "file" ? ["Attached: " + b.name] : []));
    return ["**" + who(m.by) + "**, " + at(m), m.text, ...files];
  }
  if (m.k === "ask") return ["**" + who(m.by) + "** asked, " + at(m), m.question, m.answered ? "Answered: " + (m.answered === "yes" ? m.yes : m.no) : "Not answered"];
  return "text" in m && m.text ? ["_" + m.text + "_"] : [];
};
const at = (m: Message): string => (m.ts === undefined ? m.at : clockIn(m.ts, currentZones().space));
const day = (m: Message, now: number): string => (m.ts === undefined ? m.day : dateIn(m.ts, currentZones().space, now));

export function markdownOf(title: string, messages: Message[], who: (id: string) => string, now: number): string {
  const out = ["# " + title];
  let last = "";
  for (const m of messages) {
    const d = day(m, now);
    if (d !== last) out.push("## " + (last = d));
    out.push(...said(m, who).filter((line) => line !== ""));
  }
  return out.join("\n\n") + "\n";
}

/** A name a file system takes. */
export const fileName = (title: string): string => (title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[. ]+/, "").trim().slice(0, 80) || "Chat") + ".md";

/** Read the whole chat, then save it. False when it was left before it was all read: half a chat is never saved. */
export async function exportChat(d: Omit<FindDeps, "later">, title: string, wanted: () => boolean, save: Save, now: () => number): Promise<boolean> {
  const v = d.state.view;
  if (!v) return false;
  const id = v.thread.id;
  const here = (): boolean => wanted() && d.state.view?.thread.id === id;
  if (v.older !== undefined) await readAll(d, id, v.older, here);
  if (!here() || !d.state.view) return false;
  const name = title || v.thread.name;
  const all = withOlder(d.state.back?.thread === id ? d.state.back : null, d.state.view.messages);
  save(fileName(name), new Blob([markdownOf(name, all, (by) => nameOf(d.state, by), now())], { type: "text/markdown" }));
  return true;
}
