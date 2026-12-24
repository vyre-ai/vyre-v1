// The owner claim as the web app runs it, in one place so the 1.0 claim page and the /v2 claim page do the same thing: the keys are made on this device from the password and a recovery code,
// identity.claim_owner creates the owner, the key goes to this computer's own node when the Space is on it, and the session the claim answered with is checked against the Space and kept.
import { holdKeyOnOwnNode } from "../../../../client/src/gateway/local-key.ts";
import { keepKey } from "../../../../client/src/gateway/key-keeper.ts";
import { loadCryptoKeys } from "../../../../client/src/crypto/load.ts";
import { createCapCaller } from "../shell/session/caps.ts";
import { openRealSession } from "../shell/session/session.ts";
import { writeStored } from "../shell/session/stored.ts";
import { deviceFor } from "../join/logic.ts";
import { rememberClaimed } from "../onboarding/doors.ts";
import { claimOwner } from "./claim.ts";
import { storeClaimedOwnerSession } from "./session.ts";
import { keepOwnZone } from "./zone.ts";

/** The key goes to this computer's node and is kept sealed on this device, so the next launch opens with no password. */
export const holdAndKeep = async (baseUrl: string, token: string, key: Uint8Array): Promise<boolean> => {
  const held = await holdKeyOnOwnNode(baseUrl, token, key);
  if (held) await keepKey(key, token);
  return held;
};

/** The session a claim answered with, checked against the Space it came from and kept. */
export async function finishClaim(baseUrl: string, spaceId: string, claimed: { token: string }, username: string): Promise<void> {
  const authenticated = createCapCaller({ baseUrl, token: () => claimed.token });
  await keepOwnZone(authenticated); // before the Space is first read: it settles on its owner's zone then
  await storeClaimedOwnerSession(
    { baseUrl, token: claimed.token, spaceId, username: username.trim().toLowerCase() },
    {
      open: () => openRealSession({ baseUrl, token: claimed.token }),
      getSpace: async () => {
        const current = ((await authenticated("spaces.get", {})) as { space: { id: string; fingerprint: string } }).space;
        return { id: current.id, marker: current.fingerprint };
      },
      persist: writeStored,
    },
  );
}

export interface PasswordClaim {
  token: string;
  spaceId: string;
  name: string;
  username: string;
  password: string;
  recoveryCode: string;
  /** a name typed for the Space, saved with the claim; a refusal does not undo the claim */
  spaceName?: string;
  deviceClass?: "web" | "desktop";
}

/** Claim the Space with a new account. */
/** Resolves with whether the name typed for the Space was saved (a refusal of the name does not undo the claim). */
export async function claimWithPassword(baseUrl: string, v: PasswordClaim): Promise<{ spaceNamed: boolean }> {
  const call = createCapCaller({ baseUrl, token: () => null });
  const { makeBundle, wipe } = await loadCryptoKeys();
  const claimed = await claimOwner(
    {
      call,
      makeBundle: (password, recoveryCode, id) => makeBundle(password, recoveryCode, { spaceId: id }),
      holdKey: (t, key) => holdAndKeep(baseUrl, t, key),
      wipe,
    },
    {
      token: v.token,
      spaceId: v.spaceId,
      name: v.name,
      username: v.username,
      password: v.password,
      recoveryCode: v.recoveryCode,
      ...deviceFor(v.deviceClass ?? "web"),
    },
  );
  await finishClaim(baseUrl, v.spaceId, claimed, v.username);
  const spaceNamed = v.spaceName
    ? await createCapCaller({ baseUrl, token: () => claimed.token })("spaces.update", { name: v.spaceName, logoFileId: null }).then(() => true, () => false)
    : true;
  rememberClaimed({ name: v.name, username: v.username, address: baseUrl });
  return { spaceNamed };
}
