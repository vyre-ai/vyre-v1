// Mounts Report a problem in the signed-in shell: one controller over this session's capability caller, the sheet, and the hooks (the menu's last item, Cmd-Shift-/, and the
// "Report a problem" button on an error panel, which raises "vyre:report-problem" with the failed action's trace id).
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { CapCall } from "../session/caps.ts";
import { ReportController } from "./controller.ts";
import type { Policy, ReportDeps } from "./controller.ts";
import { ReportSheet } from "./ReportSheet.tsx";
import { installReport } from "./install.ts";
import { createMemoryOutbox } from "./outbox.ts";
import { captures } from "./ring.ts";
import { PLACE_NAMES } from "./sample.ts";

const keyOf = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `k_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
};
const deviceLine = (): string => {
  const n = (globalThis as { navigator?: { platform?: string; userAgent?: string } }).navigator;
  return `${n?.platform ?? "device"} · ${(n?.userAgent ?? "").match(/(Chrome|Safari|Firefox)\/[\d.]+/)?.[0] ?? "app"}`.slice(
    0,
    80,
  );
};

/**
 * `call` is null while the session is not open (the Space could not be reached): the sheet still opens from an error panel, and a report is queued until the session is back.
 * The controller is made once, so a queued report survives the session opening.
 */
/** The rule for this person, read the way the server reads it: the Space's setting, and their own "Send problem reports to Vyre" switch. Both are
    settings anyone signed in may read, so a member is told the same thing as an admin. */
async function appliesTo(call: CapCall): Promise<Policy> {
  const value = async (key: string): Promise<unknown> =>
    ((await call("settings.get", { key })) as { row?: { value?: unknown } }).row?.value;
  const space = await value("reports.vyre");
  if (space === "off" || space === "ask") return space;
  return (await value("reports.send")) === false ? "ask" : "on";
}

export function ReportHost({
  call,
  place,
}: {
  call: CapCall | null;
  place: string;
}): ReactElement | null {
  const callRef = useRef(call);
  callRef.current = call;
  const placeRef = useRef(place);
  placeRef.current = place;
  const [online, setOnline] = useState(true);
  const policy = useRef<Policy>("on");
  const controller = useMemo(() => {
    const deps: ReportDeps = {
      snapshot: () => captures.snapshot(),
      versions: () => ({ app: "web", server: "space", device: deviceLine() }),
      online: () =>
        callRef.current !== null && (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine !== false,
      policy: () => policy.current,
      loadPolicy: async () => {
        const c = callRef.current;
        if (c) policy.current = await appliesTo(c);
        return policy.current;
      },
      submit: async (input) => {
        const c = callRef.current;
        if (!c) throw new Error("not connected");
        return (await c("reports.submit", input)) as { reportId: string; taskId: string; sentToVyre: boolean };
      },
      sendToVyre: async (reportId) => {
        const c = callRef.current;
        if (!c) throw new Error("not connected");
        const out = (await c("reports.send_to_vyre", { reportId, idempotencyKey: keyOf() })) as {
          issueNumber?: number;
          stored?: boolean;
        };
        const stored = out.stored === true;
        return out.issueNumber === undefined ? { stored } : { issueNumber: out.issueNumber, stored };
      },
      placeName: (p) => PLACE_NAMES[p] ?? p,
      outbox: createMemoryOutbox(),
    };
    return new ReportController(deps);
  }, []);
  // The session opened, or the connection came back: what was queued while there was no session goes now, oldest first (it was queued, never sent, and nothing else ever sent it).
  useEffect(() => {
    if (call) void controller.reconnect();
  }, [call, controller]);
  useEffect(
    () =>
      installReport(controller, {
        currentPlace: () => placeRef.current,
        platform: /mac/i.test((globalThis as { navigator?: { platform?: string } }).navigator?.platform ?? "")
          ? "mac"
          : "other",
      }),
    [controller],
  );
  useEffect(() => {
    const g = globalThis as {
      addEventListener?: (t: string, f: () => void) => void;
      removeEventListener?: (t: string, f: () => void) => void;
    };
    const up = (): void => {
        setOnline(true);
        if (callRef.current) void controller.reconnect();
      },
      down = (): void => setOnline(false);
    g.addEventListener?.("online", up);
    g.addEventListener?.("offline", down);
    return () => {
      g.removeEventListener?.("online", up);
      g.removeEventListener?.("offline", down);
    };
  }, [controller]);
  return <ReportSheet controller={controller} online={online && call !== null} />;
}
