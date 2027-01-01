// /v2 in a narrow window: the phone surface, and the history that moves between its screens. Every press pushes an entry, so the phone's own Back and the browser's Back are the same thing.
import { createElement, useCallback, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { Registry } from "../../../../ui/src/v2/registry.ts";
import type { SurfaceAction, SurfaceTarget } from "../../../../ui/src/v2/surface.ts";
import { V2Surface, usePageTheme } from "./V2Surface.tsx";
import { useCarriedGoal } from "./use-carried-goal.ts";
import { placePath } from "./path.ts";
import { PHONE_HOME, PHONE_QUERY, barTitle, phoneTarget, placeOfScreen, screenFrom, screenOfPlace } from "./phone-nav.ts";
import { PhoneMore } from "./PhoneMore.tsx";
import { usePageNotice } from "./PhoneNotice.tsx";
import type { PhoneScreen } from "./phone-nav.ts";

interface Win {
  location?: { pathname: string; search: string };
  history?: {
    state: unknown;
    pushState(state: unknown, title: string, url: string): void;
    replaceState(state: unknown, title: string, url: string): void;
    back(): void;
  };
  matchMedia?: (q: string) => {
    matches: boolean;
    addEventListener?(t: "change", f: () => void): void;
    removeEventListener?(t: "change", f: () => void): void;
  };
  addEventListener?(t: string, f: () => void): void;
  removeEventListener?(t: string, f: () => void): void;
}

const win = (): Win => globalThis as unknown as Win;

/** True while the window is as narrow as a phone; follows a resize or a turn of the device. */
export function useIsPhone(): boolean {
  const read = (): boolean => win().matchMedia?.(PHONE_QUERY).matches === true;
  const [phone, setPhone] = useState(read);
  useEffect(() => {
    const m = win().matchMedia?.(PHONE_QUERY);
    const on = (): void => setPhone(read());
    m?.addEventListener?.("change", on);
    return () => m?.removeEventListener?.("change", on);
  }, []);
  return phone;
}

interface Entry {
  screen: PhoneScreen;
  depth: number;
}

const entryOf = (state: unknown): Entry | null => {
  const e = (state as { vyrePhone?: Entry } | null)?.vyrePhone;
  return e?.screen ? e : null;
};

export function RoutedPhone(props: {
  reg: Registry;
  theme: "light" | "dark" | null;
  onReady: (() => void) | undefined;
  first: string;
  onAction: (a: SurfaceAction) => void;
  start: string[] | undefined;
}): ReactElement {
  const [start] = useState(props.start);
  const page = usePageTheme();
  const [at, setAt] = useState<Entry>(
    () => entryOf(win().history?.state) ?? { screen: screenFrom(win().location?.search ?? "") ?? screenOfPlace(props.first), depth: 0 },
  );
  // the last screen of the phone itself stays mounted and drawn under a desktop surface
  const [under, setUnder] = useState<PhoneScreen>(at.screen.surface === "phone" ? at.screen : PHONE_HOME);
  const cur = useRef(at);
  const carried = useCarriedGoal();
  // what a page over the phone asked for: it waits in the chat box, and the person sends it
  const [wanted, setWanted] = useState<string>();
  const draft = wanted ?? carried;
  const show = useCallback((e: Entry): void => {
    cur.current = e;
    setAt(e);
    if (e.screen.surface !== "phone") setWanted(undefined);
    if (e.screen.surface === "phone") setUnder(e.screen);
  }, []);

  useEffect(() => {
    const w = win();
    const pop = (): void => {
      const place = (w.location?.pathname ?? "").replace(/^\/v2\/?/, "");
      show(entryOf(w.history?.state) ?? { screen: screenOfPlace(place), depth: 0 });
      // a chat still being found would stay drawn underneath: it could swap itself in later, and would not start again
      if (cur.current.screen.surface !== "phone") setUnder((u) => (u.view === "talk" ? PHONE_HOME : u));
    };
    w.addEventListener?.("popstate", pop);
    return () => w.removeEventListener?.("popstate", pop);
  }, [show]);

  const go = useCallback(
    (screen: PhoneScreen, depth: number, swap = false): void => {
      const w = win();
      const now = cur.current.screen;
      // the same row pressed twice goes there once
      if (!swap && screen.surface === now.surface && screen.view === now.view && screen.id === now.id) return;
      const place = placeOfScreen(screen);
      const path = place === null ? (w.location?.pathname ?? "/v2") : placePath(place);
      const e = { screen, depth };
      const url = `${path}${w.location?.search ?? ""}`;
      // an open sheet holds a step of its own (ui/src/v2/layers.ts): the screen it leads to takes that step's place, or Back would stop on it twice
      const onSheet = !!(w.history?.state as { v2layer?: number } | null)?.v2layer;
      if (swap || onSheet) w.history?.replaceState({ vyrePhone: e }, "", url);
      else w.history?.pushState({ vyrePhone: e }, "", url);
      show(e);
    },
    [show],
  );
  const back = useCallback((): void => {
    // an address opened straight on a screen has nothing behind it: Home takes its place, so the phone's Back does not return to it
    if (cur.current.depth > 0) win().history?.back();
    else go(PHONE_HOME, 0, true);
  }, [go]);
  const open = useCallback(
    (t: SurfaceTarget): void => {
      // not a screen of the phone: the app has its own Add a space screen
      if (t.kind === "space" && t.view === "new") return props.onAction({ type: "space-add" });
      const to = phoneTarget(t);
      if (to === "back") return back();
      if (!to) return;
      const from = cur.current;
      // Back from a chat opened on the Team page returns to the one you were looking at, not to the list
      if (from.screen.surface === "team" && (t.kind === "agent" || t.kind === "person") && t.id) {
        win().history?.replaceState({ vyrePhone: { ...from, screen: { ...from.screen, id: t.id } } }, "", `${win().location?.pathname ?? "/v2"}${win().location?.search ?? ""}`);
      }
      go(to, from.depth + (t.swap ? 0 : 1), t.swap === true);
    },
    [back, go, props.onAction],
  );

  const over = at.screen.surface === "phone" ? null : at.screen;
  const title = over ? barTitle(over) : "";
  const notice = usePageNotice(over?.surface ?? null, props.onAction);
  const shared = {
    registry: props.reg,
    ...(props.theme ? { theme: props.theme } : {}),
  };
  return createElement(
    "div",
    { style: { position: "absolute", inset: 0 } },
    // A sheet of the phone (your account) stays open under a page it opened, so Back returns to it. Under a page it is stacked below, or it would be drawn on top of
    // the page it opened, and it is inert, or the first press on the page would count as a press outside that sheet (ui/src/v2/layers.ts) and close things.
    createElement("div", { "data-testid": "phone-under", inert: !!over, style: { position: "absolute", inset: 0, ...(over ? { isolation: "isolate", zIndex: 0 } : {}) } },
    createElement(V2Surface, {
      ...shared,
      name: "phone",
      view: under.view,
      id: under.id,
      draft,
      onOpen: open,
      onAction: props.onAction,
      ...(props.onReady ? { onReady: props.onReady } : {}),
    })),
    over
      ? createElement(
          "div",
          {
            className: "v2",
            "data-theme": props.theme ?? page,
            "data-testid": "phone-over",
            style: { position: "absolute", inset: 0, zIndex: 10, display: "flex", flexDirection: "column", background: "var(--main)" },
          },
          createElement(
            "div",
            { style: { display: "flex", justifyContent: "space-between", position: "relative", zIndex: 1, paddingRight: 12 } },
            createElement(
              "button",
              {
                type: "button",
                "data-testid": "phone-over-back",
                "aria-label": "Back",
                title: "Back",
                onClick: back,
                // the round back button of the phone's own pages (ui/src/v2/phone: .rbtn and I.back)
                style: {
                  width: 44,
                  height: 44,
                  margin: "2px 0 0 12px",
                  padding: 0,
                  flex: "none",
                  display: "grid",
                  placeItems: "center",
                  borderRadius: "50%",
                  border: ".5px solid var(--edge2)",
                  background: "var(--raised)",
                  color: "var(--ink)",
                  cursor: "pointer",
                },
              },
              createElement(
                "svg",
                { width: 20, height: 20, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
                createElement("path", { d: "M12 4.5L6.5 10l5.5 5.5" }),
              ),
            ),
            // centred on the page, not between the buttons: they are not equally wide
            title
              ? createElement("b", { "data-testid": "phone-over-title", style: { position: "absolute", left: 68, right: 68, top: 2, lineHeight: "44px", textAlign: "center", fontSize: 17, fontWeight: 600, pointerEvents: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, title)
              : null,
            createElement(PhoneMore, { screen: over, onOpen: open }),
          ),
          notice.line,
          createElement(
            "div",
            { style: { position: "relative", flex: 1, minHeight: 0 } },
            createElement(V2Surface, {
              ...shared,
              // a page of its own each: one surface's classes would otherwise style the next
              key: over.surface,
              name: over.surface,
              // the phone has no box of its own around these pages: each shows its own
              ownBox: true,
              ...(over.view ? { view: over.view } : {}),
              // the tables page is told the empty name too: that is how Back returns to its list
              ...(over.id || over.surface === "data" ? { id: over.id } : {}),
              // only the screen the address opened at, not one gone back to later
              ...(start && at.depth === 0 && over.surface === "settings" ? { start } : {}),
              onOpen: open,
              onAction: notice.onAction,
              onAsk: (text) => {
                setWanted(text);
                go(PHONE_HOME, cur.current.depth + 1);
              },
            }),
          ),
        )
      : null,
  );
}
