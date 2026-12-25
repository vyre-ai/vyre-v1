// /v2 for a guest: the chats they were let into, and the same conversation screen everyone uses. No Home and no menu, so nothing on the page leads to a refusal.
import { createElement as h, useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactElement } from "react";
import { useShellRuntime } from "../shell/providers/runtime.tsx";
import { errorSentence } from "../errors/details.ts";
import { V2Surface, usePageTheme } from "./V2Surface.tsx";
import { useIsPhone } from "./PhoneRoute.tsx";
import { parseV2Path, placePath } from "./path.ts";
import { guestAt, readGuestRows, standing } from "./guest-rows.ts";
import type { GuestRow } from "./guest-rows.ts";

interface Win {
  location?: { pathname: string; search: string };
  history?: { pushState(state: unknown, title: string, url: string): void };
  addEventListener?(t: string, f: () => void): void;
  removeEventListener?(t: string, f: () => void): void;
}
const win = globalThis as unknown as Win;
const fromAddress = (): ReturnType<typeof guestAt> => guestAt(win.location?.pathname ?? "/v2");

const plain: CSSProperties = { border: 0, background: "none", font: "inherit", cursor: "pointer", textAlign: "left" };

export function GuestRoute({ onReady, onSignOut }: { onReady?: () => void; onSignOut?: () => void }): ReactElement {
  const rt = useShellRuntime();
  const phone = useIsPhone();
  const page = usePageTheme();
  const theme = parseV2Path("/v2", win.location?.search ?? "").theme ?? page;
  const [rows, setRows] = useState<GuestRow[] | null>(null);
  const [first, setFirst] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [at, setAt] = useState(fromAddress);
  const [styled, setStyled] = useState(false);
  // the list stands without any surface, so it brings the shared colours itself; a sheet that does not load still shows the page
  useEffect(() => {
    const done = (): void => setStyled(true);
    Promise.all([import("../../../../ui/src/v2/tokens.css"), import("../../../../ui/src/v2/guest.css")]).then(done, done);
  }, []);

  // each chat is a new room, so what was half written in one is kept here until the page goes
  const drafts = useRef(new Map<string, string>()).current;

  // one read at a time, and one more for what changed meanwhile: an old answer never lands on a newer one
  const reading = useRef({ now: false, again: false });
  const read = useCallback((): void => {
    const at = reading.current;
    if (at.now) return void (at.again = true);
    [at.now, at.again] = [true, false];
    readGuestRows((cap, input) => rt.call(cap, input)).then(
      (all) => (setRows(all), setFirst((was) => standing(all, was)), setFailed(null)),
      (e) => setFailed(errorSentence(e)),
    ).then(() => {
      at.now = false;
      if (at.again) read();
    });
  }, [rt]);
  useEffect(() => {
    read();
    return rt.changes?.subscribe(read);
  }, [read, rt]);
  useEffect(() => {
    const back = (): void => setAt(fromAddress());
    win.addEventListener?.("popstate", back);
    return () => win.removeEventListener?.("popstate", back);
  }, []);
  useEffect(() => {
    if (styled && (rows !== null || failed !== null)) onReady?.();
  }, [styled, rows, failed, onReady]);

  const go = (threadId: string | null): void => {
    win.history?.pushState({}, "", `${placePath(threadId ? `c/${encodeURIComponent(threadId)}` : "")}${win.location?.search ?? ""}`);
    setAt({ chat: threadId, notHere: false });
  };
  // a wide window is never empty beside the list: the first chat stands open, but never in answer to a link to something else
  const shown = at.chat ?? (phone || at.notHere ? null : first);

  const list = h(
    "nav",
    { "aria-label": "Shared with you", style: { display: "flex", flexDirection: "column", minHeight: 0, width: phone ? "100%" : 260, flex: "none", borderRight: phone ? 0 : "1px solid var(--line)" } },
    h("div", { style: { padding: "16px 16px 8px" } }, h("div", { style: { fontSize: 15, fontWeight: 600 } }, rt.space.name), h("div", { className: "quiet", style: { fontSize: 12.5 } }, "Shared with you")),
    h(
      "div",
      { style: { flex: 1, overflow: "auto", padding: "0 8px" } },
      failed !== null && rows === null
        ? h("div", { role: "alert", className: "quiet", style: { padding: 8, fontSize: 13 } }, failed, " ", h("button", { type: "button", onClick: read, style: { ...plain, textDecoration: "underline" } }, "Try again"))
        : rows?.length === 0
          ? h("div", { className: "quiet", style: { padding: 8, fontSize: 13 } }, "Nothing is shared with you.")
          : (rows ?? []).map((r) =>
              h(
                "button",
                {
                  key: r.threadId,
                  type: "button",
                  "aria-current": r.threadId === shown ? "page" : undefined,
                  onClick: () => go(r.threadId),
                  style: { ...plain, display: "flex", alignItems: "center", gap: 8, width: "100%", minHeight: phone ? 48 : 36, padding: "0 8px", borderRadius: 8, fontSize: phone ? 15 : 13.5, fontWeight: r.unread ? 600 : 400, background: r.threadId === shown ? "var(--hover)" : "none" },
                },
                h("span", { "aria-hidden": true, className: "quiet", style: { width: 14 } }, r.channel ? "#" : ""),
                h("span", { style: { flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, r.title),
              ),
            ),
    ),
    onSignOut ? h("button", { type: "button", className: "quiet", onClick: onSignOut, style: { ...plain, padding: 16, fontSize: 13 } }, "Sign out") : null,
  );

  const chat = shown || at.notHere
    ? h(
        "div",
        { style: { flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" } },
        phone ? h("button", { type: "button", className: "quiet", onClick: () => go(null), style: { ...plain, padding: "12px 16px", borderBottom: "1px solid var(--line)" } }, "Back") : null,
        h("div", { style: { position: "relative", flex: 1, minHeight: 0 } }, !shown ? h("p", { role: "alert", className: "quiet", style: { padding: "16px 20px", fontSize: 14 } }, "This is not here, or you may not see it.") : h(V2Surface, { key: shown, name: "room", id: `c:${shown}`, theme, drafts })),
      )
    : null;

  return h(
    "div",
    { className: "v2 v2-guest", "data-theme": theme },
    phone ? (chat ?? list) : h("div", { style: { display: "contents" } }, list, chat),
  );
}
