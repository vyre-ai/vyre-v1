// The read gate (Redaction for AI, owner 3 Nov, rc.20): one place every call an agent is behind passes on its way back, so what reaches a model is the redacted rendition of a file, or a refusal.
// "Behind" is lib/redact.ts agentBound: an agent or an outside actor, or anything the agent's machinery runs, whoever it runs as (the engine reading context as the person, a setup-grant call rerun as
// the person, the agent's computer, the MCP door, the email and form helpers). The files module decides (its host call files.agent_gate); this seam only routes and fails closed.
// Before the handler: a write that would carry a file out of its layer (copy, move, send) is refused. After it: content, names, paths and snippets are rendered, or the read is refused.
// Paths that never pass through a capability are gated where they read: a CLI engine's disk folders (mounts.engine_folders, routed here), the agent computer's mirror (files.read as the agent,
// routed here), git trees (git.* here), search and memory indexes (they index files.agent_view), and blob-route previews (host/src/routes/blobs.ts asks blobFor below).

import { HIDE_SETTING, hideDeep, hidingSince } from "../../../lib/hide-said.ts";
import { hideForAgent } from "../../../lib/letter-hide.ts";
import { asksForSecret } from "../../../lib/asks-secret.ts";
import { FILE_CONTENT, agentBound } from "../../../lib/redact.ts";

export interface GateSeed {
  principal: { kind: string; id: string };
  actingFor?: string | undefined;
  thread?: string | undefined;
  run?: string | undefined;
  origin?: string | undefined;
  /** What started the turn this call is made in, from the tool layer. */
  turn?: { kind: string; authorId?: string | undefined } | undefined;
  forAgent?: string | undefined;
  /** The agent that asked for a call a person said yes to. */
  askedBy?: string | undefined;
  /** The automation step this call is, with the agent that wrote it or filled it in. */
  step?: { chosen?: { agentId?: string | undefined } | undefined; wrote?: { agentId?: string | undefined } | undefined } | undefined;
}
/** The action that opened a file on its way. Absent: the call was asked for itself. */
export interface OpenedBy {
  module: string;
  effects: string;
}
export interface Refusal {
  code: string;
  message: string;
  details: Record<string, unknown>;
}
export interface AgentGate {
  /** A write an agent may not make on a file it cannot read as it is. */
  before(cap: string, effects: string, input: unknown, seed: GateSeed, by?: OpenedBy): Promise<Refusal | null>;
  /** The output an agent may have, or a refusal. Capabilities outside the gate come back untouched. */
  after(
    cap: string,
    effects: string,
    input: unknown,
    output: unknown,
    seed: GateSeed,
    by?: OpenedBy,
  ): Promise<{ output: unknown } | { refuse: Refusal }>;
}

/** Families whose reads hand back a file's content, name, path or a snippet of it. */
const PREFIXES = ["files.", "sheets.", "previews.", "changesets.", "search.", "memory.", "git.", "mounts."];
/** Reads of the mail (lib/letter-hide.ts). Passwords in them are hidden from everyone behind an agent but for one asked case, see `ownAsk`. */
const MAIL = ["mail.", "inbox.", "google.gmail.", "ms.mail."];
/** They read a letter whole on an agent's way and hand it no words of it: mail sends and files it as it is, and the Vault saves the login out of it. */
const WHOLE_LETTER: ReadonlySet<string> = new Set(["mail", "vault-requests"]);
const mailRead = (cap: string, effects: string): boolean => effects === "read" && MAIL.some((p) => cap.startsWith(p));
/** Where a chat's own words come back: whatever the call did (a reaction or a pin answers with the whole message). */
const CHAT = ["chat.", "channels.", "threads."];
/** Reads that hand back pieces of chats: lines, snippets, previews and summaries. */
const QUOTES = ["search.", "memory.", "engine.", "runs.", "home.", "huddles.", "goals."];
/** With "Hide confidential info from AI" on, what these answer an agent has the passwords in it hidden (lib/hide-said.ts). */
const quotesChat = (cap: string, effects: string): boolean => CHAT.some((p) => cap.startsWith(p)) || (effects === "read" && QUOTES.some((p) => cap.startsWith(p)));

/** Writes that would take a file out of its folder's layer, or put an earlier version nobody reviewed in place of the reviewed one. */
export const CARRY_CAPS: ReadonlySet<string> = new Set([
  "files.copy",
  "files.move",
  "files.folder.move",
  "mail.send_file",
  "files.restore_version",
  "mounts.restore",
  "git.push",
  "git.sync",
]);
/** Calls that put something new into a folder: refused when the folder is shut to AI. */
const ADD_CAPS: ReadonlySet<string> = new Set(["files.create", "files.create_many", "files.folder.create", "files.restore"]);
/** Changes to what already stands in a file, the whole text or a row: refused while an agent may not read the text as it is now. Adding rows is not one: it touches and tells nothing that was there. */
const OVER_CAPS: ReadonlySet<string> = new Set(["files.write", "files.save", "sheets.update_row", "sheets.upsert_row", "sheets.delete_row"]);
/** Connector calls that reach a provider file a mount holds: the id names the provider's item. */
export const CONNECTOR_CAPS: ReadonlyMap<string, string> = new Map([
  ["google.docs.get_document", "documentId"],
  ["google.sheets.get_values", "spreadsheetId"],
  ["google.drive.download_file", "fileId"],
  ["google.drive.export_file", "fileId"],
  ["google.drive.download_revision", "fileId"],
  ["google.drive.get_file", "fileId"],
  ["ms.workbook.get_range", "itemId"],
  ["ms.drive.download_item", "itemId"],
  ["ms.drive.download_version", "itemId"],
  ["ms.drive.get_item", "itemId"],
  ["dropbox.download", "path"],
]);
/** Calls the engine host makes as the Space that hand an engine something to read from disk. */
const ENGINE_FEEDS: ReadonlySet<string> = new Set(["mounts.engine_folders"]);

