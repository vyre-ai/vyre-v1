// Before 2.0 is drawn: a link whose place only the Space knows (found.ts) becomes that place. Any other address is drawn at once.
import { useCallback, useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { useShellRuntime } from "../shell/providers/runtime.tsx";
import { usePageTheme } from "./V2Surface.tsx";
import { findPlace, notFoundWords, toFind } from "./found.ts";
import { currentPathname } from "./path.ts";

interface Win {
  location?: { search: string };
  history?: { state: unknown; replaceState(state: unknown, title: string, url: string): void };
}

export function FindRoute({ onReady, children }: { onReady: () => void; children: ReactNode }): ReactElement {
  const rt = useShellRuntime();
  const [thing, setThing] = useState(() => toFind(currentPathname()));
  const [failed, setFailed] = useState<string | null>(null);
  const theme = usePageTheme();
  const find = useCallback((): (() => void) | undefined => {
    if (!thing) return undefined;
    let gone = false;
    setFailed(null);
    findPlace(thing, rt.call, rt.me.guest === true).then(
      (at) => {
        if (gone) return;
        const g = globalThis as Win;
        // in place of the link: Back never lands on it again
        g.history?.replaceState(g.history.state, "", `${at}${g.location?.search ?? ""}`);
        setThing(null);
      },
      (e: unknown) => {
        if (gone) return;
        setFailed(notFoundWords(e));
        onReady();
      },
    );
    return () => void (gone = true);
  }, [thing, rt, onReady]);
  useEffect(find, [find]);
  if (!thing) return <>{children}</>;
  return (
    <div className="v2" data-theme={theme} style={{ position: "absolute", inset: 0, padding: 28, fontSize: 14 }}>
      {failed !== null && (
        <p role="alert">
          {failed}{" "}
          <button type="button" onClick={() => void find()} style={{ border: 0, background: "none", font: "inherit", color: "inherit", cursor: "pointer", textDecoration: "underline" }}>
            Try again
          </button>
        </p>
      )}
    </div>
  );
}
