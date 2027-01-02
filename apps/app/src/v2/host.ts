// The part of V2Surface that is not React: mount a registered surface into an element, keep it in step with its props, and take it down cleanly.
// A surface that finishes loading after the host is gone is never mounted, and a load that fails is shown as one line and tried again, never a blank window.
import type { Clock } from "../../../../ui/src/v2/clock.ts";
import { createCopy } from "../../../../ui/src/v2/copy.ts";
import { LOAD_LINE, keepLoading } from "../../../../ui/src/v2/keep-loading.ts";
import { watchLayers } from "../../../../ui/src/v2/layers.ts";
import { createPickFile } from "../../../../ui/src/v2/pick-file.ts";
import type { PickFile } from "../../../../ui/src/v2/pick-file.ts";
import { createMountSurface, startFor } from "../../../../ui/src/v2/mount-surface.ts";
import { openSpeechSocket } from "./socket.ts";
import type { Registry, ResolvedSurface } from "../../../../ui/src/v2/registry.ts";
import type { DataProvider } from "../../../../ui/src/v2/provider/types.ts";
import type { Surface, SurfaceAction, SurfaceCtx, SurfaceTarget } from "../../../../ui/src/v2/surface.ts";

export interface HostInput {
  name: string;
  view?: string;
  id?: string;
  theme: "light" | "dark";
  start?: string[];
  /** See SurfaceCtx.draft. */
  draft?: string;
  /** See SurfaceCtx.drafts. */
  drafts?: Map<string, string>;
  /** See SurfaceCtx.welcome. */
  welcome?: SurfaceCtx["welcome"];
  /** See SurfaceCtx.ownBox. */
  ownBox?: boolean;
  /** See SurfaceCtx.askAgent. */
  askAgent?: (text: string) => void;
  /** The shell's place (see SurfaceCtx.place). */
  place?: string;
  /** The clock the surface reads through ctx.now and ctx.later. */
  clock: Clock;
  onAction?: (a: SurfaceAction) => void;
  onOpen?: (t: SurfaceTarget) => void;
}

/** "waiting": the code did not arrive yet and is asked for again. */
export type HostState = "idle" | "loading" | "waiting" | "mounted" | "failed";

export interface HostDeps {
  registry: Registry;
  /** The data a surface gets: the live provider over the Space's runtime when there is one, else the sample. Called once per mount. */
  providerFor(resolved: ResolvedSurface, clock: Clock): DataProvider;
  /** Start tokens reach a surface only on sample data (the harness). On a live Space they are dropped, all but the one that says which part to open (startFor): a start flag can fill a page with invented content that a button then saves. */
  allowStart: boolean;
  /** The one file picker every surface of this host shares. Default: the page's. */
  pickFile?: PickFile;
  /** Fetches a picture the Space serves, for surfaces. Absent on sample data. */
  blobUrl?: SurfaceCtx["blobUrl"];
  putBlob?: SurfaceCtx["putBlob"];
  /** The way into the old screens. Absent on sample data. */
  older?: SurfaceCtx["older"];
  /** See SurfaceCtx.may. */
  may?: SurfaceCtx["may"];
  /** Told when the state changes (the component draws the failure line). */
  onState?(state: HostState, error: string | null): void;
  /** See SurfaceCtx.voiceSetup. */
  voiceSetup?: SurfaceCtx["voiceSetup"] | undefined;
  /** See SurfaceCtx.folders. */
  folders?: SurfaceCtx["folders"] | undefined;
  /** See SurfaceCtx.emailDesigns. */
  emailDesigns?: SurfaceCtx["emailDesigns"] | undefined;
}

export interface HostController {
  attach(el: HTMLElement): void;
  update(next: Partial<HostInput>): void;
  dispose(): void;
  state(): HostState;
  provider(): DataProvider | null;
  /** What the previous surface threw when it was taken down, if anything. */
  unmountError(): string | null;
}

/** How long Home has been up before the chat page's code is fetched ahead. */
export const AHEAD_MS = 1500;

/** An address that names nothing Vyre has. The name in it is the address's own word, so it is not repeated to the person. */
export const NO_PAGE = "There is no page at this address.";

