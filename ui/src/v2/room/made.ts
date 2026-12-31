// A card for something an agent made (a file, a task) is read here, so it opens from the chat. The server says on the card when this reader may not open the thing; its name is then not shown.
import { linkCardOf } from "../../blocks/link-card/model.ts";
import { opensAs } from "../md.ts";

export interface Made { kind: "file" | "task" | "page"; id: string; title: string; shut: boolean }

const KINDS: Record<string, Made["kind"]> = { file: "file", doc: "file", document: "file", task: "task" };
export const SHUT: Record<Made["kind"], string> = { file: "A file you may not open", task: "A task you may not open", page: "A page you may not open" };

/** The thing this block says was made, or null. A card with words or buttons of its own is something else, and so is a request for a yes. */
export function madeOf(b: { type: string; data: unknown }): Made | null {
  if (b.type === "artifact") return pageOf(b.data);
  const d = linkCardOf(b);
  if (!d?.target || d.body || d.actions || d.icon === "approval") return null;
  const kind = Object.hasOwn(KINDS, d.target.type) ? KINDS[d.target.type] : undefined;
  return kind ? { kind, id: d.target.id, title: d.title, shut: d.reach === "none" } : null;
}

/** Where the line of any other card leads, when the thing it names opens here and this reader may open it. */
export function linkedOpen(b: { type: string; data: unknown }): { open?: { kind: string; id: string; title: string } } {
  const d = linkCardOf(b);
  if (!d?.target || d.reach === "none" || d.icon === "approval") return {};
  const kind = opensAs(d.target.id);
  return kind ? { open: { kind, id: d.target.id, title: d.title } } : {};
}

/** A page an agent published. It has a card of its own shape, and opens where a file does. */
function pageOf(data: unknown): Made | null {
  const d = (data && typeof data === "object" ? data : {}) as { artifactId?: unknown; title?: unknown };
  if (typeof d.artifactId !== "string" || !d.artifactId) return null;
  return { kind: "page", id: d.artifactId, title: typeof d.title === "string" ? d.title.replace(/\s+/g, " ").trim() : "", shut: false };
}

const BEFORE: Record<Made["kind"], string> = { file: "File: ", task: "Task: ", page: "Made " };

/** What a line says about it, and where pressing it leads. */
export function madeLine(m: Made, words = m.title ? BEFORE[m.kind] + m.title : "Made a page"): { text: string; open?: { kind: string; id: string; title: string }; offer?: { why: string; page: true } } {
  if (m.shut) return { text: SHUT[m.kind] };
  return { text: words, open: { kind: m.kind === "page" ? "file" : m.kind, id: m.id, title: m.title }, ...(m.kind === "page" ? { offer: { why: "", page: true as const } } : {}) };
}

/** The files a message carries: the ones sent with it, and the ones an agent's words say it made. Each once. */
export function filesOf(r: { kind: string; attachments?: string[] | undefined; blocks?: { type: string; data: unknown }[] | undefined }): { id: string; shut: boolean }[] {
  const made = r.kind === "text" || r.kind === "agent" ? (r.blocks ?? []).flatMap((b) => { const m = madeOf(b); return m?.kind === "file" ? [m] : []; }) : [];
  const all = [...(r.attachments ?? []).map((id) => ({ id, shut: false })), ...made];
  return all.filter((f, i) => all.findIndex((x) => x.id === f.id) === i).map((f) => ({ id: f.id, shut: f.shut }));
}
