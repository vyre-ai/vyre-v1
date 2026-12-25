// ctx.vault for module code (ruling 31/32, ARCH 6.11): `use(handle)` names a handle and `fill(handle, into)` asks the vault module to put the value in a place, through the same invoke pipeline as any
// caller, so authorize (Use level), audit and the history row are the normal ones and the value never passes through the module that asked. The places (git_credential, container_env, route_auth, env...)
// are sinks the host registers per kind in DaemonOptions.seams.vaultSinks; a kind with no sink is refused by the vault module ("no place to fill").
import { inTestRunner, isNativeFetch } from "../test-mode.ts";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import type { CtxSeed, InvokeResult } from "../invoke.ts";
import { fail } from "../routes/errors.ts";
import { isChatModel } from "../../../lib/chat-model.ts";
import { OPENCODE_SESSION, vyreUserAgent } from "../../../lib/user-agent.ts";

export type VaultInvoke = (cap: string, input: unknown, seed: CtxSeed) => Promise<InvokeResult>;

/** What holds a value for one use (host/src/seams/filler.ts): a GitHub installation token is held behind a `#fill_` handle that is no Vault item. */
export interface HeldValues {
  fill(handle: string, into: { kind: string; ref: string }, now: number): boolean;
  now(): number;
}

export function createVaultService(invoke: VaultInvoke, space: string, seed: CtxSeed, held?: HeldValues): Ctx["vault"] {
  return {
    use: (handle) => ({ handle }),
    async fill(handle, into) {
      // a held value (an installation token) is delivered by the filler that holds it, once, to the place named; it was never a Vault item
      if (held && handle.startsWith("#fill_")) {
        if (!held.fill(handle, { kind: into.kind, ref: into.ref }, held.now()))
          throw fail("provider.auth_failed", seed.trace?.traceId ?? "0".repeat(32), {
            message: "The token for this call is no longer held. Try again.",
          });
        return;
      }
      const r = await invoke(
        "vault.fill",
        { handle, target: { kind: into.kind, ref: into.ref } },
        {
          space,
          principal: seed.principal,
          actingFor: seed.actingFor,
          run: seed.run,
          thread: seed.thread,
          device: seed.device,
          origin: seed.origin ?? "module",
          depth: (seed.depth ?? 0) + 1,
          ...(seed.trace ? { trace: seed.trace } : {}),
        },
      );
      if (r.status === "held")
        throw fail("internal.unavailable", r.traceId, { message: "Filling this needs approval first." });
    },
  };
}

const HANDLE_FORM = (name: string): string =>
  `#${
    name
      .trim()
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "item"
  }`;

/**
 * The invoke pipeline's `resolveItem` (a vault name or handle becomes the item id before authorize). Handles are unique across the vault, so a handle (or the handle a name makes) is tried first; a name
 * that is not a handle falls back to a shared item of that name. A handle may carry `.field`, which is not part of the lookup. Authorize then decides whether the caller may use what was found.
 */
export function resolveVaultItem(
  db: { all(sql: string, ...a: unknown[]): unknown[] },
  type: string,
  kind: "name" | "handle",
  value: string,
  person?: string,
): string | null {
  if (type !== "vault_item") return null;
  if (/^vit_[a-z0-9]+$/.test(value)) return value;
  const bare = kind === "handle" ? value.replace(/\.[A-Za-z][A-Za-z0-9_]*$/, "") : value;
  const handle = (bare.startsWith("#") ? bare : kind === "handle" ? `#${bare}` : HANDLE_FORM(bare)).toLowerCase();
  try {
    const live = db.all("SELECT id, name, handle, scope, owner FROM vault_meta WHERE deleted_at IS NULL") as {
      id: string;
      name: string;
      handle: string;
      scope: string;
      owner: string;
    }[];
    // the person's own items first, then shared ones, then anyone else's (which the decision then hides): a hidden item never shadows one the person may use
    const rank = (r: { scope: string; owner: string }): number =>
      r.scope === "mine" && person !== undefined && r.owner === person ? 0 : r.scope === "shared" ? 1 : 2;
    const byHandle = live.filter((r) => String(r.handle).toLowerCase() === handle).sort((a, b) => rank(a) - rank(b))[0];
    if (byHandle) return byHandle.id;
    if (kind === "name")
      return (
        live.find((r) => r.scope === "shared" && String(r.name).toLowerCase() === bare.trim().toLowerCase())?.id ?? null
      );
  } catch {
    /* the vault has no tables yet: nothing to find */
  }
  return null;
}

export { blockedAddress, checkModelAddress, refuseModelAddress, pinnedGet } from "../../../lib/net-guard.ts";
export type { PinnedRequest, PinnedResponse } from "../../../lib/net-guard.ts";
import { checkModelAddress, pinnedGet } from "../../../lib/net-guard.ts";
import type { PinnedRequest } from "../../../lib/net-guard.ts";

