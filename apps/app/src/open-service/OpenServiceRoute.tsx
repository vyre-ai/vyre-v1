// /open/site/<slug>: a service site's own short address (larkin-docs.vyre.run) sent a visit without a session of its own here. Not signed in: the normal sign-in, then this same page. Signed in: the
// one-time code that opens the service for this person is asked for (sites.artifact_open) and the browser goes back to the service with it. A site that is not there, or one the person may not open, says so
// and goes nowhere.
import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { States } from "../../../../ui/src/States/index.tsx";
import { Opening } from "../join/kit.tsx";
import { createCapCaller } from "../shell/session/caps.ts";
import { SessionGate } from "../shell/session/SessionGate.tsx";
import { readStored, spaceAddress } from "../shell/session/stored.ts";
import { nextOf, openService } from "./logic.ts";
import type { OpenResult } from "./logic.ts";

export function OpenServiceRoute({ slug }: { slug: string }): ReactElement {
  const baseUrl = spaceAddress();
  const [stored, setStored] = useState(() => (baseUrl ? readStored(undefined, baseUrl) : null));
  const [result, setResult] = useState<OpenResult | null>(null);
  useEffect(() => {
    if (stored || !baseUrl) return undefined;
    const t = setInterval(() => {
      const s = readStored(undefined, baseUrl);
      if (s) setStored(s);
    }, 500);
    return () => clearInterval(t);
  }, [stored, baseUrl]);
  const call = useMemo(
    () => (stored && baseUrl ? createCapCaller({ baseUrl, token: () => stored.token }) : null),
    [stored, baseUrl],
  );
  useEffect(() => {
    if (!call) return;
    let live = true;
    const search = (globalThis as { location?: { search?: string } }).location?.search ?? "";
    void openService(
      (cap, input) => Promise.resolve(call(cap as never, input as never)),
      slug,
      nextOf(search),
      `open-site-${slug}-${Date.now()}`,
    ).then((r) => {
      if (!live) return;
      setResult(r);
      if (r.kind === "go") (globalThis as { location?: { replace(url: string): void } }).location?.replace(r.url);
    });
    return () => {
      live = false;
    };
  }, [call, slug]);
  if (!stored || !call) return <SessionGate />;
  if (!result || result.kind === "go") return <Opening />;
  if (result.kind === "missing") return <States kind="empty" title="There is no such page here" icon="search" />;
  if (result.kind === "refused")
    return (
      <States
        kind="error"
        message="You do not have access to this page"
        cause="Ask the person who runs it to share it with you."
      />
    );
  return (
    <States
      kind="error"
      message="This page could not be opened"
      cause={result.message}
      retryable
      onRetry={() => (globalThis as { location?: { reload(): void } }).location?.reload()}
    />
  );
}
