// What the signed-in shell draws at /v2 in place of the v1 shell: the Space's runtime in context, then the route. Loaded only when the address is /v2.
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { ShellRuntimeProvider } from "../shell/providers/runtime.tsx";
import type { ShellRuntime } from "../shell/providers/runtime.tsx";
import { deviceZone } from "../../../../lib/zones.ts";
import { mark } from "../startup/marks.ts";
import { linkMessagesWith } from "../../../../ui/src/v2/message-link.ts";
import { linkOrigin, messageLink } from "../share/rows.ts";
import { onOpenHeld, takeOpen } from "../shell/reach/open-link.ts";
import { GuestRoute } from "./GuestRoute.tsx";
import { captureGithubReturn } from "../../../../ui/src/v2/settings/github-return.ts";
import { browserStore } from "../shell/session/stored.ts";
import { unsentBox } from "../shell/session/unsent-box.ts";
import { keepIn } from "../../../../ui/src/v2/outbox.ts";
import { keepFacesIn } from "../../../../ui/src/v2/faces/shapes.ts";
import { keepDraftsIn } from "../../../../ui/src/v2/kept-words.ts";
import { keepModelsIn } from "../../../../ui/src/v2/recent-models.ts";
import { keepFoldersIn } from "../../../../ui/src/v2/files/folder-memory.ts";
import { V2Route } from "./V2Route.tsx";
import { usePageTheme } from "./V2Surface.tsx";
import { mountComing, tellChanged } from "../../../../ui/src/v2/coming.ts";
import { forgetBack } from "./older.ts";
import { startDialing } from "./dialing.ts";
import type { PhoneDeviceLike } from "../../../../ui/src/Softphone/index.tsx";
import { keepTold } from "./old-chats.ts";
import { goOnBringing } from "../../../../ui/src/v2/welcome/bring.ts";
import { oldChats } from "./door/old-chats.ts";
import { takeClaimLook } from "./door/claim-theme.ts";
import { followComputerZone, zoneLine } from "../claim/zone.ts";
import { FindRoute } from "./FindRoute.tsx";
import { TalkHost } from "../shell/talk/TalkHost.tsx";
import { lazyPart } from "../../../../ui/src/Lazy/index.tsx";

const AddPhone = lazyPart(() => import("../places/settings/AddPhone.tsx").then((m) => ({ default: m.AddPhone })));

/** Lifts the app's opening screen (the same mark the v1 shell's first place sets). */
const lift = (): void => mark("app.usable");