/**
 * providers.test (the vault module has no network of its own): reach the provider with the key and list the models it offers. The key is used for this one request and not kept; an error never carries it.
 * A local model address comes from the caller, so it is checked first (refuseModelAddress): never link-local, and on a node that is not the caller's own never loopback or private either.
 * `own(person)` is the same rule as the key's: this is the caller's own computer. The socket connects to the address that was checked (pinnedGet), so a name that answers differently the second time
 * (DNS rebinding) changes nothing. Redirects are not followed.
 */
/** Tests only (accept mode): one model of the kind each provider's real list holds, a chat model the provider's own filter keeps (OpenAI's list is filtered to gpt, o and chatgpt ids). */
const TEST_KEY_MODEL: Readonly<Record<string, string>> = {
  openai: "gpt-4o-mini",
  codex: "gpt-4o-mini",
  anthropic: "claude-sonnet-4-5",
  google: "gemini-2.5-flash",
  xai: "grok-4",
};

export function createProviderProbe(
  o: {
    fetch?: typeof globalThis.fetch;
    own?: (personId: string) => boolean;
    resolve?: (host: string) => Promise<string[]>;
    request?: PinnedRequest;
  } = {},
) {
  const fetchFn = o.fetch ?? globalThis.fetch;
  const LISTS: Record<
    string,
    (key: string) => { url: string; headers: Record<string, string>; pick: (j: unknown) => string[] }
  > = {
    anthropic: (k) => ({
      url: "https://api.anthropic.com/v1/models",
      headers: { "x-api-key": k, "anthropic-version": "2023-06-01" },
      pick: ids("data", "id"),
    }),
    openai: (k) => ({
      url: "https://api.openai.com/v1/models",
      headers: { authorization: `Bearer ${k}` },
      pick: ids("data", "id"),
    }),
    // Codex on an OpenAI API key: the same key, checked with the same one cheap call; the Codex engine then runs on it
    codex: (k) => ({
      url: "https://api.openai.com/v1/models",
      headers: { authorization: `Bearer ${k}` },
      pick: ids("data", "id"),
    }),
    openrouter: (k) => ({
      url: "https://openrouter.ai/api/v1/auth/key",
      headers: { authorization: `Bearer ${k}` },
      pick: () => [],
    }),
    xai: (k) => ({
      url: "https://api.x.ai/v1/models",
      headers: { authorization: `Bearer ${k}` },
      pick: ids("data", "id"),
    }),
    "opencode-go": (k) => ({
      url: "https://opencode.ai/inference/go/v1/models",
      headers: { authorization: `Bearer ${k}`, "user-agent": vyreUserAgent() },
      pick: ids("data", "id"),
    }),
    google: (k) => ({
      url: `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(k)}`,
      headers: {},
      pick: ids("models", "name"),
    }),
  };
  function ids(list: string, key: string) {
    return (j: unknown): string[] => {
      const rows = (j as Record<string, unknown> | null)?.[list];
      // a model that can not chat is left out here, so no list anywhere offers it
      return Array.isArray(rows)
        ? rows
            .map((r) => ({ id: String((r as Record<string, unknown>)[key] ?? ""), row: r }))
            .filter((m) => m.id !== "" && isChatModel(m.id, m.row))
            .map((m) => m.id)
        : [];
    };
  }
  return async (p: {
    providerKey: string;
    connection: string;
    caller: string;
    apiKey?: string;
    address?: string;
    engine?: string;
  }): Promise<{ ok: boolean; models: string[]; detail?: string; refused?: boolean }> => {
    let url: string,
      headers: Record<string, string> = {},
      pick: (j: unknown) => string[] = ids("data", "id");
    if (p.connection === "local_model" || (p.address && !LISTS[p.providerKey])) {
      if (!p.address) return { ok: false, models: [], detail: "This local model has no address." };
      const checked = await checkModelAddress(p.address, o.own ? o.own(p.caller) : false, o.resolve);
      if ("why" in checked) return { ok: false, models: [], detail: checked.why };
      if (p.apiKey) headers = { authorization: `Bearer ${p.apiKey}` };
      try {
        // the built-in local model is given a server address (Ollama, LM Studio, llama.cpp: /v1/models); a custom endpoint is given its OpenAI base, which already ends in /v1
        const tail = p.engine === "custom" || /\/v1\/?$/.test(checked.url.pathname) ? "/models" : "/v1/models";
        const base = new URL(`${checked.url.pathname.replace(/\/$/, "")}${tail}`, checked.url);
        const r = await (o.request ?? pinnedGet)(base, { headers, ips: checked.ips });
        if (r.status === 401 || r.status === 403)
          return { ok: false, models: [], detail: "The model did not accept this key.", refused: true };
        if (!r.ok) return { ok: false, models: [], detail: `The model answered ${r.status}.` };
        return { ok: true, models: ids("data", "id")(await r.json()) };
      } catch {
        return { ok: false, models: [], detail: "The model could not be reached." };
      }
    } else {
      const make = LISTS[p.providerKey];
      if (!make) return { ok: false, models: [], detail: "This provider cannot be tested from here." };
      if (!p.apiKey) return { ok: false, models: [], detail: "There is no key to test." };
      // Tests only (scripts/test-run.ts sets it): a fixture key is checked against no real provider, which would refuse it. A key with "invalid" in it is refused, as a real provider refuses a bad one.
      // It lists what a real check of that provider lists: one stand-in model (TEST_KEY_MODEL, else "<provider>-test-model") where the provider's check lists models, none for OpenRouter, whose check (/auth/key)
      // lists none. Tests only. Every key's probe models become its account row's models, which the resolver reads (whether a named model fits, the strict no_model refusal, modelFallback.to):
      // so in tests a shared non-OpenRouter key serves only "<provider>-test-model", and a team turn that names another model on such a key takes the fallback path to it. The Space AI key's
      // fitModel reads the same list. It is test-only and the suites are green on it.
      if (inTestRunner() && process.env["VYRE_TEST_KEY_CHECK"] === "accept")
        return /invalid/i.test(p.apiKey)
          ? { ok: false, models: [], detail: "The provider did not accept this key.", refused: true }
          : {
              ok: true,
              models:
                p.providerKey === "openrouter" ? [] : [TEST_KEY_MODEL[p.providerKey] ?? `${p.providerKey}-test-model`],
            };
      ({ url, headers, pick } = make(p.apiKey));
    }
    // A test never reaches a real provider by accident: with no fetch handed in, a test process that is not in accept mode (it was started without scripts/test-run.ts) would ask the real one
    // with a made-up key. It stops here, and the refusal names the cause.
    if (!o.fetch && isNativeFetch(fetchFn) && (process.env["NODE_TEST_CONTEXT"] || inTestRunner()))
      return {
        ok: false,
        models: [],
        detail: "A test reached a real provider: run it with scripts/test-run.ts or pass providerFetch.",
        refused: true,
      };
    try {
      const r = await fetchFn(url, { headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
      if (r.status === 401 || r.status === 403)
        return { ok: false, models: [], detail: "The provider did not accept this key.", refused: true };
      if (!r.ok) return { ok: false, models: [], detail: `The provider answered ${r.status}.` };
      const models = pick(await r.json());
      // OpenCode Go answers its model list to a request its chat refuses (rc.16 on Northwind: every chat 400 MissingSessionID while the list passed): the check is a real one-token chat
      if (p.providerKey === "opencode-go") return { ...(await opencodeChat(fetchFn, p.apiKey!, models)), models };
      return { ok: true, models };
    } catch {
      return { ok: false, models: [], detail: "The provider could not be reached." };
    }
  };
}

/** The chat address of OpenCode Go (Chat Completions). */
export const OPENCODE_CHAT_URL = "https://opencode.ai/inference/go/openai/v1/chat/completions";

/**
 * One chat completion of one token on OpenCode Go, sent the way a turn sends it (Vyre's user agent and a session id), on the first models the list names until one answers: ok when one does,
 * refused when the key is refused. A model this endpoint does not serve is tried past; nothing is kept.
 */
async function opencodeChat(
  fetchFn: typeof globalThis.fetch,
  key: string,
  models: readonly string[],
): Promise<{ ok: boolean; detail?: string; refused?: boolean }> {
  if (models.length === 0)
    return { ok: false, detail: "OpenCode Go listed no models for this key, so no chat could be tried." };
  let detail = "OpenCode Go did not answer a chat.";
  for (const model of models.slice(0, 3)) {
    const r = await fetchFn(OPENCODE_CHAT_URL, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "user-agent": vyreUserAgent(),
        [OPENCODE_SESSION]: "vyre-provider-check",
      },
      body: JSON.stringify({ model, max_tokens: 1, stream: false, messages: [{ role: "user", content: "Say ok." }] }),
    });
    if (r.status === 401 || r.status === 403)
      return { ok: false, detail: "OpenCode Go did not accept this key for a chat.", refused: true };
    if (r.ok) return { ok: true };
    const text = (await r.text().catch(() => "")).slice(0, 300);
    detail = /MissingSessionID|missing x-opencode-session/i.test(text)
      ? "OpenCode Go turned the chat away because it carried no session id."
      : `OpenCode Go answered ${r.status} to a chat with ${model}.`;
  }
  return { ok: false, detail };
}
