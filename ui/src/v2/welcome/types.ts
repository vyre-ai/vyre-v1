// The way in: what a step gets and what it gives back. The frame (frame.ts) draws what stays on the page the whole time; a step fills its two places and says how it ended.
import type { Copy } from "../copy.ts";

export type StepKey = "door" | "you" | "key" | "license" | "face" | "ai" | "chats" | "knows";
export type How = "new" | "invited" | "have";
export type WhoState = "awake" | "resting" | "thinking";
export type Call = (cap: string, input: unknown) => Promise<unknown>;

export interface FirstAgent {
  /** Empty until the server has made the agent. */
  id: string;
  name: string;
  face: string;
}

export interface Fix {
  line: string;
  parts: string[];
}

/** What the steps found out so far. Never a password, a recovery key or an AI key: those stay inside the step that asked for them. */
export interface Facts {
  how: How;
  name: string;
  photo?: Blob | undefined;
  company?: string | undefined;
  /** What the person said about their work, in their own words. */
  about?: string;
  agent?: FirstAgent;
  /** The agent has an AI to think with. */
  awake?: boolean;
  apps?: string[];
  /** The names of the work the person agreed to. Left out ones are not in it. */
  work?: string[];
  /** The lines the last page is putting into Memory. After a reload it still knows which ones to take out when the person changed them. */
  saving?: string[];
  /** The person's Memory already says what they do: the last page shows that, and the question is left out. */
  known?: boolean;
  /** What was typed over on the last page and is not said yes to yet: the line as it stood, and its parts as they are now. */
  fixes?: Fix[];
  /** The work left out on the last page, before the yes. */
  left?: string[];
}

/** What is kept so that closing the app comes back to the same step. */
export interface Saved {
  at: StepKey | "home";
  facts: Omit<Facts, "photo">;
}

export interface Claim {
  name: string;
  username: string;
  password: string;
  recoveryCode: string;
  spaceName?: string;
}

/** What only the app around this page can do. */
export interface Env {
  place: "this computer" | "my server";
  /** This Vyre asks for a license before it is used. */
  needsLicense: boolean;
  /** This page was opened from the owner's claim link, so there is no invitation to take here. */
  ownerLink?: boolean;
  /** The door to the Space, or null until there is an account. */
  call(): Call | null;
  /** What `save` kept, or null. Before the account it is kept on this device, after it with the person. */
  saved(): Promise<unknown>;
  save(s: Saved): Promise<void>;
  newRecoveryCode(): string;
  /** Make the account, or take the invitation. From then on `call` answers. Rejects with an Error whose message is plain words; `failure` on it says why ("taken", "weak", "used", or "refused" for a no that surely made nothing: expired, too many tries, bad input; never a server error). Leave it off only when no answer came. */
  claim(c: Claim): Promise<void>;
  /** For a person who has an account already. From then on `call` answers. */
  signIn(c: { username: string; password: string }): Promise<void>;
  savePhoto(photo: Blob): Promise<void>;
  copy: Copy;
  /** What finds and brings the chats on this computer (chats.ts says its shape). Null in a browser: there the chats step only asks what the person does. */
  chats?: unknown;
  /** The file picker for a ChatGPT or Claude export. Left off, the device's own is used. */
  chooseFile?(): Promise<Blob | null>;
}

export interface StepCtx {
  /** Things that stand on the line. */
  floor: HTMLElement;
  /** What is below the line. */
  under: HTMLElement;
  /** The heading, as plain text; `soft` is its gray half. */
  head(text: string, soft?: string): void;
  /** The big face. `face` changes how it looks, for the step that makes it. */
  who(state: WhoState, play?: "pop" | "wake", face?: string): void;
  readonly facts: Readonly<Facts>;
  /** True once it is kept. */
  set(p: Partial<Facts>): Promise<boolean>;
  /** Null until there is an account. Read it when you need it: it appears once the account is made. */
  readonly call: Call | null;
  env: Env;
  /** The product's clock, as the surface was given it. */
  now(): number;
  /** Aborted when the person leaves the step: put it on every listener. */
  signal: AbortSignal;
  /** Run `fn` after `ms`. Dropped when the person leaves the step. */
  after(ms: number, fn: () => void): void;
  /** False where there is nothing to go back to: leave the button out. */
  canBack: boolean;
  done(p?: Partial<Facts>): void;
  later(): void;
  back(): void;
}

export interface Step {
  key: StepKey;
  open(c: StepCtx): void;
}

/** Everything the page is made of. `foot` fills the line at the bottom of the first pages. */
export interface Parts {
  steps: readonly Step[];
  foot?: (el: HTMLElement, signal: AbortSignal) => void;
}