export function gated(cap: string, effects: string): boolean {
  if (CONNECTOR_CAPS.has(cap) || ENGINE_FEEDS.has(cap)) return true;
  return effects === "read" && PREFIXES.some((p) => cap.startsWith(p));
}

/** The answer to a change in the same families: it names the file or folder, so its names are made the ones an agent may read. */
const changes = (cap: string, effects: string): boolean => effects !== "read" && !gated(cap, effects) && PREFIXES.some((p) => cap.startsWith(p));

const who = (s: GateSeed): Record<string, unknown> => ({
  principal: s.principal,
  ...(s.actingFor ? { actingFor: s.actingFor } : {}),
  ...(s.thread ? { thread: s.thread } : {}),
  ...(s.run ? { run: s.run } : {}),
  ...(s.origin ? { origin: s.origin } : {}),
});
/** Is an agent behind this call: itself, the automation step it wrote or filled in, or the request a person said yes to. */
const behind = (s: GateSeed): boolean =>
  agentBound(s) || s.askedBy !== undefined || s.step?.chosen?.agentId !== undefined || s.step?.wrote?.agentId !== undefined;
/** Helpers that a letter or a form from outside starts: nobody asked them to read anything. */
const FED_FROM_OUTSIDE: ReadonlySet<string> = new Set(["email-ask", "forms-ask"]);
/**
 * A mailed password is shown as it is in one case (owner, 2 Jan 2027): a person's own agent, in a chat only they read, in a turn they started themselves with a message that asks for a password,
 * login, key or code. A mail alarm, routine, job, automation, woken or steered run, a helper and a connected AI are none of that. Anything not known is hidden.
 */
async function ownAsk(s: GateSeed, d: { aloneIn?(person: string, threadId: string): boolean; askedWords?: AskedWords }): Promise<boolean> {
  const person = s.actingFor;
  if (s.principal.kind !== "agent" || person === undefined || s.thread === undefined || FED_FROM_OUTSIDE.has(s.origin ?? "")) return false;
  // in a chat others read, the answer is read by them too
  if (d.aloneIn?.(person, s.thread) !== true || !d.askedWords) return false;
  const words = await d.askedWords({ person, threadId: s.thread, agentId: s.principal.id, turn: s.turn });
  return words.some(asksForSecret);
}
/** These keep the whole file for people (a preview, a repository on this server, the files module's own work); what they hand an agent is checked on its own way out. */
const KEEPS_WHOLE: ReadonlySet<string> = new Set(["files", "previews", "mounts", "git"]);
/** Reads that are checked when another action makes them: the ones that hand back content. Names in lists stay whole there. */
const opensContent = (cap: string): boolean =>
  FILE_CONTENT.has(cap) || CONNECTOR_CAPS.has(cap) || ["git.diff", "git.show", "changesets.diff", "changesets.get"].includes(cap);
