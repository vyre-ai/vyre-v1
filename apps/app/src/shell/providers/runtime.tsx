import { BlobUrlProvider } from "../../../../../ui/src/BlobImage/index.tsx";
import type { AiHome } from "../../ai-signin/own-ai.ts";
import type { SpaceDef } from "../spaces/model.ts";
import type { RecordsPreviewTicket, RecordsPreviewReader } from "../../../../../client/src/gateway/records-preview.ts";
// What the shell hands every place: one runtime per open Space. It carries the client replica's screen hooks (every list a place draws is a live query over the kept copy),
// the capability caller, the connection state, the signed-in person, and one door for opening things. Places never open the network and never decide where a thing opens.
// The shell builds one runtime per Space and keeps it stable while that Space is open, so the providers below memoise on its identity.
import { createContext, useContext } from "react";
import type { ReactElement, ReactNode } from "react";
import type { RuntimeBase } from "../session/runtime-data.ts";
import { setAssistantId } from "../../../../../ui/src/Avatar/assistant.ts";
import type { LinkPolicy } from "../../../../../ui/src/reach/index.tsx";
import type { TurnStreams } from "../session/turn-streams.ts";
import type { Typing } from "../session/typing.ts";

/** Where a click goes. The shell resolves a screen id (generated/screens.ts) or a subject to a place and a tab. */
export interface ShellTarget {
  screen?: string;
  subject?: { type: string; id: string };
  args?: Record<string, unknown>;
  /** The place, for an address that names neither a screen nor a subject (a Records type: `{ place: "records", args: { type } }`). */
  place?: string;
  /** A move inside the place and item already open (a tab of the page the person is on, a view, a filter): it was reached through the door once, so it is not asked again. */
  local?: boolean;
  /** Open it in a tab behind the one the person is in (Cmd-click, middle click). */
  background?: boolean;
  /** The "+" tab this was opened from: it becomes what opens (a link pasted into a new tab), instead of a second tab opening beside it. */
  into?: string;
}

export type SpaceKind = "team" | "personal";

