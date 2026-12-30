// Vyre renews a Codex or Grok sign-in itself, so an agent's folder never holds the key that renews it and nothing there ever has to be trusted or read back. The engine is handed the sign-in without
// that key. When the pass is about to run out, the renewal happens here: one at a time for an item, on the value the Vault holds at that moment, and saved to the Vault before anything uses it,
// because the old renewing key works once. What differs between the two is in signin-shapes.ts. A Claude sign-in is handed over as it is.
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import { json, signinShape, str, withoutRenewingKey } from "./signin-shapes.ts";
import type { Shape } from "./signin-shapes.ts";
import type { RefreshedSignin } from "./signin-refresh.ts";
import type { SeamFetch } from "./ports.ts";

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

/** Why a sign-in whose pass has run out cannot be used. The codes are ones a chat already has words for: the first offers "Sign in again". The Vault keeps what it had. */
const cannot = (name: Shape["name"], refused: boolean): Error & { code: string; renewal: true } =>
  refused
    ? Object.assign(new Error(`Your ${name} sign-in ran out and could not be renewed. Sign in again.`), { code: "engine.signin_missing", renewal: true as const })
    : Object.assign(new Error(`The ${name} sign-in service did not renew just now. Try again.`), { code: "provider.unavailable", renewal: true as const });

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

  async function ask({ url, init }: Shape["request"]): Promise<{ status: number; body: Record<string, unknown> | null }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => {
      timer = setTimeout(() => no(new Error("The sign-in service did not answer.")), ANSWER_MS);
    });
    try {
      const r = await Promise.race([d.fetch(url, init), late]);
      return { status: r.status, body: json(await r.text()) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function renew(itemId: string, held: HeldSignin): Promise<HeldSignin> {
    const c = signinShape(held.value, d.now());
    if (!c) return held;
    const { refresh, left } = c;
    const mark = sha256Hex(refresh);
    if (refresh === "" || left >= c.before) return held;
    // a pass that still works is handed over; one that has run out would only fail later, in words nobody can act on
    const without = (isRefused: boolean): HeldSignin => {
      if (left <= c.spent) throw cannot(c.name, isRefused);
      return held;
    };
    if (refused.has(mark)) return without(true);
    let got: Awaited<ReturnType<typeof ask>>;
    try {
      got = await ask(c.request);
    } catch {
      d.log?.("a sign-in could not be renewed: the sign-in service was not reached", { itemId });
      return without(false);
    }
    const access = str(got.body?.["access_token"]);
    if (got.status !== 200 || access === "") {
      // a company network in the way answers with these codes too, with a web page, and the key is as good as before: only an answer in the service's own form is a refusal
      const isRefused = got.body !== null && (got.status === 400 || got.status === 401 || (got.status === 403 && got.body["error"] === "invalid_grant"));
      if (isRefused) refused.add(mark);
      d.log?.("a sign-in could not be renewed", { itemId, status: got.status });
      return without(isRefused);
    }
    const value = c.apply(got.body!, access, d.now());
    await save({ itemId, asker: held.owner, filled: held.value, files: JSON.parse(value) as RefreshedSignin["files"] });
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
