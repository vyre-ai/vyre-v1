// /v2/claim/<token>: the owner's claim of a new Space, on the start surface (view "claim"). The link, the Space and the claim are the same as /claim/<token> in the 1.0 app (claim/claim-web.ts);
// this page asks for the name, the username and the password, makes the recovery code, shows it once, and goes on to /v2 signed in.
import { createElement, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { createDoorProvider } from "./door-provider.ts";
import { ClaimError } from "../../claim/claim.ts";
import { claimWithPassword } from "../../claim/claim-web.ts";
import { FAILURE_LINE, fingerprintOf, spaceIdOf, spaceNameOf } from "../../claim/logic.ts";
import { makeRecoveryCode } from "../../join/JoinFlow.tsx";
import { readStoredSpace, spaceAddress } from "../../shell/session/stored.ts";
import { V2Surface } from "../V2Surface.tsx";

const go = (path: string): void => (globalThis as { location?: { assign(u: string): void } }).location?.assign(path);

export function V2ClaimRoute({ token }: { token: string }): ReactElement | null {
  const baseUrl = spaceAddress();
  const hash = (globalThis as { location?: { hash?: string } }).location?.hash ?? "";
  const spaceId = spaceIdOf(hash);
  // read once: the claim stores its own session just before it finishes, and that must not turn this page into "already used"
  const [spent] = useState(() => !!spaceId && readStoredSpace(spaceId) !== null);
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
        copy: async (text) => {
          await (globalThis as { navigator?: { clipboard?: { writeText(t: string): Promise<void> } } }).navigator?.clipboard?.writeText(text);
        },
        say: (e) => (e instanceof ClaimError ? FAILURE_LINE[e.failure] : e instanceof Error && e.message ? e.message : FAILURE_LINE.other),
      }),
    [baseUrl, spaceId, token, hash],
  );
  if (!baseUrl) return null;
  // a link for a Space this device is already in, or one with no Space id, is not a claim: go to the door
  if (spent || !spaceId) {
    go("/v2");
    return null;
  }
  return createElement(V2Surface, { name: "start", view: "claim", provider, onAction: () => undefined, onOpen: () => undefined });
}