export interface ShellRuntime extends RuntimeBase {
  createRecordsPreview?(ticket: RecordsPreviewTicket): RecordsPreviewReader;
  space: { id: string; kind: SpaceKind; name: string };
  /** The Space changed: what a card that reads by capability follows, on the same tick that re-reads the live queries. */
  changes?: { subscribe(listener: (work?: boolean, now?: boolean) => void): () => void; every?: boolean; quietMs?: Readonly<Record<string, number>>; held?: (cap: string) => number };
  /** The Space's address, e.g. https://northwind.vyre.run. A desktop app loads from its own scheme (tauri://), so a path the Space serves (a live view) needs this in front of it. */
  baseUrl?: string;
  knownSpaces?: readonly SpaceDef[];
  assistant: { id: string; name: string };
  /** Without an AI account the assistant is locked (the Ask box says so). Read at render, so a connection made in Settings shows at once. */
  readonly aiConnected: boolean;
  /**
   * True when the person holds only the built-in Member or Guest roles here. Those roles hold no console.access, connectors.manage or schema.manage (manifests/permissions.ts), so the UI
   * never asks the server for what it would refuse (console.nav, connectors.list): it already knows the answer. Absent: unknown, ask.
   */
  readonly plainRole?: boolean;
  /** True for the owner of the company: the one person who may let themselves in to a closed channel. */
  readonly companyOwner?: boolean;
  /**
   * The permission keys the person's roles carry here (identity.whoami, manifests/permissions.ts), so a place hides a control the person may not use instead of showing one the server
   * refuses (l-perms, owner 3 Nov: "What you aren't allowed to do, you shouldn't be able to see"). Absent: unknown (a server that does not say), so nothing is hidden.
   */
  readonly permissions?: ReadonlySet<string>;
  /** A Personal Space draws Today only when a calendar is connected on this computer. */
  calendarConnected: boolean;
  /** The modules the server defers whole (ruling 60); a place of one hides itself. Empty until the server says. */
  readonly deferredModules: ReadonlySet<string>;
  /** True when the server defers this capability (it answers "Not in this version yet"). */
  isDeferred(cap: string): boolean;
  open(target: ShellTarget): void;
  /**
   * The last answer this device has for a read, at once: from this session's own reads, else from what the device kept of the Space (session/kept.ts). For the first draw of something that reads
   * with `call` and keeps the answer in its own state: start from this, and make the read as before. Undefined when there is none, and always for a read that is never kept (the Vault, keys).
   */
  recall?<T = unknown>(cap: string, input?: Record<string, unknown>): T | undefined;
  /** True once when opening the page already marked this chat (or its project main chat) read up to at least `upto`, so its first catch-up does not mark it again. */
  claimOpenedRead?(threadId: string, upto?: number): boolean;
  /**
   * The pointer rests on something that opens `target`, or it has the focus, or (`pressed`) it is being pressed: the code of the place it leads to and what its page reads first are started
   * now, so they are there when the press is let go (r41). Bounded by the session (a few reads at once, nothing asked twice in a moment), and the Vault is never read ahead. Absent where there is no live Space.
   */
  warm?(target: ShellTarget, pressed?: boolean): void;
  /** How a link to a thing renders for this person (ui/reach): live, a peek or plain text. Absent: every link is live. */
  links?: LinkPolicy;
  openUrl(url: string): void;
  /** Agent replies as they are written, from the live socket. Absent where there is no live link (tests, a replica-only shell). */
  turns?: TurnStreams;
  /** Who is typing in which chat, from the live socket, and what this person's own typing tells it. Absent where there is no live link. */
  typing?: Typing;
  /** The other ephemeral frames on the live socket, by their `t` (huddle signalling and audio), for the v2 surfaces to listen to; nothing is sent up this way (a huddle signals through the huddles.signal capability). Absent where there is no live link. */
  frames?: {
    subscribe(listener: (f: { t: string; [k: string]: unknown }) => void): () => void;
  };
  /** Slash commands that plugins add to chat (name, one line, what to run). Absent until a plugin offers any. */
  pluginCommands?(): readonly {
    name: string;
    description: string;
    pluginId?: string;
    prompt?: string;
    run?(arg: string): Promise<string | void>;
  }[];
  /** Run a capability in another Space this device is signed in to, as the same person. Absent where there is only one Space. */
  callIn?(spaceId: string, cap: string, input: unknown): Promise<unknown>;
  /** Put bytes at a one-time upload address from files.upload_url, signed in as the person. */
  putBlob?(path: string, bytes: Uint8Array): Promise<void>;
  /** Fetch a blob the Space serves (a preview, a picture) with the person's own token and hand back an address the page can draw: an image element sends no token, so the bare address answers 401. */
  fetchBlobUrl?(path: string): Promise<string>;
  /** The Space's own origin: a picture is fetched with the person's token only from here. */
  blobOrigin?: string;
  /** Open the person's own Mine vault key on this computer with their password, in place (no sign-out). Absent where there is no live Space. Rejects with a sentence the page can show. */
  unlockVault?(password: string): Promise<void>;
  /** A Space server's wrap of the person's key for provider sign-ins (owner ruling 3 Nov): what it keeps, and Forget on this server. Null state where there is no such server. */
  serverKey?: ServerKeyPort;
  /** Where the Space runs (ai-signin/own-ai.ts): "here" unlocks a locked key in place; elsewhere signing in opens it. For the words of a refused save. Absent: as "here". */
  aiHome?: AiHome;
}

export interface ServerKeyPort {
  state(): Promise<{ held: boolean; remembered: boolean; forgotten: boolean } | null>;
  keep(keep: boolean): Promise<boolean>;
}

const Ctx = createContext<ShellRuntime | null>(null);

export { allows, GATE } from "../session/gates.ts";

export function ShellRuntimeProvider({ value, children }: { value: ShellRuntime; children: ReactNode }): ReactElement {
  // The assistant wears the Vyre mark in every face below; say which agent it is before they draw.
  setAssistantId(value.assistant.id, value.assistant.name);
  return (
    <Ctx.Provider value={value}>
      <BlobUrlProvider fetcher={value.fetchBlobUrl} origin={value.blobOrigin}>
        {children}
      </BlobUrlProvider>
    </Ctx.Provider>
  );
}

/** The runtime of the open Space, or null before the shell has opened the replica (a place then draws its loading frame). */
export function useOptionalShellRuntime(): ShellRuntime | null {
  return useContext(Ctx);
}

export function useShellRuntime(): ShellRuntime {
  const v = useContext(Ctx);
  if (!v) throw new Error("A place needs a ShellRuntimeProvider above it");
  return v;
}
