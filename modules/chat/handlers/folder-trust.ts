// The yes a folder needs before what it brings (folder-brings.ts: skills, commands, helper agents, tool servers) is loaded into a chat. A yes is one person's, for one folder and the words of one card: a new
// skill or a changed tool server asks again. It is recorded only when that person presses the card Vyre itself made, by their own hand. Nothing in a block is trusted: an agent can post one.
import { askerOf, blockBy, ensure, raise, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { canSpeak } from "./may-read.ts";
import { MAX_PROMPT, questionIn } from "./g24d.ts";

interface Item {
  kind: "skill" | "command" | "agent" | "server";
  name: string;
  detail?: string;
}

const OPTIONS = [
  { key: "trust", label: "Trust this folder" },
  { key: "no", label: "Do not load them" },
];

const HEADINGS = [
  ["skill", "Skill"],
  ["command", "Command"],
  ["agent", "Helper agent"],
] as const;

/** The card's words: everything a yes would load, by name, and for a tool server what it starts. */
export function trustPrompt(items: readonly Item[]): string {
  const lines = ["This folder brings its own tools. Do you trust it?"];
  for (const [kind, heading] of HEADINGS) lines.push(...items.filter((i) => i.kind === kind).map((i) => `${heading}: ${i.name}`));
  const servers = items.filter((i) => i.kind === "server");
  lines.push(...servers.map((s) => `Tool server ${s.name}: ${s.detail ?? ""}`));
  if (servers.length > 0) lines.push("A tool server runs this folder's files as they are then, and later changes are not asked about. It starts only on Auto.");
  return lines.join("\n");
}

/** Whether the person a turn acts for has said yes to this list. Not yet: the card goes into the chat, once per chat. `waiting`: the card is there and unanswered, so the turn holds. `tooMany`: the list does not fit on a card, so nobody can say yes to it. */
export async function folderTrust(
  ctx: ChatCtx,
  input: { threadId: string; folderId: string; agentId: string; items: Item[] },
): Promise<{ trusted: boolean; tooMany?: boolean; waiting?: boolean }> {
  ensure(ctx.db);
  const t = threadBy(ctx.db, input.threadId);
  if (!t || !canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  if (ctx.principal.kind !== "person") raise(ctx, "permission.no_grant", "Only a person can trust a folder.");
  const person = askerOf(ctx);
  const prompt = trustPrompt(input.items);
  // the yes is for the words on the card and nothing else: a mark the caller sent could pair one list's card with another list's yes
  const mark = Buffer.from(await crypto.subtle.digest("SHA-256", new Uint8Array(Buffer.from(prompt)))).toString("hex");
  const key = [person, input.folderId, mark] as const;
  if (ctx.db.all("SELECT 1 FROM chat_folder_trust WHERE person = ? AND folder = ? AND fingerprint = ?", ...key).length > 0) return { trusted: true };
  if (input.items.length === 0) return { trusted: false };
  if (prompt.length > MAX_PROMPT) return { trusted: false, tooMany: true };
  const before = ctx.db.all("SELECT block FROM chat_folder_ask WHERE person = ? AND folder = ? AND fingerprint = ? AND thread = ?", ...key, t.id)[0] as { block: string } | undefined;
  if (before) {
    const card = blockBy(ctx.db, before.block);
    return card && card.state !== "done" ? { trusted: false, waiting: true } : { trusted: false };
  }
  const asked = await questionIn(ctx, t, { prompt, mode: "single", options: OPTIONS, offer: true }, { id: input.agentId, kind: "agent", gate: true });
  if (asked.blockId === undefined) return { trusted: false };
  const data = blockBy(ctx.db, asked.blockId)!.data as { prompt: unknown; options: unknown };
  ctx.db.run(
    "INSERT INTO chat_folder_ask (block, thread, person, folder, fingerprint, shown) VALUES (?, ?, ?, ?, ?, ?)",
    asked.blockId,
    t.id,
    ...key,
    JSON.stringify([data.prompt, data.options]),
  );
  return { trusted: false, waiting: true };
}

export interface FolderAsk {
  person: string;
  folder: string;
  fingerprint: string;
  shown: string;
}

/** The trust card this block is, if Vyre made it as one. */
export const folderAsk = (ctx: ChatCtx, blockId: string): FolderAsk | undefined =>
  ctx.db.all("SELECT person, folder, fingerprint, shown FROM chat_folder_ask WHERE block = ?", blockId)[0] as unknown as FolderAsk | undefined;

/** Only the person asked answers, and by their own hand: a script or an agent holding their sign-in cannot say yes for them. */
export function mustBeAsked(ctx: ChatCtx, asked: FolderAsk): void {
  if (ctx.byHand !== true || askerOf(ctx) !== asked.person)
    raise(ctx, "permission.no_grant", "Only the person this asks can answer it, by pressing it themselves.", { reason: "not_a_taker" });
}

/** Keep the yes. False when the answer is no, or the card no longer says what Vyre wrote on it. */
export function keepTrust(ctx: ChatCtx, asked: FolderAsk, data: Record<string, unknown>, answer: unknown): boolean {
  if (answer !== "trust" || JSON.stringify([data["prompt"], data["options"]]) !== asked.shown) return false;
  ctx.db.run("INSERT OR IGNORE INTO chat_folder_trust (person, folder, fingerprint) VALUES (?, ?, ?)", asked.person, asked.folder, asked.fingerprint);
  return true;
}
