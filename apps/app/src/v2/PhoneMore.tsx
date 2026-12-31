// "More" in the bar over a desktop screen shown full window on a phone: the same button the phone's own screens carry (ui/src/v2/phone/more.ts).
import { createElement, useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { putMore } from "../../../../ui/src/v2/phone/more.ts";
import { useOptionalShellRuntime } from "../shell/providers/runtime.tsx";
import { createOlder } from "./older.ts";
import type { PhoneScreen } from "./phone-nav.ts";

export function PhoneMore(props: { screen: PhoneScreen; onOpen: (to: { kind: string; view?: string }) => void }): ReactElement {
  const rt = useOptionalShellRuntime();
  const ref = useRef<HTMLDivElement | null>(null);
  const { surface, id } = props.screen;
  const { onOpen } = props;
  // the full-window file screen is a file's window
  const kind = surface === "view" ? "file" : surface;
  useEffect(() => {
    const el = ref.current;
    if (!el || !rt) return undefined;
    putMore(el, { kind, surface: kind, ...(id ? { id } : {}) }, createOlder({ kind: rt.space.kind, permissions: rt.permissions, plain: rt.plainRole }), (to) => {
      // "settings:spend" is a kind and the view inside it
      const [at = "", view] = to.split(":");
      onOpen(view ? { kind: at, view } : { kind: at });
    });
    return () => el.replaceChildren();
  }, [rt, kind, id, onOpen]);
  return createElement("div", { ref, className: "x7-pmw", "data-testid": "phone-more", style: { position: "relative", display: "flex", alignItems: "center" } });
}
