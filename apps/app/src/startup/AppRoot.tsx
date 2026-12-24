// The production root, without a router. Every place is registered behind its dynamic loader before the first render; the session gate shows sign-in or the shell with the
// Space's real data, and the address follows the shell through window.history (UrlSync). On the web index.web.tsx mounts this directly; the static export renders it through
// expo-router (app/_layout.tsx), which only makes a page per route for deep links and the daemon.
import { holdOpen, parseOpenPath } from "../shell/reach/open-link.ts";
import { serviceSlugOfPath } from "../open-service/logic.ts";
import { Component, Suspense, useEffect, useState } from "react";
import { lazyPart } from "../../../../ui/src/Lazy/index.tsx";
import type { ReactElement, ReactNode } from "react";
import { States } from "../../../../ui/src/States/index.tsx";
import { claimToken } from "../claim/logic.ts";
import { RequestAccess, requestCodeOf } from "../join/RequestAccess.tsx";
import { isV2Path, markV2Entry, onV2Entry } from "../v2/path.ts";
import { keepsOld } from "../v2/front.ts";
import { SessionGate } from "../shell/session/SessionGate.tsx";
import { FirstFrame, Opening } from "../join/kit.tsx";
import { hydrationBaseUrl } from "../shell/session/hydration.ts";
import { UrlSync } from "../shell/session/UrlSync.tsx";
import type { ShellHub } from "../shell/spaces/hub.ts";
import { loadTwilioDevice } from "../shell/session/voice.ts";
import { registerShellPlaces } from "../shell/places.ts";
import { warmSignedIn } from "./warm.ts";
import { StartupUpdate } from "./update/StartupUpdate.tsx";
import { WhatsNewOnce } from "./update/WhatsNewSheet.tsx";

registerShellPlaces();

/** /claim/<token>: the first screen on a fresh install (ruling 71). Loaded only when that address is opened. */
const V2ClaimRoute = lazyPart(() => import("../v2/door/V2Claim.tsx").then((m) => ({ default: m.V2ClaimRoute })));
const OAuthRoute = lazyPart(() => import("../oauth/OAuthRoute.tsx").then((m) => ({ default: m.OAuthRoute })));
const AllowRoute = lazyPart(() => import("../oauth/AllowRoute.tsx").then((m) => ({ default: m.AllowRoute })));
const ConnectChromeRoute = lazyPart(() =>
  import("../chrome-connect/ConnectChromeRoute.tsx").then((m) => ({ default: m.ConnectChromeRoute })),
);
const OpenServiceRoute = lazyPart(() =>
  import("../open-service/OpenServiceRoute.tsx").then((m) => ({ default: m.OpenServiceRoute })),
);
const ClaimRoute = lazyPart(() => import("../claim/ClaimRoute.tsx").then((m) => ({ default: m.ClaimRoute })));

const currentPath = (): string => (globalThis as { location?: { pathname?: string } }).location?.pathname ?? "/";

/** Leave the claim address for Chats without a router: replace the history entry and read the path again. */
function replacePath(path: string): void {
  const h = (
    globalThis as { history?: { state: unknown; replaceState(state: unknown, title: string, url: string): void } }
  ).history;
  h?.replaceState(h.state, "", path);
}

/** The last net under the whole app: a crash outside any place (sign-in, the shell itself) is one themed page with a way to start over, never a blank window. */
export class RootBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  // the component stack names the screen that looped or threw (a production build gives only a React error number otherwise)
  override componentDidCatch(error: Error, info?: { componentStack?: string | null }): void {
    console.error(
      `vyre root crashed: ${error.message.slice(0, 160)} ${(info?.componentStack ?? "").replace(/\s+/g, " ").slice(0, 600)}`,
    );
  }
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <States
        kind="error"
        message="Vyre stopped working"
        cause="Something went wrong and this window could not carry on. Retry starts it again."
        retryable
        onRetry={() => (globalThis as { location?: { assign(url: string): void } }).location?.assign("/")}
      />
    );
  }
}

export function AppRoot(): ReactElement {
  return (
    <RootBoundary>
      <AppRoute />
      <FirstFrame />
    </RootBoundary>
  );
}

