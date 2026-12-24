// Activation and renewal, the Space's side (LICENSING.md, "How a license works" 2 and 3). The Space sends Vyre a license
// code and its own public key, gets a signed file back, and keeps it through the keeper. It renews on its own when online
// and says plainly when it cannot. The network itself is a port (`Send`), so the kernel opens no connection of its own: the
// host wires the port to the guarded fetch, which is the one way out.
import { randomBytes } from "node:crypto";
import { aesUnwrap, aesWrap, hkdf32 } from "../../kernel/src/seal/index.ts";
import type { Box } from "../../kernel/src/seal/index.ts";
import { DAY_MS, requestBytes } from "../../kernel/src/license/file.ts";
import type { KeyValue } from "../../kernel/src/license/keys.ts";
import type { LicenseKeeper } from "../../kernel/src/license/keeper.ts";

/** Shown in Settings next to the license, word for word. The tests pin the request to exactly these four things. */
export const LICENSE_SENDS_LINE =
  "To activate and renew, your Space sends Vyre only four things: the license code, the Space's public key, how many people it has, and the Vyre version. Each request also carries a random number that is never used twice. Vyre never sees anything about your work.";

export interface ActivationRequest {
  code: string;
  spaceKey: string;
  seats: number;
  version: string;
  /** A random number, new for each request. The service signs it into the file it sends back, so an old answer cannot be passed off as this one. */
  nonce: string;
  /** The Space key's signature over the four fields above: proof the sender holds the key. It carries no further information. */
  sig: string;
}

export type Refusal = "unknown_code" | "code_in_use" | "bad_request" | "rate_limited" | "revoked";

export type Reply =
  | { kind: "license"; file: string }
  | { kind: "revoked"; record: string }
  | { kind: "refused"; reason: Refusal };

/** Reaches Vyre. Rejects when the Space is offline. */
export type Send = (path: "activate" | "renew", req: ActivationRequest) => Promise<Reply>;

export type Failure = "offline" | "bad_code" | "bad_file" | "code_lost" | Refusal;
export type Outcome = { ok: true } | { ok: false; reason: Failure; text: string };

export const CODE_SHAPE = /^[A-Za-z0-9-]{16,64}$/;
/** An online Space asks daily, so a cancellation reaches it within a day and its file always has about 30 days left. */
export const RENEW_EVERY_MS = DAY_MS;
export const RETRY_GAP_MS = 6 * 3_600_000;
/** With no working license somebody is waiting, so it asks again at each hourly tick. */
export const LAPSED_GAP_MS = 50 * 60_000;

export const FAILURE_LINES: Readonly<Record<Failure, string>> = {
  offline: "Vyre could not be reached. Your Space keeps working, and it will try again on its own.",
  bad_code: "That does not look like a license code. Check it and try again.",
  bad_file: "Vyre sent a license this Space could not accept. Try again later, or ask Vyre for a file to upload.",
  code_lost: "This Space's saved license code could not be read. Enter the code again.",
  unknown_code: "Vyre does not know that license code. Check it and try again.",
  code_in_use: "That license code already runs another Space. Ask Vyre to move it.",
  bad_request: "Vyre could not read the request. Update Vyre and try again.",
  rate_limited: "Too many tries. Wait a few minutes and try again.",
  revoked: "That license was cancelled. Contact Vyre to start again.",
};

export interface ActivationDeps {
  keeper: LicenseKeeper;
  /** The computer\x27s clock, for the gap between tries. The keeper\x27s own clock stops a while after a license lapses, so a wait measured on it would never end. */
  clock: { now(): number };
  kv: KeyValue;
  rootKey: Uint8Array | string;
  send: Send;
  /** How many people the Space has now. */
  seats(): number;
  version: string;
}

export interface Activation {
  /** A person gave a license code. */
  activate(code: string): Promise<Outcome>;
  /** The background tick: renews when it is due and the gap since the last try has passed, and at once when the server is starting. Null when nothing was due. */
  renewTick(o?: { starting?: boolean }): Promise<Outcome | null>;
  /** How the last try went, for Settings. */
  last(): { at: number; ok: boolean; text: string } | null;
}

