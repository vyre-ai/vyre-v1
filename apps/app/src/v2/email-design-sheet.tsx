// The email designer in the new design: the one builder the product already has, over the page that asked for it (Templates). data-v2old gives it the new look's colours and fonts.
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { SurfaceCtx } from "../../../../ui/src/v2/surface.ts";
import { AppsDataProvider } from "./editor/data.tsx";
import type { AppsData } from "./editor/data.tsx";
import { EmailDesigner } from "./editor/EmailDesigner.tsx";

type Designs = NonNullable<SurfaceCtx["emailDesigns"]>;

/** What the designer needs from the app around it; the shell's runtime fits. */
export type DesignHost = Pick<AppsData, "screens" | "call" | "clock"> & Required<Pick<AppsData, "me" | "connection">> & { assistant: { id: string } };

// the designer only ever opens another design: the other ways out of the old place are not drawn here
const nowhere = (): void => undefined;

function DesignerPage({ rt, first, theme, close }: { rt: DesignHost; first: string | undefined; theme: string; close(): void }): ReactElement {
  const [id, setId] = useState(first);
  const data = useMemo<AppsData>(
    () => ({
      assistantId: rt.assistant.id,
      me: rt.me,
      connection: rt.connection,
      screens: rt.screens,
      call: rt.call,
      clock: rt.clock,
      team: true,
      nav: { open: nowhere, create: nowhere, show: nowhere, joinTeam: nowhere, openTask: nowhere, openThread: nowhere, openEmailDesign: setId },
    }),
    [rt],
  );
  return createElement(
    "div",
    {
      className: "v2",
      "data-theme": theme,
      "data-v2old": "",
      "data-testid": "v2-email-designer",
      role: "dialog",
      "aria-label": "Email designer",
      style: { position: "fixed", inset: 0, zIndex: 1000, display: "flex", flexDirection: "column", background: "var(--win)", fontFamily: "var(--ui)" },
    },
    createElement(
      AppsDataProvider,
      { value: data, children: createElement(EmailDesigner, { key: id ?? "new", id, back: close, backTitle: "Back to Templates" }) },
    ),
  );
}

/** `place` changing (Back, or a press elsewhere) closes it. */
export function useEmailDesigns(rt: DesignHost | null, theme: string, place: string | undefined): { designs: Designs | undefined; sheet: ReactElement | null } {
  const [ask, setAsk] = useState<{ id: string | undefined; done(): void } | null>(null);
  const live = useRef(ask);
  live.current = ask;
  const close = (): void => {
    live.current?.done();
    setAsk(null);
  };
  useEffect(() => close(), [place]);
  const designs = useRef<Designs>({
    open: (id) => new Promise<void>((done) => setAsk({ id, done })),
  });
  return { designs: rt ? designs.current : undefined, sheet: rt && ask ? createElement(DesignerPage, { rt, first: ask.id, theme, close }) : null };
}
