// A card for something an agent made (a file, a task) is read here, so it opens from the chat. The server says on the card when this reader may not open the thing; its name is then not shown.
import { linkCardOf } from "../../blocks/link-card/model.ts";

export interface Made { kind: "file" | "task"; id: string; title: string; shut: boolean }

const KINDS: Record<string, Made["kind"]> = { file: "file", doc: "file", document: "file", task: "task" };
export const SHUT: Record<Made["kind"], string> = { file: "A file you may not open", task: "A task you may not open" };

/** The thing this block says was made, or null. A card with words or buttons of its own is something else, and so is a request for a yes. */
export function madeOf(b: { type: string; data: unknown }): Made | null {
  const d = linkCardOf(b);
  if (!d?.target || d.body || d.actions || d.icon === "approval") return null;
  const kind = Object.hasOwn(KINDS, d.target.type) ? KINDS[d.target.type] : undefined;
  return kind ? { kind, id: d.target.id, title: d.title, shut: d.reach === "none" } : null;
}

/** What a line says about it, and where pressing it leads. */
export function madeLine(m: Made, words = (m.kind === "file" ? "File: " : "Task: ") + m.title): { text: string; open?: { kind: string; id: string; title: string } } {
  return m.shut ? { text: SHUT[m.kind] } : { text: words, open: { kind: m.kind, id: m.id, title: m.title } };
}

/** The files a message carries: the ones sent with it, and the ones an agent's words say it made. Each once. */
export function filesOf(r: { kind: string; attachments?: string[] | undefined; blocks?: { type: string; data: unknown }[] | undefined }): { id: string; shut: boolean }[] {
  const made = r.kind === "text" || r.kind === "agent" ? (r.blocks ?? []).flatMap((b) => { const m = madeOf(b); return m?.kind === "file" ? [m] : []; }) : [];
  const all = [...(r.attachments ?? []).map((id) => ({ id, shut: false })), ...made];
  return all.filter((f, i) => all.findIndex((x) => x.id === f.id) === i).map((f) => ({ id: f.id, shut: f.shut }));
}
