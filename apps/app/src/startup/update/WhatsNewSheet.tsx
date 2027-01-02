// "What's new in Vyre": one sheet, once per version, on the first open after an update; and again whenever the person asks for it in Settings, About Vyre. The lines are the release's own
// (whats-new.json, written for people at release time), and one Continue. Drawn in the 2.0 look (whats-new.css).
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { returnFocus } from "../../../../../ui/src/Dialog/sheet-keys.ts";
import { Overlay } from "../../../../../ui/src/Overlay/index.tsx";
import { useEscapeLayer } from "../../../../../ui/src/Overlay/escape.ts";
import { pageTheme } from "../../v2/page-theme.ts";
import { markSeen, whatsNewToShow } from "./model.ts";
import type { Store, WhatsNew } from "./model.ts";
import { loadWhatsNew, localStore } from "./store.ts";

export function WhatsNewSheet({ notes, onClose }: { notes: WhatsNew; onClose(): void }): ReactElement {
  const [styled, setStyled] = useState(false);
  const button = useRef<HTMLButtonElement | null>(null);
  useEscapeLayer(true, onClose);
  // the sheet opens before any 2.0 surface, so it brings the shared colours itself; a sheet that does not load still shows the words
  useEffect(() => {
    const done = (): void => setStyled(true);
    Promise.all([
      import("../../../../../ui/src/v2/tokens.css"),
      import("./whats-new.css"),
    ]).then(done, done);
  }, []);
  useEffect(() => {
    const doc = (globalThis as { document?: Parameters<typeof returnFocus>[0] }).document;
    return doc ? returnFocus(doc) : undefined;
  }, []);
  useEffect(() => {
    if (styled) button.current?.focus?.();
  }, [styled]);
  return (
    <Overlay>
      <div
        className="v2 v2-whatsnew"
        data-theme={pageTheme()}
        style={styled ? undefined : { visibility: "hidden" }}
        onClick={(e) => {
          if (e && e.target === e.currentTarget) onClose();
        }}
        // one thing to press, so Tab has nowhere else to go
        onKeyDown={(e) => {
          if (e.key === "Tab") e.preventDefault();
        }}
      >
        <div className="wn-card" role="dialog" aria-modal="true" aria-labelledby="whats-new-title" data-testid="whats-new">
          <h2 id="whats-new-title" data-testid="whats-new-title">
            What's new in Vyre
          </h2>
          <p className="wn-version" data-testid="whats-new-version">{`Version ${notes.version}`}</p>
          <ul data-testid="whats-new-lines">
            {notes.lines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
          <button ref={button} type="button" data-testid="whats-new-continue" onClick={onClose}>
            Continue
          </button>
        </div>
      </div>
    </Overlay>
  );
}

/** Shows the sheet on the first open after an update, once. Draws nothing otherwise. */
export function WhatsNewOnce(props: {
  store?: Store | null;
  load?: () => Promise<WhatsNew | null>;
}): ReactElement | null {
  const [store] = useState(() => (props.store === undefined ? localStore() : props.store));
  const [load] = useState(() => props.load ?? loadWhatsNew);
  const [show, setShow] = useState<WhatsNew | null>(null);
  useEffect(() => {
    let on = true;
    void load().then((n) => {
      if (on) setShow(whatsNewToShow(store, n));
    });
    return () => {
      on = false;
    };
  }, [store, load]);
  if (!show) return null;
  return (
    <WhatsNewSheet
      notes={show}
      onClose={() => {
        markSeen(store, show.version);
        setShow(null);
      }}
    />
  );
}
