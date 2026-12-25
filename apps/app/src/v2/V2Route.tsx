// /v2: the Vyre 2.0 surfaces over this Space. /v2 opens the shell surface (the phone surface in a narrow window) when one is registered, else a list of every registered surface; /v2/<name> opens that surface full window
// (?view= &id= &theme= &start=a,b), on the Space's real data, or its sample with ?data=sample. A way to look at and walk each surface while the real shell is built.
import { createElement, useCallback, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { registry } from "../../../../ui/src/v2/registry.ts";
import type { Registry } from "../../../../ui/src/v2/registry.ts";
import { V2Surface } from "./V2Surface.tsx";
import { keepGoal } from "./carried-goal.ts";
import { useCarriedGoal } from "./use-carried-goal.ts";
import type { SurfaceAction } from "../../../../ui/src/v2/surface.ts";
import { goHere, openSpace } from "./open-space.ts";
import { placeOf } from "../../../../ui/src/v2/shell/place.ts";
import type { SurfaceTarget } from "../../../../ui/src/v2/surface.ts";
import { parseV2Path, placePath } from "./path.ts";
import { RoutedPhone, useIsPhone } from "./PhoneRoute.tsx";

/** The list has nothing to wait for: it is ready when it is on the page. */
function ReadyWhenDrawn({ onReady }: { onReady?: (() => void) | undefined }): null {
  useEffect(() => onReady?.(), [onReady]);
  return null;
}

/** What the host does for any surface on its own: follow an open-space action, and sign out (the app forgets this device's keys and stored copies, not only the session). */
const hostActions =
  (
    onSignOut: (() => void) | undefined,
    onAddSpace: (() => void) | undefined,
    onSwitchSpace: ((id: string) => void) | undefined,
    onAddPhone: (() => void) | undefined,
  ) =>
  (a: SurfaceAction): void => {
    if (a.type === "signout") return onSignOut?.();
    if (a.type === "add-phone") return onAddPhone?.();
    if (a.type === "space-add") return onAddSpace?.();
    if (a.type === "keep-goal") return typeof a.goal === "string" ? keepGoal(a.goal) : undefined;
    if (a.type === "done") {
      if (typeof a.goal === "string") keepGoal(a.goal);
      return goHere("/v2");
    }
    openSpace(a, goHere, onSwitchSpace);
  };

/** A surface on its own has no shell to open things in, so it goes to the place's own address, where the shell opens it; Back returns. */
const openByAddress = (t: SurfaceTarget): void =>
  goHere(placePath(placeOf({ target: t } as Parameters<typeof placeOf>[0])));

interface Loc {
  location?: { pathname: string; search: string };
  history?: { pushState(state: unknown, title: string, url: string): void };
  addEventListener?(t: string, f: () => void): void;
  removeEventListener?(t: string, f: () => void): void;
}

/**
 * The shell with the browser's address: the shell says where it is (onAction history) and the address follows with pushState, so a copied link opens that place and Back and Forward walk
 * the places the shell showed. popstate sends the address's place back to the shell. A place the address gave is never pushed again.
 */
function RoutedShell(props: {
  reg: Registry;
  sample: boolean;
  theme: "light" | "dark" | null;
  onReady: (() => void) | undefined;
  first: string;
  onSignOut: (() => void) | undefined;
  onAddSpace: (() => void) | undefined;
  onAddPhone: (() => void) | undefined;
  onSwitchSpace: ((id: string) => void) | undefined;
  start: string[] | undefined;
}): ReactElement {
  const [place, setPlace] = useState(props.first);
  const draft = useCarriedGoal();
  // what the address asked to open at, read once
  const [start] = useState(props.start);
  useEffect(() => {
    const g = globalThis as Loc;
    const back = (): void => {
      if (g.location) setPlace(parseV2Path(g.location.pathname, g.location.search).place ?? "");
    };
    g.addEventListener?.("popstate", back);
    return () => g.removeEventListener?.("popstate", back);
  }, []);
  const onAction = useCallback(
    (a: SurfaceAction): void => {
      if (a.type === "signout") return props.onSignOut?.();
      if (a.type === "add-phone") return props.onAddPhone?.();
      if (a.type === "space-add") return props.onAddSpace?.();
      if (openSpace(a, goHere, props.onSwitchSpace)) return;
      if (a.type !== "history" || typeof a.place !== "string") return;
      const g = globalThis as Loc;
      const path = placePath(a.place);
      if (g.location && g.location.pathname !== path) g.history?.pushState({}, "", `${path}${g.location.search}`);
      setPlace(a.place);
    },
    [props.onSignOut, props.onAddSpace, props.onSwitchSpace, props.onAddPhone],
  );
  return createElement(V2Surface, {
    name: "shell",
    registry: props.reg,
    sample: props.sample,
    place,
    draft,
    onAction,
    ...(start ? { start } : {}),
    ...(props.onReady ? { onReady: props.onReady } : {}),
    ...(props.theme ? { theme: props.theme } : {}),
  });
}

export function V2Route({
  registry: reg = registry,
  onReady,
  onSignOut,
  onAddSpace,
  onSwitchSpace,
  onAddPhone,
}: {
  registry?: Registry;
  onReady?: () => void;
  onSignOut?: () => void;
  onAddSpace?: () => void;
  onSwitchSpace?: (id: string) => void;
  onAddPhone?: () => void;
} = {}): ReactElement {
  const hostAction = hostActions(onSignOut, onAddSpace, onSwitchSpace, onAddPhone);
  const phone = useIsPhone();
  const loc = (globalThis as { location?: { pathname: string; search: string } }).location ?? {
    pathname: "/v2",
    search: "",
  };
  const route = parseV2Path(loc.pathname, loc.search);
  const name = route.name ?? (reg.has("shell") ? "shell" : null);
  if (name === "shell" && !route.view && !route.id)
    return createElement(phone && reg.has("phone") ? RoutedPhone : RoutedShell, {
      onAction: hostAction,
      reg,
      sample: route.sample,
      theme: route.theme,
      onReady,
      onSignOut,
      onAddSpace,
      onSwitchSpace,
      onAddPhone,
      first: route.place ?? "",
      start: route.start,
    });
  if (name !== null) {
    return createElement(V2Surface, {
      name,
      onAction: hostAction,
      onOpen: openByAddress,
      registry: reg,
      sample: route.sample,
      ...(onReady ? { onReady } : {}),
      ...(route.view ? { view: route.view } : {}),
      ...(route.id ? { id: route.id } : {}),
      ...(route.theme ? { theme: route.theme } : {}),
      ...(route.start ? { start: route.start } : {}),
    });
  }
  return createElement(
    "div",
    {
      className: "v2",
      "data-theme": route.theme ?? "light",
      style: { position: "absolute", inset: 0, overflow: "auto", padding: 28 },
    },
    createElement(ReadyWhenDrawn, { onReady }),
    createElement("h1", { style: { fontSize: 17, fontWeight: 600, margin: "0 0 12px" } }, "Vyre 2.0 surfaces"),
    reg.entries().length === 0
      ? createElement("p", { style: { color: "var(--ink-3)" } }, "No surface is registered yet.")
      : createElement(
          "ul",
          { style: { listStyle: "none", margin: 0, padding: 0 } },
          ...reg.entries().map((e) =>
            createElement(
              "li",
              {
                key: e.name,
                style: {
                  height: 48,
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  borderBottom: "1px solid var(--line)",
                },
              },
              createElement(
                "a",
                { href: `/v2/${e.name}`, style: { color: "var(--ink)", fontWeight: 600, textDecoration: "none" } },
                e.title,
              ),
              createElement(
                "a",
                { href: `/v2/${e.name}?data=sample`, style: { color: "var(--ink-3)", fontSize: 13 } },
                "sample data",
              ),
            ),
          ),
        ),
  );
}
