// Vyre renews a Codex sign-in itself, so an agent's folder never holds the key that renews it and nothing there ever has to be trusted or read back. The engine is handed the sign-in with that
// key emptied (Codex 0.180.0 runs on it and leaves the file alone). When the pass is about to run out, the renewal happens here: one at a time for an item, on the value the Vault holds at that
// moment, and saved to the Vault before anything uses it, because the old renewing key works once. Grok's and Claude's files are handed over as they are.
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import { jwtClaims } from "./signin-identity.ts";
import { CODEX } from "./provider-signin.ts";
import { providerOfFiles } from "./signin-refresh.ts";
import type { RefreshedSignin } from "./signin-refresh.ts";
import type { SeamFetch } from "./ports.ts";

/** Renewed when the pass has less than this left: longer than a reply runs. */
const RENEW_BEFORE_MS = 6 * 3_600_000;
const ANSWER_MS = 30_000;

export interface HeldSignin {
  value: string;
  signinNo: string;
  /** Whose item it is: the only one a save is accepted for. */
  owner: string;
}

export interface SigninRenew {
  /** The sign-in to hand an engine: renewed first when it is running out, and without the renewing key. `read` gives the Vault's value of this moment. */
  hand(itemId: string, read: () => Promise<HeldSignin>): Promise<HeldSignin>;
}

type Files = Record<string, string>;
const AUTH = ".codex/auth.json";

const rec = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
function json(text: string): Record<string, unknown> | null {
  try {
    return rec(JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The Codex file map and its auth.json, or null for anything else. */
function codex(value: string): { files: Files; auth: Record<string, unknown>; tokens: Record<string, unknown> } | null {
  const files = json(value) as Files | null;
  if (files === null || providerOfFiles(files) !== "codex") return null;
  const auth = json(str(files[AUTH]));
  const tokens = rec(auth?.["tokens"]);
  return auth && tokens ? { files, auth, tokens } : null;
}

const withAuth = (files: Files, auth: Record<string, unknown>): string => JSON.stringify({ ...files, [AUTH]: JSON.stringify(auth) });

/** What goes into the agent's folder: the same files, the renewing key emptied. */
export function withoutRenewingKey(value: string): string {
  const c = codex(value);
  return c ? withAuth(c.files, { ...c.auth, tokens: { ...c.tokens, refresh_token: "" } }) : value;
}

/** Milliseconds the pass still works for; unknown is forever. */
function timeLeft(access: string, now: number): number {
  const exp = access.split(".").length === 3 ? jwtClaims(access)?.["exp"] : undefined;
  return typeof exp === "number" ? exp * 1000 - now : Infinity;
}

/** Why a sign-in whose pass has run out cannot be used. The codes are ones a chat already has words for: the first offers "Sign in again". The Vault keeps what it had. */
const cannot = (refused: boolean): Error & { code: string; renewal: true } =>
  refused
    ? Object.assign(new Error("Your Codex sign-in ran out and could not be renewed. Sign in again."), { code: "engine.signin_missing", renewal: true as const })
    : Object.assign(new Error("The Codex sign-in service did not renew just now. Try again."), { code: "provider.unavailable", renewal: true as const });

export function createSigninRenew(d: {
  fetch: SeamFetch;
  now(): number;
  save(r: RefreshedSignin): Promise<{ saved: boolean; reason: string }>;
  log?(msg: string, attrs?: Record<string, unknown>): void;
}): SigninRenew {
  const queue = new Map<string, Promise<unknown>>();
  /** Renewed but not yet saved: the only copy of the key that still works, kept until the Vault takes it. */
  const unsaved = new Map<string, RefreshedSignin>();
  /** Renewing keys already refused, by hash: never sent twice. */
  const refused = new Set<string>();

  async function save(r: RefreshedSignin): Promise<boolean> {
    const got = await d.save(r);
    // a newer one is already there (the person signed in again): this one is not needed
    if (got.saved || got.reason === "older" || got.reason === "unchanged") {
      unsaved.delete(r.itemId);
      return true;
    }
    unsaved.set(r.itemId, r);
    d.log?.("a renewed sign-in could not be saved yet", { itemId: r.itemId, reason: got.reason });
    return false;
  }

  async function ask(refresh: string): Promise<{ status: number; body: Record<string, unknown> | null }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => {
      timer = setTimeout(() => no(new Error("The sign-in service did not answer.")), ANSWER_MS);
    });
    try {
      // the request Codex itself sends
      const r = await Promise.race([
        d.fetch(`${CODEX.issuer}/oauth/token`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ client_id: CODEX.clientId, grant_type: "refresh_token", refresh_token: refresh }),
        }),
        late,
      ]);
      return { status: r.status, body: json(await r.text()) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function renew(itemId: string, held: HeldSignin): Promise<HeldSignin> {
    const c = codex(held.value);
    if (!c) return held;
    const refresh = str(c.tokens["refresh_token"]);
    const mark = sha256Hex(refresh);
    const left = timeLeft(str(c.tokens["access_token"]), d.now());
    if (refresh === "" || left >= RENEW_BEFORE_MS) return held;
    // a pass that still works is handed over; one that has run out would only fail later, in words nobody can act on
    const without = (isRefused: boolean): HeldSignin => {
      if (left <= 0) throw cannot(isRefused);
      return held;
    };
    if (refused.has(mark)) return without(true);
    let got: Awaited<ReturnType<typeof ask>>;
    try {
      got = await ask(refresh);
    } catch {
      d.log?.("a sign-in could not be renewed: the sign-in service was not reached", { itemId });
      return without(false);
    }
    const access = str(got.body?.["access_token"]);
    if (got.status !== 200 || access === "") {
      const isRefused = got.status === 400 || got.status === 401 || got.status === 403;
      if (isRefused) refused.add(mark);
      d.log?.("a sign-in could not be renewed", { itemId, status: got.status });
      return without(isRefused);
    }
    const tokens = {
      ...c.tokens,
      access_token: access,
      refresh_token: str(got.body?.["refresh_token"]) || refresh,
      ...(str(got.body?.["id_token"]) ? { id_token: str(got.body?.["id_token"]) } : {}),
    };
    const value = withAuth(c.files, { ...c.auth, tokens, last_refresh: new Date(d.now()).toISOString() });
    await save({ itemId, asker: held.owner, filled: held.value, files: JSON.parse(value) as Files });
    return { ...held, value };
  }

  const handed = (h: HeldSignin): HeldSignin => ({ ...h, value: withoutRenewingKey(h.value) });

  return {
    hand(itemId, read) {
      const mine = (queue.get(itemId) ?? Promise.resolve()).then(async () => {
        const waiting = unsaved.get(itemId);
        const held = await read();
        // the Vault still holds the used-up key until this is in: saved first, and handed over from here if it still will not go. A sign-in saved there since replaces it
        if (waiting) {
          if (held.value !== waiting.filled) unsaved.delete(itemId);
          else if (await save(waiting)) return handed(await read());
          else return handed({ ...held, value: JSON.stringify(waiting.files) });
        }
        const out = await renew(itemId, held);
        return handed(out);
      });
      queue.set(itemId, Promise.allSettled([mine])); // only orders the next one; the caller of `mine` still gets its error
      return mine;
    },
  };
}