const FILE_ID = /^fil_[a-z0-9]+$/;
/** Every file an input names, wherever in it. */
function filesIn(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === "string") {
    if (FILE_ID.test(v)) out.add(v);
  } else if (Array.isArray(v)) for (const x of v) filesIn(x, out);
  else if (isObj(v)) for (const x of Object.values(v)) filesIn(x, out);
  return out;
}
/** Somebody outside the company, or anyone who has the link. */
const external = (subject: unknown): boolean => isObj(subject) && (subject.kind === "actor" || subject.kind === "link");
/** The files a call would send out or show to somebody outside. An edit of a mounted file goes back to where the file lives, so it carries nothing out. */
function sends(cap: string, effects: string, input: unknown): string[] {
  const outside =
    (effects === "outward" && !cap.startsWith("mounts.")) ||
    cap === "portal.file_link" ||
    (cap === "files.share" && isObj(input) && external(input.subject));
  return outside ? [...filesIn(input)] : [];
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const unavailable = (cap: string): Refusal => ({
  code: "internal.unavailable",
  message: "Vyre could not check what agents may read here, so nothing was handed over. Try again in a moment.",
  details: { cap, reason: "read_gate_unavailable" },
});

/** `call` runs a module's host call (the daemon's hook runner). */
type AskedWords = (a: { person: string; threadId: string; agentId: string; turn: GateSeed["turn"] }) => Promise<readonly string[]>;
export function createAgentGate(d: {
  /** The words the person typed to start this turn (engine.asked_words). Absent or failing: hidden. */
  askedWords?: AskedWords;
  call(name: string, input: unknown): Promise<unknown>;
  /** Is "Hide confidential info from AI" on. Absent: the setting is read through `call`, and a setting that cannot be read counts as on. */
  hiding?(): Promise<boolean>;
  /** Only a person opens a private task to a project (seams/private-filing.ts). */
  filing?(cap: string, input: unknown, seed: GateSeed): Refusal | null;
  /** Was this chat always this person's alone, with agents (daemon/chat-door.ts)? Absent: a chat's mail reads stay hidden. */
  aloneIn?(person: string, threadId: string): boolean;
  warn?(msg: string, attrs: Record<string, unknown>): void;
}): AgentGate {
  const ask = async (input: Record<string, unknown>): Promise<{ output: unknown } | { refuse: Refusal }> => {
    const r = await d.call("files.agent_gate", input);
    if (isObj(r) && isObj(r.refuse)) return { refuse: r.refuse as unknown as Refusal };
    if (isObj(r) && "output" in r) return { output: r.output };
    throw new Error("the files gate answered nothing");
  };
  const hiding = d.hiding ?? (async () => (await hidingSince(() => d.call("settings.get", { key: HIDE_SETTING }))) !== null);
  const gate: AgentGate = {
    async before(cap, effects, input, seed, by) {
      const kept = by ? null : d.filing?.(cap, input, seed);
      if (kept) return kept;
      if (!behind(seed)) return null;
      const out = sends(cap, effects, input);
      if (!CARRY_CAPS.has(cap) && !ADD_CAPS.has(cap) && !OVER_CAPS.has(cap) && out.length === 0) return null;
      try {
        const r = await ask({ phase: "before", cap, input, who: who(seed), ...(out.length ? { sends: out } : {}) });
        return "refuse" in r ? r.refuse : null;
      } catch (e) {
        d.warn?.("the read gate did not answer before a write", {
          cap,
          error: e instanceof Error ? e.message : String(e),
        });
        return unavailable(cap);
      }
    },
    async after(cap, effects, input, output, seed, by) {
      if (!behind(seed)) return { output };
      if (!by && changes(cap, effects)) {
        try {
          return await ask({ phase: "changed", cap, input, output, who: who(seed) });
        } catch (e) {
          d.warn?.("the read gate did not answer after a change", { cap, error: e instanceof Error ? e.message : String(e) });
          // the change stands, so it is not told as refused: an agent would do it again
          return { output: { note: "This is done. Vyre could not check which names agents may see, so the details are left out." } };
        }
      }
      if (mailRead(cap, effects)) {
        if (by && WHOLE_LETTER.has(by.module)) return { output };
        try {
          if (await ownAsk(seed, d)) return { output };
        } catch (e) {
          d.warn?.("could not see whether a password was asked for, so it stays hidden", { cap, error: e instanceof Error ? e.message : String(e) });
        }
        try {
          return { output: hideForAgent(output) };
        } catch (e) {
          d.warn?.("mail could not be checked for passwords", { cap, error: e instanceof Error ? e.message : String(e) });
          return { refuse: unavailable(cap) };
        }
      }
      if (!gated(cap, effects)) return { output };
      if (by && (KEEPS_WHOLE.has(by.module) || !(opensContent(cap) || (cap === "files.get" && by.effects === "outward"))))
        return { output };
      const opened = by ? { by } : {};
      try {
        const key = CONNECTOR_CAPS.get(cap);
        if (key !== undefined) {
          const remote = isObj(input) && typeof input[key] === "string" ? (input[key] as string) : "";
          if (!remote) return { output };
          const m = (await d.call("mounts.item_for_remote", { remoteId: remote })) as {
            fileId?: string | null;
            folderId?: string | null;
          } | null;
          if (!m || (!m.fileId && !m.folderId)) return { output }; // not a file Vyre holds: the provider's own rules apply
          return await ask({
            phase: "after",
            cap: "connector.content",
            input: { ...(m.fileId ? { fileId: m.fileId } : {}), ...(m.folderId ? { folderId: m.folderId } : {}) },
            output,
            who: who(seed),
            ...opened,
          });
        }
        return await ask({ phase: "after", cap, input, output, who: who(seed), ...opened });
      } catch (e) {
        d.warn?.("the read gate did not answer", { cap, error: e instanceof Error ? e.message : String(e) });
        return { refuse: unavailable(cap) };
      }
    },
  };
  return {
    before: gate.before,
    async after(cap, effects, input, output, seed, by) {
      const r = await gate.after(cap, effects, input, output, seed, by);
      if ("refuse" in r || !behind(seed) || !quotesChat(cap, effects)) return r;
      try {
        return (await hiding()) ? { output: hideDeep(r.output) } : r;
      } catch (e) {
        d.warn?.("an answer could not be checked for passwords", { cap, error: e instanceof Error ? e.message : String(e) });
        return { refuse: unavailable(cap) };
      }
    },
  };
}
