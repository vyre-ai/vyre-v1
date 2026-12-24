// /oauth/allow: the Allow page where a person has no Vyre app and a Space serves the web app, or a person opened the link in one. Not signed in here: the normal sign-in, then this same page. The tab the client opened keeps waiting
// and collects the sign-in by itself, so this window only answers. The person types the number that tab shows, here as everywhere.
import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { createCapCaller } from "../shell/session/caps.ts";
import { SessionGate } from "../shell/session/SessionGate.tsx";
import { readStored, spaceAddress } from "../shell/session/stored.ts";
import { AllowScreen } from "./AllowScreen.tsx";

export function AllowRoute(): ReactElement {
  const baseUrl = spaceAddress();
  const [stored, setStored] = useState(() => (baseUrl ? readStored(undefined, baseUrl) : null));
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
  if (!stored || !call) return <SessionGate />;
  return (
    <AllowScreen
      call={call}
      me={stored.username ?? "you"}
      onDone={() => (globalThis as { location?: { assign(url: string): void } }).location?.assign("/")}
    />
  );
}