function AppRoute(): ReactElement {
  const [hub, setHub] = useState<ShellHub | null>(null);
  // The static export is one page per route and the daemon serves the root page for any address (a claim link included), so the first client render must be the page's own first frame;
  // the address decides what to draw only after mount (a hydration mismatch, React #418, otherwise).
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => {
    let p = currentPath();
    // /v2/join/<code>: the gate reads an invite at /join/<code>; the tab remembers it came in by /v2 so the join page and the shell after it are the 2.0 ones
    // the history entry keeps the mark, so a reload of the rewritten address is still a /v2 entry
    const loc = globalThis as {
      location?: { search: string; hash: string };
      history?: { state: { vyreV2?: boolean } | null; replaceState(d: unknown, u: string, url: string): void };
    };
    if (/^\/v2\/join\/./.test(p)) {
      markV2Entry();
      p = p.replace(/^\/v2/, "");
      loc.history?.replaceState({ vyreV2: true }, "", `${p}${loc.location?.search ?? ""}${loc.location?.hash ?? ""}`);
    } else if (/^\/join\//.test(p) && (loc.history?.state?.vyreV2 || !keepsOld(loc.location?.search ?? ""))) markV2Entry();
    setPath(p);
    warmSignedIn(p);
    // /open/site/<short name> is a service site's own address asking to be opened (open-service), not an item for the shell to hold
    const item = serviceSlugOfPath(p) === null ? parseOpenPath(p) : null;
    if (item) holdOpen(item);
  }, []);
  const token = path === null ? null : claimToken(path);
  const home = (): void => {
    const next = keepsOld("") ? "/chat" : "/v2";
    replacePath(next);
    setPath(next);
  };
  // /oauth/callback: where an app sends a person back after approving a connection; it finishes the sign-in as the signed-in person
  if (path === "/oauth/callback")
    return (
      <Suspense fallback={<Opening />}>
        <OAuthRoute />
      </Suspense>
    );
  // /oauth/allow: an app outside Vyre asked to join; the normal sign-in, then the one press
  if (path === "/oauth/allow")
    return (
      <Suspense fallback={<Opening />}>
        <AllowRoute />
      </Suspense>
    );
  // /open/site/<short name>: a service site (larkin-docs.vyre.run) sent a visit with no session of its own: the normal sign-in, then the code that opens it
  const serviceSlug = path === null ? null : serviceSlugOfPath(path);
  if (serviceSlug !== null)
    return (
      <Suspense fallback={<Opening />}>
        <OpenServiceRoute slug={serviceSlug} />
      </Suspense>
    );
  // /chrome/connect: Vyre for Chrome sent the person here to connect straight to this Space; the normal sign-in, then the one press
  if (path === "/chrome/connect")
    return (
      <Suspense fallback={<Opening />}>
        <ConnectChromeRoute />
      </Suspense>
    );
  // /join/request/<code>: someone with no account asks to join; nobody signs in here
  const asked = path === null ? null : requestCodeOf(path, window.location.hash);
  if (asked)
    return <RequestAccess code={asked} fingerprint={new URLSearchParams(window.location.hash.slice(1)).get("fp") ?? ""} />;
  // /v2/claim/<token>: the same claim, on the start surface
  const v2Token = path !== null && isV2Path(path) ? claimToken(path.replace(/^\/v2/, "")) : null;
  if (v2Token)
    return (
      <Suspense fallback={<Opening />}>
        <V2ClaimRoute token={v2Token} />
      </Suspense>
    );
  if (token) {
    return (
      <Suspense fallback={<Opening />}>
        <ClaimRoute token={token} onDone={home} onSignIn={home} />
      </Suspense>
    );
  }
  // On the desktop the app updates itself first, before the lock screen (startup/update); once someone is in, What's new shows once after an update, on every platform.
  return (
    <StartupUpdate>
      <SessionGate baseUrl={hydrationBaseUrl(path !== null)} onHub={setHub} voice={loadTwilioDevice} />
      {hub && !isV2Path(path ?? "/") && !onV2Entry() ? <UrlSync hub={hub} /> : null}
      {hub ? <WhatsNewOnce /> : null}
    </StartupUpdate>
  );
}
