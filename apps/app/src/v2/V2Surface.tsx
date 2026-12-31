// Mounts a registered Vyre 2.0 surface by name. Over a signed-in Space it reads and acts through that Space's runtime (the live provider); with no runtime every read is refused, so invented data can never show (the harness has the samples).
// The surface draws into one element this component owns; React never renders inside it, and it is emptied when the surface goes.
import { Fragment, createElement, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { TalkContext } from "../../../../ui/src/Composer/index.tsx";
import { LOAD_PLACE } from "../../../../ui/src/v2/keep-loading.ts";
import type { Clock } from "../../../../ui/src/v2/clock.ts";
import { registry as appRegistry } from "../../../../ui/src/v2/registry.ts";
import type { Registry } from "../../../../ui/src/v2/registry.ts";
import { createLiveProvider } from "../../../../ui/src/v2/provider/live.ts";
import type { DataProvider, LiveClient } from "../../../../ui/src/v2/provider/types.ts";
import type { SurfaceAction, SurfaceCtx, SurfaceTarget } from "../../../../ui/src/v2/surface.ts";
import { sayFailure } from "./say-failure.ts";
import { refusedBySpace } from "../shell/session/kept.ts";
import { useOptionalShellRuntime } from "../shell/providers/runtime.tsx";
import { useFolderConnect } from "./folder-connect.tsx";
import { createAppClock } from "./clock.ts";
import { openSocket } from "./socket.ts";
import { createSurfaceHost, NO_PAGE } from "./host.ts";
import { createOlder } from "./older.ts";
import type { HostController, HostState } from "./host.ts";
import { sessionOf } from "./session.ts";
import { chooseLook, followLook } from "../shell/providers/look-mode.ts";
import type { Look } from "../places/settings/look.ts";
import { Waiting } from "./Waiting.tsx";

export interface V2SurfaceProps {
  name: string;
  view?: string;
  id?: string;
  /** The shell's place; a change goes to the surface as an update. */
  place?: string;
  theme?: "light" | "dark";
  start?: string[];
  /** See SurfaceCtx.draft. */
  draft?: string;
  /** See SurfaceCtx.drafts. */
  drafts?: Map<string, string>;
  /** See SurfaceCtx.welcome. */
  welcome?: SurfaceCtx["welcome"];
  /** See SurfaceCtx.ownBox: nothing around this screen has a box to type in. */
  ownBox?: boolean;
  onAction?: (a: SurfaceAction) => void;
  onOpen?: (t: SurfaceTarget) => void;
  /** Given where this screen may put a request to the person's own agent. */
  onAsk?: (text: string) => void;
  /** Called once, when the surface has drawn or failed to open: the host lifts the app's opening screen then. */
  onReady?: () => void;
  /** Only tests and the harness pass a registry; the app uses its own. */
  registry?: Registry;
  /** The data a surface gets, for a host that has no signed-in Space to read through (the door and the claim page, before anyone is in). */
  provider?: (clock: Clock) => DataProvider;
  /** Only tests pass a clock; the app uses the runtime's. */
  clock?: Clock;
}

/** The theme the page is in: the page's own attribute first, then the system's. */
export function pageTheme(): "light" | "dark" {
  const d = (globalThis as { document?: { documentElement?: { getAttribute(n: string): string | null } } }).document;
  const a = d?.documentElement?.getAttribute("data-theme");
  if (a === "dark" || a === "light") return a;
  const mm = (globalThis as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
  return mm?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** pageTheme(), and again whenever the page's own mark changes: an open screen repaints the moment the person picks light or dark, or the computer changes. */
export function usePageTheme(): "light" | "dark" {
  const [, setSeen] = useState(0);
  useEffect(() => {
    const root = (globalThis as { document?: Document }).document?.documentElement;
    if (!root || typeof MutationObserver === "undefined") return undefined;
    const watch = new MutationObserver(() => setSeen((n) => n + 1));
    watch.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => watch.disconnect();
  }, []);
  return pageTheme();
}

/** What a surface reads through when no Space is open: nothing. */
const NO_SPACE: LiveClient = { call: () => Promise.reject(new Error("No Space is open.")) };

/** The same clock for a part of a page that is not a surface. */
export function useAppClock(): Clock {
  const rt = useOptionalShellRuntime();
  return useMemo(() => createAppClock(rt), [rt]);
}

export function V2Surface(props: V2SurfaceProps): ReactElement {
  const rt = useOptionalShellRuntime();
  const page = usePageTheme();
  const theme = props.theme ?? page;
  useEffect(() => {
    if (rt) followLook(rt);
  }, [rt?.me.id, rt?.space.id]);
  const [failure, setFailure] = useState<string | null>(null);
  const [drawn, setDrawn] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const ctl = useRef<HostController | null>(null);
  const folder = useFolderConnect(rt);
  const talk = useRef(useContext(TalkContext));
  talk.current = useContext(TalkContext);
  const latest = useRef(props);
  latest.current = props;
  const client = useMemo<LiveClient | null>(
    () =>
      rt
        ? {
            call: (cap, input) => rt.call(cap, input),
            sentence: sayFailure,
            ...(rt.putBlob ? { putBlob: (url: string, bytes: Uint8Array) => rt.putBlob!(url, bytes) } : {}),
            socket: openSocket,
            ...(rt.turns ? { turns: rt.turns } : {}),
            ...(rt.frames ? { frames: rt.frames } : {}),
            session: sessionOf(rt),
            ...(rt.changes ? { changes: rt.changes } : {}),
            ...(rt.recall ? { recall: (cap: string, input?: Record<string, unknown>) => rt.recall?.(cap, input) } : {}),
            refused: refusedBySpace,
            ...(rt.baseUrl ? { baseUrl: rt.baseUrl } : {}),
          }
        : null,
    [rt],
  );
  const clock = useMemo<Clock>(() => props.clock ?? createAppClock(rt), [rt, props.clock]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const p = latest.current;
    const host = createSurfaceHost(
      {
        registry: p.registry ?? appRegistry,
        ...(client && rt?.fetchBlobUrl ? { blobUrl: rt.fetchBlobUrl } : {}),
        ...(client && rt?.putBlob ? { putBlob: rt.putBlob } : {}),
        ...(client && rt ? { may: (perm: string) => (rt.permissions ? rt.permissions.has(perm) : rt.plainRole !== true) } : {}),
        ...(client && rt ? { older: createOlder({ kind: rt.space.kind, permissions: rt.permissions, plain: rt.plainRole }) } : {}),
        allowStart: false,
        ...(client && folder.folders ? { folders: folder.folders } : {}),
        ...(talk.current ? { voiceSetup: (only?: "space") => talk.current?.setup(only) ?? Promise.resolve(false) } : {}),
        providerFor: (r, c) => (p.provider ? p.provider(c) : createLiveProvider(client ? (r.client ? r.client(client) : client) : NO_SPACE, r.maps, c)),
        onState: (s: HostState, e) => {
          setFailure(s === "waiting" ? e : s === "failed" ? (e === NO_PAGE ? e : `Couldn't open ${p.name}. ${e ?? "This part did not open"}`) : null);
          setDrawn(s === "mounted");
          if (s === "mounted" || s === "waiting" || s === "failed") latest.current.onReady?.();
        },
      },
      {
        name: p.name,
        theme,
        clock,
        ...(p.view !== undefined ? { view: p.view } : {}),
        ...(p.id !== undefined ? { id: p.id } : {}),
        ...(p.draft ? { draft: p.draft } : {}),
        ...(p.drafts ? { drafts: p.drafts } : {}),
        ...(p.welcome ? { welcome: p.welcome } : {}),
        ...(p.ownBox ? { ownBox: true } : {}),
        ...(p.onAsk ? { askAgent: (text: string) => latest.current.onAsk?.(text) } : {}),
        ...(p.place !== undefined ? { place: p.place } : {}),
        ...(p.start !== undefined ? { start: p.start } : {}),
        onAction: (a) => {
          // light or dark is the app's own business, the same on every screen
          if (a.type === "look-mode" && rt && (a.mode === "light" || a.mode === "dark" || a.mode === "device")) return void chooseLook(rt, a.mode);
          if (a.type === "look" && rt && a.change && typeof a.change === "object") return void chooseLook(rt, a.change as Partial<Look>);
          latest.current.onAction?.(a);
        },
        onOpen: (t) => latest.current.onOpen?.(t),
      },
    );
    ctl.current = host;
    host.attach(el);
    return () => {
      host.dispose();
      ctl.current = null;
    };
    // a new name or a new data source is a new mount; view, id, theme and start go through update below
  }, [props.name, client, clock]);

  useEffect(() => {
    ctl.current?.update({
      theme,
      ...(props.view !== undefined ? { view: props.view } : {}),
      ...(props.id !== undefined ? { id: props.id } : {}),
      ...(props.place !== undefined ? { place: props.place } : {}),
      ...(props.start !== undefined ? { start: props.start } : {}),
      draft: props.draft ?? "",
    });
  }, [theme, props.view, props.id, props.place, props.start, props.draft]);

  const shown = createElement(
    "div",
    {
      className: "v2",
      "data-theme": theme,
      "data-testid": "v2-surface",
      style: { position: "absolute", inset: 0, overflow: "hidden" },
    },
    createElement("div", { ref, style: { position: "absolute", inset: 0 } }),
    !drawn && failure === null ? createElement(Waiting, { theme }) : null,
    failure !== null
      ? createElement(
          "p",
          { role: "alert", style: LOAD_PLACE },
          failure,
        )
      : null,
  );
  return createElement(Fragment, null, shown, folder.sheet);
}