export function createSurfaceHost(deps: HostDeps, first: HostInput): HostController {
  const pickFile = deps.pickFile ?? createPickFile();
  const copy = createCopy();
  let input = first;
  let el: HTMLElement | null = null;
  let surface: Surface | null = null;
  let provider: DataProvider | null = null;
  let state: HostState = "idle";
  let gone = false;
  /** What the last surface threw on its way out, for the page to read; never stops the next mount. */
  let leftover: string | null = null;
  /** Ends the load that is under way: what it brings later is never mounted. */
  let stopLoading = (): void => undefined;

  /** Calls off the fetch ahead when the window goes first. */
  let stopAhead = (): void => undefined;

  const set = (s: HostState, error: string | null = null): void => {
    state = s;
    deps.onState?.(s, error);
  };

  const ctxOf = (resolved: ResolvedSurface): SurfaceCtx => {
    provider = deps.providerFor(resolved, input.clock);
    const ctx: SurfaceCtx = {
      view: input.view ?? "",
      theme: input.theme,
      data: provider,
      now: () => input.clock.now(),
      later: (ms, fn) => input.clock.later(ms, fn),
      pickFile,
      speechSocket: openSpeechSocket,
      voiceSetup: deps.voiceSetup,
      folders: deps.folders,
      emailDesigns: deps.emailDesigns,
      blobUrl: deps.blobUrl,
      putBlob: deps.putBlob,
      copy,
      older: deps.older,
      may: deps.may,
      mountSurface: createMountSurface({
        registry: deps.registry,
        clock: input.clock,
        providerFor: deps.providerFor,
        allowStart: deps.allowStart,
        pickFile,
        blobUrl: deps.blobUrl,
        putBlob: deps.putBlob,
        copy,
        older: deps.older,
        may: deps.may,
      }),
      onAction: (a) => input.onAction?.(a),
      onOpen: (t) => input.onOpen?.(t),
    };
    if (input.id !== undefined) ctx.id = input.id;
    if (input.draft) ctx.draft = input.draft;
    if (input.drafts) ctx.drafts = input.drafts;
    if (input.askAgent) ctx.askAgent = input.askAgent;
    if (input.welcome) ctx.welcome = input.welcome;
    if (input.ownBox) ctx.ownBox = true;
    if (input.place !== undefined) ctx.place = input.place;
    const opening = startFor(deps.allowStart, input.start);
    if (opening !== undefined) ctx.start = opening;
    return ctx;
  };

  const takeDown = (): void => {
    stopLoading();
    stopAhead();
    const s = surface;
    surface = null;
    provider = null;
    try {
      s?.unmount();
    } catch (e) {
      // a surface that throws on the way out must not keep the next one from mounting; it is told to the page's owner as a failed state only if nothing else is mounted
      leftover = e instanceof Error ? e.message : String(e);
    }
    if (el) el.textContent = "";
  };

  const start = (): void => {
    if (!el || gone) return;
    stopLoading();
    const target = el;
    const name = input.name;
    set("loading");
    if (!deps.registry.has(name)) return set("failed", NO_PAGE);
    stopLoading = keepLoading(
      deps.registry,
      name,
      (ms, fn) => input.clock.later(ms, fn),
      (resolved) => {
        try {
          // one rule for Esc, press outside, Back and close buttons, for every screen (ui/src/v2/layers.ts)
          if (target.ownerDocument) watchLayers(target.ownerDocument);
          surface = resolved.module.mount(target, ctxOf(resolved));
          set("mounted");
          // from Home the next thing is most often a chat: its code is here before it is asked for. A miss costs nothing, opening it asks again.
          if (name === "shell" && deps.registry.has("room")) stopAhead = input.clock.later(AHEAD_MS, () => void deps.registry.resolve("room").then(undefined, () => undefined));
        } catch (e) {
          set("failed", e instanceof Error ? e.message : String(e));
        }
      },
      () => set("waiting", LOAD_LINE),
    );
  };

  return {
    attach(next) {
      el = next;
      start();
    },
    update(next) {
      const before = input;
      input = { ...input, ...next };
      if (!el) return;
      if (input.name !== before.name) {
        takeDown();
        start();
        return;
      }
      if (!surface) return;
      const patch: Partial<SurfaceCtx> = {};
      if (input.view !== before.view) patch.view = input.view ?? "";
      if (input.id !== before.id && input.id !== undefined) patch.id = input.id;
      if (input.place !== before.place && input.place !== undefined) patch.place = input.place;
      if (input.theme !== before.theme) patch.theme = input.theme;
      if ((input.draft ?? "") !== (before.draft ?? "")) patch.draft = input.draft ?? "";
      const asked = input.start !== before.start ? startFor(deps.allowStart, input.start) : undefined;
      if (asked !== undefined) patch.start = asked;
      if (Object.keys(patch).length) surface.update(patch);
    },
    dispose() {
      gone = true;
      takeDown();
      set("idle");
    },
    state: () => state,
    unmountError: () => leftover,
    provider: () => provider,
  };
}
