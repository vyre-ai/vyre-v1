// The contract every Vyre 2.0 surface keeps. Owned by lane s0-host; the surface lanes declare the same shape locally until they merge.
// A surface is a folder ui/src/v2/<mod>/ whose index.ts exports `mount`. See team/v1/BUILD-2.0-SURFACE-LANES.md.

/** The state of a live stream, as a surface sees it. */
export type StreamState = "connecting" | "open" | "reconnecting" | "closed" | "unavailable";

export interface StreamHandlers {
  /** One message from the other end, already parsed. */
  frame(f: unknown): void;
  state(s: StreamState): void;
}

export interface StreamHandle {
  /** Send one message up. Dropped, not queued, while the stream is not open. */
  send(msg: unknown): void;
  close(): void;
}

/** What a surface asks of the product: reads, a subscription, one effect, and live streams. Every effect goes through `act`; a surface never opens a socket or holds a token. */
export interface SurfaceData {
  /** One read. A name the product cannot answer yet resolves to null (the surface leaves that part out). A failure rejects with a DataError whose `sentence` is plain words. */
  get<K extends string>(q: K, input?: unknown): Promise<unknown>;
  watch<K extends string>(q: K, input: unknown, on: (v: unknown) => void): () => void;
  /** True when a watch hears of every change in the Space, so a surface needs no timer of its own to ask again. */
  readonly follows?: boolean;
  /** The same read answered from what this device saved alone, undefined when it did not; no request leaves. Absent where nothing is saved. */
  peek?<K extends string>(q: K, input?: unknown): Promise<unknown>;
  /** What this device already holds for a read, without asking the Space: undefined when nothing is saved. Read through saved.ts. */
  saved?<K extends string>(q: K, input?: unknown): unknown;
  /** Whether the product has anything behind this name. A screen that takes typed words asks first, so it never takes words it can only drop. Absent: yes. */
  answers?(name: string): boolean;
  /** One effect. An action the product cannot do yet rejects with a NotAvailableError, never pretends it worked. */
  act<K extends string>(a: K, input?: unknown): Promise<unknown>;
  stream<K extends string>(name: K, input: unknown, on: StreamHandlers): StreamHandle;
}

/** What a surface tells the shell. */
export interface SurfaceAction {
  type: string;
  [k: string]: unknown;
}

/** Where a surface asks the shell to go. */
export interface SurfaceTarget {
  kind: string;
  id?: string;
  view?: string;
  /** one thing inside it: a post in the Forum */
  at?: string | undefined;
  /** the words that found `at` */
  find?: string | undefined;
  /** a name to show when a thing is opened by name (a chat with an agent) */
  title?: string;
  /** It takes the place of the screen that asked, so Back does not stop there again. */
  swap?: boolean;
  /** Begin this sentence in its message box ("goal": Set a goal to ...). Nothing is sent, and it is not kept in the address. */
  begin?: string;
  /** A thread pressed in a main chat: open it in one pane beside that chat, which stays. */
  beside?: boolean;
}

/** One thing open beside a chat, as the chat reports it. */
export type Beside = { targetType: string; targetId: string; title?: string; byAgent?: boolean };

