// What Vyre knows about each sign-in file it renews itself (signin-renew.ts): where the pass and the renewing key lie, how long the pass still works, what is sent to renew it and how the answer is put
// back. Also what goes into an agent's folder: the same files without the renewing key. Where a key is sent is fixed here, never taken from the file.
import { jwtClaims } from "./signin-identity.ts";
import { CODEX, GROK } from "./provider-signin.ts";
import { providerOfFiles } from "./signin-refresh.ts";

/** Renewed when the pass has less than this left: longer than a reply runs. */
const RENEW_BEFORE_MS = 6 * 3_600_000;

export interface Shape {
  name: "Codex" | "Grok";
  /** The renewing key; "" when there is none. */
  refresh: string;
  /** Milliseconds the pass still works for; unknown is forever. */
  left: number;
  /** Renewed when `left` is under this. */
  before: number;
  /** The engine no longer takes a pass with this little left. */
  spent: number;
  request: { url: string; init: { method: string; headers: Record<string, string>; body: string } };
  /** The Vault's new value from the service's answer, which carries `access`. */
  apply(reply: Record<string, unknown>, access: string, now: number): string;
}

type Files = Record<string, string>;
type Rec = Record<string, unknown>;
const CODEX_AUTH = ".codex/auth.json";
const GROK_AUTH = ".grok/auth.json";

const rec = (v: unknown): Rec | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
export function json(text: string): Rec | null {
  try {
    return rec(JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}
export const str = (v: unknown): string => (typeof v === "string" ? v : "");

function jwtLeft(token: string, now: number): number {
  const exp = token.split(".").length === 3 ? jwtClaims(token)?.["exp"] : undefined;
  return typeof exp === "number" ? exp * 1000 - now : Infinity;
}

function codex(files: Files): ((now: number) => Shape) | null {
  const auth = json(str(files[CODEX_AUTH]));
  const tokens = rec(auth?.["tokens"]);
  if (!auth || !tokens) return null;
  const refresh = str(tokens["refresh_token"]);
  return (now) => ({
    name: "Codex",
    refresh,
    left: jwtLeft(str(tokens["access_token"]), now),
    before: RENEW_BEFORE_MS,
    spent: 0,
    // the request Codex itself sends
    request: {
      url: `${CODEX.issuer}/oauth/token`,
      init: { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ client_id: CODEX.clientId, grant_type: "refresh_token", refresh_token: refresh }) },
    },
    apply(reply, access, at) {
      const next = { ...tokens, access_token: access, refresh_token: str(reply["refresh_token"]) || refresh, ...(str(reply["id_token"]) ? { id_token: str(reply["id_token"]) } : {}) };
      return JSON.stringify({ ...files, [CODEX_AUTH]: JSON.stringify({ ...auth, tokens: next, last_refresh: new Date(at).toISOString() }) });
    },
  });
}

/** Grok keeps one entry for each place signed in from. Only the one for xAI under Grok's own client is renewed. */
function grok(files: Files): ((now: number) => Shape) | null {
  const auth = json(str(files[GROK_AUTH]));
  const scope = `${GROK.issuer}::${GROK.clientId}`;
  const entry = rec(auth?.[scope]);
  if (!auth || !entry) return null;
  const refresh = str(entry["refresh_token"]);
  const made = Date.parse(str(entry["create_time"]));
  const until = Date.parse(str(entry["expires_at"]));
  const who: Record<string, string> = {};
  for (const k of ["principal_type", "principal_id"]) if (str(entry[k])) who[k] = str(entry[k]);
  return (now) => ({
    name: "Grok",
    refresh,
    left: Number.isFinite(until) ? until - now : jwtLeft(str(entry["key"]), now),
    // a pass that lives for an hour would otherwise be renewed on every reply
    before: Number.isFinite(until - made) && until > made ? Math.min(RENEW_BEFORE_MS, (until - made) / 2) : RENEW_BEFORE_MS,
    // Grok Build counts a pass as run out in its last five minutes (1.0.121)
    spent: 5 * 60_000,
    request: {
      url: GROK.tokenUrl,
      init: { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: GROK.clientId, ...who }).toString() },
    },
    apply(reply, access, at) {
      const lasts = reply["expires_in"];
      const { expires_at: _old, ...rest } = entry;
      const next = {
        ...rest,
        key: access,
        refresh_token: str(reply["refresh_token"]) || refresh,
        create_time: new Date(at).toISOString(),
        ...(typeof lasts === "number" && lasts > 0 ? { expires_at: new Date(at + lasts * 1000).toISOString() } : {}),
      };
      return JSON.stringify({ ...files, [GROK_AUTH]: JSON.stringify({ ...auth, [scope]: next }) });
    },
  });
}

function filesOf(value: string): { files: Files; provider: "codex" | "grok" } | null {
  const files = json(value) as Files | null;
  if (files === null) return null;
  const provider = providerOfFiles(files);
  return provider === "claude-code" ? null : { files, provider };
}

export function signinShape(value: string, now: number): Shape | null {
  const f = filesOf(value);
  return (f ? (f.provider === "codex" ? codex(f.files) : grok(f.files)) : null)?.(now) ?? null;
}

const RENEWING = /^refresh_?token$/i;

/** Every renewing key, however deep, also inside a string that is itself JSON: a layout Vyre does not know still loses it. `empty` leaves the field there with nothing in it. */
function withoutKeys(v: unknown, empty: boolean): unknown {
  if (typeof v === "string") {
    if (!/refresh_?token/i.test(v)) return v;
    const inner = json(v);
    return inner ? JSON.stringify(withoutKeys(inner, empty)) : "";
  }
  if (Array.isArray(v)) return v.map((x) => withoutKeys(x, empty));
  const r = rec(v);
  if (!r) return v;
  return Object.fromEntries(Object.entries(r).flatMap(([k, x]) => (!RENEWING.test(k) ? [[k, withoutKeys(x, empty)]] : empty ? [[k, ""]] : [])));
}

const isFile = (path: string, file: string): boolean => path === file || path.endsWith(`/${file}`);

/** One sign-in file without its renewing key; one that cannot be read is handed over empty. Codex 0.180.0 wants its field there and empty; Grok 1.0.121 runs without one. */
function stripped(text: string, codexFile: boolean): string {
  const auth = json(text);
  if (!auth) return "{}";
  const out = withoutKeys(auth, codexFile) as Rec;
  const tokens = codexFile ? rec(out["tokens"]) : null;
  return JSON.stringify(tokens ? { ...out, tokens: { ...tokens, refresh_token: "" } } : out);
}

/** What goes into the agent's folder. For Codex and Grok that is the sign-in file alone: a copy or a log beside it could hold the key too. */
export function withoutRenewingKey(value: string): string {
  const f = filesOf(value);
  const all = json(value) as Files | null;
  if (!all) return value;
  if (!f) {
    // a Claude Code sign-in: nobody else's file rides along with it
    const own = Object.entries(all).filter(([k]) => !/(^|\/)\.(codex|grok)\//.test(k));
    return own.length === Object.keys(all).length ? value : JSON.stringify(Object.fromEntries(own));
  }
  const codexFile = f.provider === "codex";
  const main = codexFile ? CODEX_AUTH : GROK_AUTH;
  // not a map of sign-in files at all: left as it is
  if (!Object.keys(f.files).some((k) => /(^|\/)\.(codex|grok)\//.test(k))) return value;
  return JSON.stringify(Object.fromEntries(Object.entries(f.files).filter(([k]) => isFile(k, main)).map(([k, text]) => [k, stripped(str(text), codexFile)])));
}