export function V2Host({ runtime, onSignOut, onAddSpace, onSwitchSpace, callDevice }: { callDevice?: PhoneDeviceLike; runtime: ShellRuntime; onSignOut?: () => void; onAddSpace?: () => void; onSwitchSpace?: (id: string) => void }): ReactElement {
  useEffect(forgetBack, []);
  useEffect(() => takeClaimLook(runtime), [runtime.space.id, runtime.me.id]);
  // the quiet line about old chats coming in stands on the page, over whichever screen is open
  const page = usePageTheme();
  useEffect(() => {
    const body = (globalThis as { document?: Document }).document?.body;
    if (!body) return undefined;
    void import("../../../../ui/src/v2/coming.css");
    return mountComing(body, page);
  }, [page]);
  // the call card: Call a number opens it, and a call that comes in brings it up
  useEffect(() => {
    const doc = (globalThis as { document?: Document }).document;
    if (!doc?.body) return undefined;
    void import("../../../../ui/src/v2/dialer/dialer.css");
    const theme = (): string => doc.querySelector<HTMLElement>(".v2[data-theme]:not(.v2-dial):not(.v2-coming)")?.dataset["theme"] ?? "light";
    return startDialing(doc.body, theme, runtime, callDevice);
  }, [runtime.space.id, runtime.me.id, callDevice]);
  // old chats that were still coming in when the page or the app closed
  useEffect(() => {
    const finder = runtime.space.kind === "personal" ? oldChats(browserStore(), runtime.space.id, () => runtime.me.id) : null;
    if (finder) void goOnBringing(finder, (cap, input) => runtime.call(cap, input as Record<string, unknown>));
    // chats that came in while there was no license code go into their projects once there is one
    if (runtime.space.kind === "personal") void runtime.call("sessions.file_waiting", {}).catch((e: unknown) => globalThis.reportError?.(e));
  }, [runtime.space.id, runtime.me.id]);
  // what the server does for a person (a reminder at 9, what an agent says the time is) runs on their saved zone, so it follows the computer they are at
  useEffect(() => {
    const doc = (globalThis as { document?: { visibilityState?: string; addEventListener?(t: string, f: () => void): void; removeEventListener?(t: string, f: () => void): void } }).document;
    const call = async (cap: string, input: Record<string, unknown>): Promise<unknown> => runtime.call(cap, input);
    const look = (): void => {
      if (doc?.visibilityState === "hidden") return;
      const zone = deviceZone();
      void followComputerZone(call, browserStore(), `${runtime.space.id}:${runtime.me.id}`, zone, runtime.clock().now).then((moved) => {
        if (moved) zoneLine(call, moved.from, zone, tellChanged);
      });
    };
    look();
    // a computer that travelled with the window open is noticed when the person comes back to it
    doc?.addEventListener?.("visibilitychange", look);
    return () => {
      doc?.removeEventListener?.("visibilitychange", look);
      tellChanged(null);
    };
  }, [runtime.space.id, runtime.me.id]);
  const [addingPhone, setAddingPhone] = useState(false);
  // before any place is drawn: where this person's unsent words are kept
  useState(() => {
    captureGithubReturn(); // GitHub sign-in: the code in the address is read before the shell rewrites it
    keepIn(unsentBox(browserStore(), runtime.space.id, runtime.me.id));
    keepDraftsIn(unsentBox(browserStore(), runtime.space.id, runtime.me.id, "drafts"));
    keepFacesIn(unsentBox(browserStore(), runtime.space.id, runtime.me.id, "faces"));
    keepModelsIn(unsentBox(browserStore(), runtime.space.id, runtime.me.id, "models"));
    keepFoldersIn(unsentBox(browserStore(), runtime.space.id, runtime.me.id, "folders"));
  });
  useState(() => linkMessagesWith(messageLink));
  // a link held by the app (the desktop app's vyre://open) is opened by its address, which the front (front.ts) turns into its 2.0 place or its old page
  useEffect(() => {
    const open = (): void => {
      const item = takeOpen();
      if (!item) return;
      const tail = item.at ? `/${encodeURIComponent(item.at)}` : "";
      (globalThis as { location?: { assign(u: string): void } }).location?.assign(`/open/${item.kind}/${encodeURIComponent(item.id)}${tail}`);
    };
    open();
    return onOpenHeld(open);
  }, []);
  return (
    <ShellRuntimeProvider value={runtime}>
      {runtime.me.guest === true ? (
        <FindRoute onReady={lift}>
          <GuestRoute onReady={lift} {...(onSignOut ? { onSignOut } : {})} />
        </FindRoute>
      ) : (
        // every surface below can ask for a voice key (huddle, chat); the sheet opens over it
        <TalkHost rt={runtime} early={false}>
          <FindRoute onReady={lift}>
            <V2Route onReady={lift} {...(onSignOut ? { onSignOut } : {})} {...(onAddSpace ? { onAddSpace } : {})} {...(onSwitchSpace ? { onSwitchSpace } : {})} onAddPhone={() => setAddingPhone(true)} onOldChatsTold={() => keepTold(runtime, browserStore())} />
          </FindRoute>
          {addingPhone ? (
            <AddPhone
              call={runtime.call}
              address={linkOrigin() || ((globalThis as { location?: { origin?: string } }).location?.origin ?? "")}
              now={() => runtime.clock().now}
              onClose={() => setAddingPhone(false)}
            />
          ) : null}
        </TalkHost>
      )}
    </ShellRuntimeProvider>
  );
}