const CODE = "license.code";
const LAST = "license.last";
const AAD = "vyre.license.code.v1";

export function createActivation(d: ActivationDeps): Activation {
  const kek = hkdf32(d.rootKey, "vyre/license/v1", "code");
  const failed = (reason: Failure): Outcome => ({ ok: false, reason, text: FAILURE_LINES[reason] });

  /** The saved code, null when none, "lost" when one is saved and will not open (a changed root key or a damaged store). */
  const savedCode = (): string | null | "lost" => {
    const s = d.kv.get(CODE);
    if (s === null) return null;
    try {
      return aesUnwrap(kek, JSON.parse(s) as Box, AAD).toString("utf8");
    } catch {
      return "lost";
    }
  };

  const last: Activation["last"] = () => {
    const s = d.kv.get(LAST);
    if (s === null) return null;
    try {
      const j = JSON.parse(s) as { at?: unknown; ok?: unknown; text?: unknown };
      return typeof j.at === "number" && typeof j.ok === "boolean" && typeof j.text === "string"
        ? { at: j.at, ok: j.ok, text: j.text }
        : null;
    } catch {
      return null;
    }
  };

  const note = (o: Outcome): Outcome => {
    d.kv.set(LAST, JSON.stringify({ at: d.clock.now(), ok: o.ok, text: o.ok ? "License renewed." : o.text }));
    return o;
  };

  const ask = async (path: "activate" | "renew", code: string): Promise<Outcome> => {
    const nonce = randomBytes(16).toString("base64url");
    const fields = { code, spaceKey: d.keeper.status().spaceKey, seats: d.seats(), version: d.version, nonce };
    const req: ActivationRequest = { ...fields, sig: d.keeper.sign(requestBytes(fields)) };
    let reply: Reply;
    try {
      reply = await d.send(path, req);
    } catch {
      // Offline is the normal case for a Space with no way out; it is reported to Settings, not hidden.
      return failed("offline");
    }
    if (reply.kind === "refused") return failed(reply.reason);
    if (reply.kind === "revoked") {
      d.keeper.revoke(reply.record);
      return failed("revoked");
    }
    return d.keeper.install(reply.file, { sentNonce: nonce }).ok ? { ok: true } : failed("bad_file");
  };

  return Object.freeze({
    last,
    async activate(raw: string): Promise<Outcome> {
      const code = raw.trim();
      if (!CODE_SHAPE.test(code)) return failed("bad_code");
      const o = await ask("activate", code);
      // The code is kept only once Vyre has accepted it, so a typing mistake is never stored.
      if (o.ok) d.kv.set(CODE, JSON.stringify(aesWrap(kek, new TextEncoder().encode(code), AAD)));
      // Not kept means nothing tries again by itself, so the line for a renewal that is offline would not be true here.
      return note(o.ok || o.reason !== "offline" ? o : { ...o, text: "Vyre could not be reached. Nothing changed. Try again in a moment." });
    },
    async renewTick(o?: { starting?: boolean }): Promise<Outcome | null> {
      const code = savedCode();
      if (code === null) return null;
      const now = d.keeper.now();
      const prior = last();
      const state = d.keeper.status().state;
      const gap = state === "active" || state === "grace" ? RETRY_GAP_MS : LAPSED_GAP_MS;
      // a try dated in the future means the computer\x27s clock was set back: ask rather than wait for it to catch up
      const since = prior === null ? null : d.clock.now() - prior.at;
      if (!o?.starting && since !== null && since >= 0 && since < gap) return null;
      if (code === "lost") return note(failed("code_lost"));
      const body = d.keeper.current();
      if (body !== null && state === "active" && now - body.issuedAt < RENEW_EVERY_MS) return null;
      return note(await ask("renew", code));
    },
  });
}
