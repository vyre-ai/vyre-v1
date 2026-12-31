// The phone's full pages (Forum, Settings and the rest) report what failed; this shows it on the page, as a window does on the computer.
import { createElement, useCallback, useRef, useState } from "react";
import type { ReactElement } from "react";
import { nextNotice } from "../../../../ui/src/v2/notice.ts";
import type { Notice } from "../../../../ui/src/v2/notice.ts";
import { ic } from "../../../../ui/src/v2/shell/util.ts";
import type { SurfaceAction } from "../../../../ui/src/v2/surface.ts";
import { useAppClock } from "./V2Surface.tsx";

/** `page` names the page on top, or null when none is. A line belongs to the page that reported it and goes with it. */
export function usePageNotice(page: string | null, onAction: (a: SurfaceAction) => void): { line: ReactElement | null; onAction: (a: SurfaceAction) => void } {
  const clock = useAppClock();
  const [held, setHeld] = useState<{ page: string; notice: Notice } | null>(null);
  const cur = useRef(held);
  cur.current = held;
  const put = useCallback((v: { page: string; notice: Notice } | null): void => {
    cur.current = v;
    setHeld(v);
  }, []);
  if (held && held.page !== page) put(null);

  const hear = useCallback(
    (a: SurfaceAction): void => {
      const had = cur.current && cur.current.page === page ? cur.current.notice : undefined;
      if (page && a.type === "failed") {
        const next = nextNotice(had, a, clock.now());
        if (next) put({ page, notice: next });
        return;
      }
      if (page && a.type === "sent") {
        if (had && had.what === String(a["what"] ?? "")) put(null);
        return;
      }
      onAction(a);
    },
    [page, onAction, clock, put],
  );

  const button = (label: string, icon: string, press: () => void): ReactElement =>
    createElement("button", { type: "button", className: "ib", "data-testid": `phone-notice-${icon}`, "aria-label": label, title: label, onClick: press, dangerouslySetInnerHTML: { __html: ic(icon) } });
  const n = held && held.page === page ? held.notice : null;
  const line = n
    ? createElement(
        "div",
        { className: "x7-notice", role: "status", "data-testid": "phone-notice" },
        createElement("span", null, n.sentence),
        createElement("span", { className: "sp" }),
        n.retry
          ? button("Try again", "reload", () => {
              put(null);
              n.retry?.();
            })
          : null,
        button("Dismiss", "close", () => put(null)),
      )
    : null;
  return { line, onAction: hear };
}
