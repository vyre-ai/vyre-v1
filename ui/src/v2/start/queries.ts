// Every piece of data the Start surface reads and every action it takes, as typed names (surface contract, BUILD-2.0-SURFACE-LANES.md).
// Views: `first` (the first minute), `join` (an invited person's room), `door` (signed out, signing in, an invite, a new device, what goes wrong).
import type { StartLoad } from "./sample.ts";
import type { LicenseStatus, Who } from "./parts-license.ts";

export interface Accounts { providers?: { name?: string; itemName?: string | null }[] }

export type Queries = {
  /** What the screens draw from: example goals, the team, the apps a goal needs, the limits, a folder, a shared kit, an invite's messages, who is signing in. */
  "start.load": { in: void; out: StartLoad };
  /** The license step: what license this Space has, and who is setting it up. No answer: the step is not shown. */
  "start.license": { in: void; out: LicenseStatus };
  "start.whoami": { in: void; out: Who };
  /** The AI accounts already connected, so none is asked for twice. */
  "start.accounts": { in: void; out: Accounts };
};

/** The way a person got in, as the screen says it. */
export type Via = "passkey" | "Google" | "Apple" | "Microsoft" | "link" | "approval";

export type StartAction =
  // told to the shell, and to the door
  | { type: "state"; id: string }
  | { type: "say"; text: string; to?: string }
  | { type: "who"; provider: string }
  | { type: "ai"; choice: string }
  | { type: "goal" | "folder" | "start" | "space" | "invite" | "invite-link" | "home" | "phone" | "history" | "history-project" | "history-skip" | "install" | "kit-skip" | "recover" | "chrome" | "limit" | "go" | "done" }
  | { type: "connect" | "skip"; app: string }
  | { type: "door"; s: string }
  | { type: "in"; who: string; via: Via; space: "own" | "northwind" }
  | { type: "ask-invite"; who: string };

export type Actions = {
  [K in StartAction as `start.${K["type"]}`]: { in: K; out: void };
} & {
  /** Sign in by this way. The credential is made and checked by the app's own sign-in (passkey prompt, provider page); the surface sends no secret. */
  "start.sign-in": { in: { via: string; who: string; space: string }; out: void };
  /** Email a one-time link to this address. */
  "start.send-link": { in: { to: string; space: string }; out: void };
  /** Ask the Space again, or be told by email when it answers. */
  "start.try-space": { in: { space: string }; out: void };
  "start.wake-mail": { in: { space: string }; out: void };
  /** A pasted AI key or an app's key: sent once to the one capability that stores it, never shown again. */
  "start.ai-key": { in: { key: string }; out: void };
  /** The same key for the whole company, for someone who may set it. */
  "start.ai-key-everyone": { in: { key: string }; out: void };
  "start.may-share": { in: void; out: { mayShare: boolean } };
  "start.app-key": { in: { app: string; key: string }; out: void };
  /** A license code or a license file: sent once, never drawn back. A refusal carries the server's own words. */
  "start.license-activate": { in: { code: string }; out: void };
  "start.license-install": { in: { file: string }; out: void };
};

/** What the door and the claim page ask of the host (they run before there is a signed-in Space, so the host answers them itself, with the app's own flows). */
export type DoorQueries = {
  /** The Space's sign-in options: its name, the ways in it has, and whether nobody owns it yet. */
  "start.options": { in: void; out: { name: string; password?: boolean; github?: boolean; unclaimed?: boolean; code?: string; sso?: string[]; recover?: boolean; back?: boolean; user?: string; line?: string; check?: string } };
};
export type DoorActions = {
  /** Sign in with a username and password (and the second-step code); answers `{ second: true }` when a code is owed, rejects with the product's own line. */
  "start.sign-in": { in: { via: "password"; username: string; password: string; code?: string } | { via: string }; out: { second?: boolean } | void };
  /** Claim the Space as its owner: the host makes the keys and the recovery code, and answers with the code to show once. */
  "start.claim": { in: { name: string; username: string; password: string; spaceName?: string }; out: { recoveryCode: string } };
  "start.claim-done": { in: Record<string, never>; out: void };
  /** Leave for one of the Space's single sign-on providers, for the recovery page, or for the list of Spaces the device keeps. */
  "start.sso": { in: { title: string }; out: void };
  "start.recover": { in: Record<string, never>; out: void };
  "start.back": { in: Record<string, never>; out: void };
  "start.clipboard": { in: { text: string }; out: void };
};
