// /v2/claim/<token>: the owner's claim of a new Space, on the start surface (view "claim"). The link, the Space and the claim are the same as /claim/<token> in the 1.0 app (claim/claim-web.ts);
// this page asks for the name, the username and the password, makes the recovery code, shows it once, and goes on to /v2 signed in.
import { createElement, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { createCopy } from "../../../../../ui/src/v2/copy.ts";
import { createDoorProvider } from "./door-provider.ts";
import { ClaimError } from "../../claim/claim.ts";
import { claimWithPassword } from "../../claim/claim-web.ts";
import { createCapCaller } from "../../shell/session/caps.ts";
import { openRealSession } from "../../shell/session/session.ts";
import { passwordSignIn } from "../../shell/session/SessionGate.tsx";
import { FAILURE_LINE, fingerprintOf, spaceIdOf, spaceNameOf } from "../../claim/logic.ts";
import { makeRecoveryCode } from "../../join/JoinFlow.tsx";
import { browserStore, clearStored, readStoredSpace, spaceAddress } from "../../shell/session/stored.ts";
import { V2Surface } from "../V2Surface.tsx";
import { chooseClaimTheme } from "./claim-theme.ts";
import { oldChats } from "./old-chats.ts";
import { createWelcomeEnv, welcomeFits, welcomeOn } from "./welcome-env.ts";

const go = (path: string): void => (globalThis as { location?: { assign(u: string): void } }).location?.assign(path);

const copyText = createCopy();

export function V2ClaimRoute({ token }: { token: string }): ReactElement | null {
  const baseUrl = spaceAddress();
  const hash = (globalThis as { location?: { hash?: string } }).location?.hash ?? "";
  const spaceId = spaceIdOf(hash);
  // read once: the claim stores its own session just before it finishes, and that must not turn this page into "already used"
  const [spent] = useState(() => !!spaceId && readStoredSpace(spaceId) !== null);
  const [welcome] = useState(() => {
    const search = (globalThis as { location?: { search?: string } }).location?.search ?? "";
    const store = browserStore();
    if (!baseUrl || !spaceId || !welcomeOn(search, store) || !welcomeFits(spaceId, spent, store)) return undefined;
    return createWelcomeEnv({
      spaceId,
      address: baseUrl,
      store: store as Parameters<typeof createWelcomeEnv>[0]["store"],
      token: () => readStoredSpace(spaceId)?.token ?? null,
      caller: (t, ended) => createCapCaller({ baseUrl, token: () => t, onUnauthenticated: ended }),
      forget: () => clearStored(browserStore(), baseUrl),
      reload: () => (globalThis as { location?: { reload(): void } }).location?.reload(),
      claim: async (c) => {
        // "just me" types no name, and a server that has none (the link carries none) would stay "your Space": it is called after the person
        const spaceName = c.spaceName ?? (spaceNameOf(hash) ? undefined : `${c.name.trim().split(/\s+/)[0]}'s Space`);
        await claimWithPassword(baseUrl, { token, spaceId, ...c, ...(spaceName ? { spaceName } : {}) });
      },
      signIn: async (v) => (await passwordSignIn(baseUrl, openRealSession, v)).status,
      copy: copyText,
      // the account is made on these pages, so who the person is comes from the session it left
      chats: oldChats(store, spaceId, () => readStoredSpace(spaceId)?.personId),
    });
  });
  const provider = useMemo(
    () => () =>
      createDoorProvider({
        options: async () => {
          const code = fingerprintOf(hash);
          return { name: spaceNameOf(hash) ?? "", ...(code ? { code } : {}) };
        },
        claim: async (v) => {
          if (!baseUrl || !spaceId) throw new ClaimError("invalid", FAILURE_LINE.invalid);
          const recoveryCode = makeRecoveryCode();
          await claimWithPassword(baseUrl, { token, spaceId, name: v.name, username: v.username, password: v.password, recoveryCode, ...(v.spaceName ? { spaceName: v.spaceName } : {}) });
          return { recoveryCode };
        },
        // setup goes on: the start screen asks for the license code first, when this Space needs one
        claimDone: () => go("/v2/start"),
        copy: copyText,
        say: (e) => (e instanceof ClaimError ? FAILURE_LINE[e.failure] : e instanceof Error && e.message ? e.message : FAILURE_LINE.other),
      }),
    [baseUrl, spaceId, token, hash],
  );
  if (!baseUrl) return null;
  if (welcome) return createElement(V2Surface, { name: "welcome", provider, welcome, onAction: (a) => {
    if (a.type === "welcome-done") go("/v2");
    else if (a.type === "theme" && (a.theme === "light" || a.theme === "dark")) chooseClaimTheme(spaceId!, a.theme);
  }, onOpen: () => undefined });
  // a link for a Space this device is already in, or one with no Space id, is not a claim: go to the door
  if (spent || !spaceId) {
    go("/v2");
    return null;
  }
  return createElement(V2Surface, { name: "start", view: "claim", provider, onAction: () => undefined, onOpen: () => undefined });
}