export interface SideHost {
  el: HTMLElement;
  /** Activity is the tab in front. */
  shown: boolean;
  /** How many tabs the right side holds. */
  tabs: number;
  /** A tab an agent added is waiting where the person cannot see it. */
  fresh?: boolean;
  /** What the window itself offers, as lines of Chat options: the words of the Fill line (none when it fills already and nothing waits), and whether its project has a Forum. */
  window?: { fill: string; forum: boolean };
  /** Bring Activity to the front, or hide the side. */
  ask(open: boolean): void;
  /** The panel button: hide the right side, or show it. */
  toggle(): void;
  /** What the panel holds now: its tab carries that name, or "Activity" again with "". */
  name?(title: string): void;
}
export interface SurfaceCtx {
  /** which screen of the module */
  view: string;
  /** of what */
  id?: string;
  /** one message to show and mark, with the words that found it (a search result) */
  spot?: { at: string; q: string };
  theme: "light" | "dark";
  /** Given by a host that has a place beside the chat: the chat's Activity panel is drawn there, and the panel button asks the host. */
  side?: SideHost | null;
  /** Given by a host that can open a thread beside this chat: true when the window is wide enough for it now. */
  canBeside?: (() => boolean) | undefined;
  /** Given by a host that opened this chat as a thread beside its main chat. */
  beside?: boolean | undefined;
  /** Given by a host that opens things beside this chat: what is there now, and putting away one an agent working in this chat opened. */
  onScreen?: { list: () => Beside[]; close: (targetId: string) => boolean } | undefined;
  /** Words waiting in the message box when the surface opens: the goal typed during setup. */
  draft?: string | undefined;
  /** Half-written messages by chat, kept by a host that opens each chat as a new surface, so they are there on return. */
  drafts?: Map<string, string> | undefined;
  /** start tokens, as in the prototype */
  start?: string[];
  data: SurfaceData;
  /** The time, in ms since the epoch. The only clock a surface reads: the app's in the product, a settable one in the harness. */
  now(): number;
  /** Run `fn` after `ms` on the same clock; the returned function cancels it. The only timer a surface starts. */
  later(ms: number, fn: () => void): () => void;
  /** Where the shell is, as an address ("" is Home, "p/<project>", "p/<project>/t/<thread>", "c/<id>", "w/<kind>[/<id>]"). Only the shell reads it; the host keeps it in the browser's address. */
  place?: string;
  /** Ask the person for a file. Host-owned: it works only on a person's gesture (a press or key that is still fresh) and rejects without one; resolves the files, or null when they cancel. */
  pickFile?: ((o?: { accept?: string; multiple?: boolean; capture?: "environment" | "user"; folder?: boolean }) => Promise<File[] | null>) | undefined;
  /** Host-owned: a socket to a speech service, on the short-lived address talk.session gave out (never a path of this Space, which is what `data` is for). Absent: nothing can listen. */
  speechSocket?: ((url: string, protocols: string[]) => import("../Composer/talk.ts").TalkSocket) | undefined;
  /** Host-owned: open the sheet where a voice key is added; true once one is saved. Call it from a person's press. Absent where there is no such sheet. */
  voiceSetup?: ((only?: "space") => Promise<boolean>) | undefined;
  /** Host-owned: the email designer, over the page; no id starts a new email. Settles when the person closes it. Absent on sample data. */
  emailDesigns?: { open(id?: string): Promise<void> } | undefined;
  /** Host-owned: the app's own sheet for connecting a folder, which is then shared with the agent when one is named. Null when the person closed it. `computer`: a folder of this computer can be chosen here. Absent on sample data. */
  folders?: { computer: boolean; connect(source: string, agent?: string): Promise<{ name: string; folderId: string; shared: boolean } | null> } | undefined;
  /** True when the shell's one box is not there for this window (a conversation is beside it): a surface that takes words shows its own. */
  ownBox?: boolean;
  /** Host-owned: fetch a picture the Space serves ("/spaces/...") with the person's sign-in and give back an address an image can draw. A picture tag sends no sign-in of its own. Absent on sample data. */
  blobUrl?: ((path: string) => Promise<string>) | undefined;
  /** Host-owned: put words on the clipboard, on a person's gesture. Absent where the host has none. */
  copy?: import("./copy.ts").Copy | undefined;
  /** Shell-owned: say this to the person's own agent, in their own chat with it, which opens. Words that did not go come back to the message box. Absent where nobody can be asked: a surface then shows no way to ask. */
  askAgent?: ((text: string) => void) | undefined;
  /** Host-owned: keep a file. Absent: the page downloads it. */
  save?: import("./save-file.ts").Save | undefined;
  /** Host-owned: open a screen of the app as it was, for what 2.0 does not do yet. Absent where there is none (sample data). */
  older?: import("./older.ts").Older | undefined;
  /** Host-owned: does this person have this right? Only to leave out what they would be refused; the server still decides. Absent: nothing is left out. */
  may?: ((perm: string) => boolean) | undefined;
  /** Host-owned: send bytes to a one-time upload address the Space handed out, with the person's sign-in. Absent where there is no Space. */
  putBlob?: ((path: string, bytes: Uint8Array) => Promise<void>) | undefined;
  /** Host-owned: what only the app can do on the way in (the account, what was saved). Only the first pages read it. */
  welcome?: import("./welcome/types.ts").Env | undefined;
  /** tell the shell (open, away, count changed) */
  onAction(a: SurfaceAction): void;
  /** `agent`: an agent asks, so nothing the person has in front is taken away. The answer says whether it is there now (shown, or waiting as a tab). */
  onOpen(target: SurfaceTarget, how?: { agent?: boolean }): void | boolean | Promise<boolean>;
  /** Given by the host to a surface that holds other surfaces (the shell's windows): mount a registered surface by name into an element. Answers at once; null when the name is not registered. */
  mountSurface?: ((name: string, el: HTMLElement, ctx: SurfaceCtx) => Surface | null) | undefined;
}

export interface Surface {
  update(ctx: Partial<SurfaceCtx>): void;
  /** the one composer speaks to the focused surface; true when the surface handled the sentence */
  say?(text: string, files?: File[]): boolean;
  /** Given by a surface that takes files with a sentence: the line that says who will be able to open them. Null while it takes none. */
  files?(): string | null;
  /** The surface reads chosen files itself when they are sent, so the composer must not send them ahead. */
  readsFiles?(): boolean;
  /** Given by a surface that keeps files: the composer's plus adds straight into it. Called inside the person's press; false when nothing can be added where they are. */
  addFiles?: (() => boolean) | undefined;
  hint?(): string;
  /** Given by a surface that is showing a box of its own for new words: the composer under the windows is put away meanwhile. */
  hasBox?(): boolean;
  /** Given by a chat: begin a sentence in its box for the person to finish, words already there stay ("goal", see begin.ts). */
  begin?(way: string): void;
  /** Given by a surface whose title the host draws: open the rename panel under it. */
  rename?(anchor: () => DOMRect | null): void;
  /** Opens the chat's options: an agent's main chat has no button for them on a wide screen. */
  options?(): void;
  /** Given by a surface that says what is open inside it (a "crumbs" action): a name in that path was pressed. "" is the surface itself. */
  way?(id: string): void;
  unmount(): void;
}

/** What a surface folder's index.ts exports. */
export interface SurfaceModule {
  mount(el: HTMLElement, ctx: SurfaceCtx): Surface;
}

/** One query of a surface, typed. A surface's queries.ts declares `type Queries = Record<string, QueryShape>`-compatible maps. */
export interface QueryShape {
  in: unknown;
  out: unknown;
}
