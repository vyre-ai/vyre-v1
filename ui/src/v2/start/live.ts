// Start on the real product (ui/src/v2/provider/types.ts LiveMaps). The live provider never answers from a sample and a surface holds no sign-in logic.
// Getting in is security-sensitive and already built under apps/app/src (join, onboarding, oauth, claim): no password, passkey, code or token is made, checked or kept here. Where the product has
// no capability the surface can call (a password, a passkey or GitHub need the app's own screens), the door hands over: it asks the shell to open the app's sign-in (`onOpen({ kind: 'sign-in', id: <way> })`),
// and the shell tells the surface when the session changes. Everything else read here comes from the built-in `session.me`.
import type { LiveMaps } from "../provider/types.ts";

/** What a key's first letters say it is (apps/app/src/ai-signin/key-prefix.ts, most specific first). */
const PREFIX: readonly [string, string][] = [["sk-ant-", "anthropic"], ["sk-or-", "openrouter"], ["xai-", "xai"], ["AIza", "google"], ["sk-", "openai"]];

export const maps: LiveMaps = {
  get: {
    // the license step: the state of this Space's license, and whether this person may set it
    "start.license": { cap: "license.status", input: () => ({}) },
    "start.whoami": { cap: "identity.whoami", input: () => ({}) },
    "start.may-share": { cap: "providers.space_key.get", input: () => ({}), out: (a) => { const k = (a ?? {}) as Record<string, unknown>; return { mayShare: k.mayManage === true }; } },
    "start.accounts": { cap: "providers.list", input: () => ({}) },
  },
  act: {
    "start.license-activate": { cap: "license.activate", input: (i) => ({ code: String((i as { code?: unknown } | null)?.code ?? "") }) },
    "start.license-install": { cap: "license.install", input: (i) => ({ file: String((i as { file?: unknown } | null)?.file ?? "") }) },
    // a pasted AI key goes once to the one capability that stores it
    // the same key for the whole company
    "start.ai-key-everyone": {
      cap: "providers.space_key.set",
      input: (i) => {
        const x = (i && typeof i === "object" ? i : {}) as Record<string, unknown>;
        const apiKey = String(x.key ?? "");
        return { providerKey: PREFIX.find(([p]) => apiKey.trim().startsWith(p))?.[1] ?? "", apiKey, idempotencyKey: String(x.idempotencyKey ?? "") };
      },
    },
    "start.ai-key": {
      cap: "providers.add",
      input: (i) => {
        const x = (i && typeof i === "object" ? i : {}) as Record<string, unknown>;
        const apiKey = String(x.key ?? "");
        return { providerKey: PREFIX.find(([p]) => apiKey.trim().startsWith(p))?.[1] ?? "", connection: "api_key", apiKey, scope: "mine", idempotencyKey: String(x.idempotencyKey ?? "") };
      },
    },
  },
};
