// What the welcome pages (ui/src/v2/welcome) get from the app: the account, the sign-in, the recovery key, the photo, and the place where the person stopped. Nothing here keeps a password
// or a recovery key, and nothing here makes a check of its own: each one is the app's own flow, handed in.
import type { Claim, Env, Saved } from "../../../../../ui/src/v2/welcome/types.ts";
import type { Copy } from "../../../../../ui/src/v2/copy.ts";
import { isLoopbackUrl } from "../../../../../client/src/gateway/local-key.ts";
import { ClaimError } from "../../claim/claim.ts";
import { FAILURE_LINE } from "../../claim/logic.ts";
import type { ClaimFailure } from "../../claim/logic.ts";
import { makeRecoveryCode } from "../../join/recovery-code.ts";
import { chooseProfilePhoto } from "../../../../../ui/src/v2/settings/photo.ts";
import type { KeyValueStore } from "../../shell/session/stored.ts";

type Caller = (cap: string, input: unknown) => Promise<unknown>;

export interface WelcomeDeps {
  spaceId: string;
  address: string;
  store: (KeyValueStore & { removeItem(k: string): void }) | undefined;
  /** The token of this device's session at this Space, or null before there is one. */
  token(): string | null;
  /** `ended` is called when the server says this sign-in is over. */
  caller(token: string, ended: () => void): Caller;
  /** Drop this device's session at this Space. */
  forget(): void;
  /** Open the page again. */
  reload(): void;
  /** Make the account and keep its session. Rejects with a ClaimError when the Space said no or did not answer. */
  claim(c: Claim): Promise<void>;
  signIn(v: { username: string; password: string }): Promise<"ok" | "second_factor_required">;
  copy: Copy;
  /** Finds the old chats on this computer (old-chats.ts). Null in a browser. */
  chats: Env["chats"];
}

export const placeKey = (spaceId: string): string => `vyre.welcome.${spaceId}`;

/** A no that surely made nothing. A server error, a lost line or a missing answer is not one: the account may exist. */
function refusedFor(e: ClaimError): "taken" | "weak" | "used" | "refused" | undefined {
  if (e.failure === "taken" || e.failure === "weak" || e.failure === "used") return e.failure;
  const code = e.code ?? "";
  return code === "auth.expired" || code.startsWith("rate_limit") || code === "validation.bad_input" ? "refused" : undefined;
}

const plain = (line: string, failure?: string): Error => Object.assign(new Error(line), failure ? { failure } : {});

export function createWelcomeEnv(d: WelcomeDeps): Env {
  let over = false;
  const note = (): { facts?: { name?: unknown } } => {
    try {
      return (JSON.parse(d.store?.getItem(placeKey(d.spaceId)) ?? "null") as { facts?: { name?: unknown } } | null) ?? {};
    } catch {
      return {};
    }
  };
  const ended = (): void => {
    if (over) return;
    over = true;
    const name = note().facts?.name;
    d.store?.setItem(placeKey(d.spaceId), JSON.stringify({ at: "you", facts: { how: "have", name: typeof name === "string" ? name : "" } }));
    d.forget();
    d.reload();
  };
  const call = (): Caller | null => {
    const t = d.token();
    return t ? d.caller(t, ended) : null;
  };
  return {
    ownerLink: true,
    place: isLoopbackUrl(d.address) ? "this computer" : "my server",
    // the license page asks the server itself and passes itself over when none is owed
    needsLicense: true,
    call,
    saved: async () => {
      try {
        return JSON.parse(d.store?.getItem(placeKey(d.spaceId)) ?? "null") as unknown;
      } catch {
        return null; // a damaged note is no note: the person starts at the first page that still fits
      }
    },
    save: async (s: Saved) => {
      if (!over) d.store?.setItem(placeKey(d.spaceId), JSON.stringify(s)); // the page on its way out must not write over the way back
    },
    newRecoveryCode: makeRecoveryCode,
    claim: async (c) => {
      try {
        await d.claim(c);
      } catch (e) {
        // a link with another Space's number in it never works by trying again
        const wrong = e instanceof ClaimError && e.code === "validation.bad_input" && e.message.includes("different Space");
        const failure: ClaimFailure = wrong ? "invalid" : e instanceof ClaimError ? e.failure : "other";
        throw plain(FAILURE_LINE[failure], e instanceof ClaimError ? refusedFor(e) : undefined);
      }
    },
    signIn: async (v) => {
      if ((await d.signIn(v)) === "second_factor_required") throw plain("This account also asks for a code. Open your server's sign-in page.");
    },
    savePhoto: async (photo) => {
      const to = call();
      if (!to) throw plain("There is no account yet.");
      const bytes = new Uint8Array(await photo.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const mime = photo.type || "image/jpeg";
      const id = await chooseProfilePhoto({ call: to as never }, async () => ({ name: `photo.${mime.split("/")[1] ?? "jpg"}`, mime, size: bytes.length, base64: btoa(bin) }));
      await to("settings.set", { key: "profile.photo", value: id });
    },
    copy: d.copy,
    chats: d.chats,
  };
}

/** The claim link opens the welcome. `?welcome=0`, or `vyre.welcome` set to "0" on this device, gives the old claim page, which the browser walks still use. */
export function welcomeOn(search: string, store: KeyValueStore | undefined): boolean {
  return new URLSearchParams(search).get("welcome") !== "0" && store?.getItem("vyre.welcome") !== "0";
}

/** Whether a claim link opens the welcome here: a device with no session at this Space yet, or one that stopped half way through it. */
export function welcomeFits(spaceId: string, signedIn: boolean, store: KeyValueStore | undefined): boolean {
  if (!signedIn) return true;
  try {
    const at = (JSON.parse(store?.getItem(placeKey(spaceId)) ?? "null") as { at?: unknown } | null)?.at;
    return typeof at === "string" && at !== "home";
  } catch {
    return false; // a damaged note: go on into the Space, where everything the welcome does can be done too
  }
}
