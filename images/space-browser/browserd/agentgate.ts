// The gate between an agent's shell and its Space browser (lead thread csdt81fj, 28 Dec): everything passes except secrets and ways out of the browser.
// Cookie values in answers and events become "hidden" wherever they appear, and Cookie, Set-Cookie and Authorization header values do too; Vault-filled values are scrubbed from
// everything the agent receives; Browser.close and local-file or browser-profile navigation are refused. Pure, so the relay calls it on every message in both directions.

type Obj = Record<string, unknown>;

const HEADER_KEYS = new Set(["cookie", "set-cookie", "authorization"]);
const URL_SCHEMES = new Set(["http", "https", "about", "data", "blob"]);
const MAX_DEPTH = 64;

export interface GateState {
  /** Methods of commands the agent sent, by id, so the answer can be matched when needed. */
  methods: Map<string, string>;
}

export interface ClientResult {
  forward: boolean;
  /** Why a command was refused; answered to the agent with its id. */
  error?: string;
  id?: number | string;
  msg?: Obj;
}

export function createGateState(): GateState {
  return { methods: new Map() };
}

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function allowedUrl(raw: string): boolean {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(raw.trim());
  return m !== null && URL_SCHEMES.has(m[1].toLowerCase());
}

function hiddenHeaderValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(() => "hidden");
  return "hidden";
}

function redactHeaders(v: unknown): unknown {
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, val] of Object.entries(v)) out[k] = HEADER_KEYS.has(k.toLowerCase()) ? hiddenHeaderValue(val) : redactTree(val, 1);
  return out;
}

function redactHeadersText(v: unknown): unknown {
  if (typeof v !== "string") return v;
  return v.replace(/^([^\r\n:]+):[^\r\n]*/gm, (line) => {
    const name = line.slice(0, line.indexOf(":")).trim();
    return HEADER_KEYS.has(name.toLowerCase()) ? `${name}: hidden` : line;
  });
}

function redactCookie(v: unknown): unknown {
  if (!isObj(v)) return redactTree(v, 1);
  const out: Obj = {};
  for (const [k, val] of Object.entries(v)) out[k] = k === "value" ? "hidden" : redactTree(val, 1);
  return out;
}

function redactTree(v: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return v;
  if (Array.isArray(v)) return v.map((x) => redactTree(x, depth + 1));
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, val] of Object.entries(v)) {
    const lk = k.toLowerCase();
    if (lk === "headers") out[k] = redactHeaders(val);
    else if (lk === "headerstext") out[k] = redactHeadersText(val);
    else if (lk === "cookies") out[k] = Array.isArray(val) ? val.map(redactCookie) : redactCookie(val);
    else if (lk === "cookie") out[k] = redactCookie(val);
    else out[k] = redactTree(val, depth + 1);
  }
  return out;
}

function secretForms(values: readonly string[]): string[] {
  const forms = new Set<string>();
  for (const raw of values) {
    if (typeof raw !== "string" || raw.length < 3) continue;
    forms.add(raw);
    let enc: string | null = null;
    try {
      enc = encodeURIComponent(raw);
    } catch {
      enc = null;
    }
    if (enc !== null && enc.length >= 3) forms.add(enc);
    const b64 = Buffer.from(raw, "utf8").toString("base64");
    if (b64.length >= 3) forms.add(b64);
  }
  return [...forms].sort((a, b) => b.length - a.length);
}

function scrubValue(v: unknown, forms: readonly string[], depth: number): unknown {
  if (forms.length === 0 || depth > MAX_DEPTH) return v;
  if (typeof v === "string") {
    let t = v;
    for (const f of forms) if (t.includes(f)) t = t.split(f).join("hidden");
    return t;
  }
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, forms, depth + 1));
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, val] of Object.entries(v)) out[k] = scrubValue(val, forms, depth + 1);
  return out;
}

/** Decide what the agent's command may do: forward it, or refuse it with a clear answer. */
export function gateClientMessage(msg: Obj, state: GateState): ClientResult {
  const method = typeof msg["method"] === "string" ? msg["method"] : "";
  const rawId = msg["id"];
  const id = typeof rawId === "number" || typeof rawId === "string" ? rawId : undefined;
  const params = isObj(msg["params"]) ? msg["params"] : undefined;
  const refuse = (reason: string): ClientResult => ({
    forward: false,
    error: reason,
    ...(id !== undefined ? { id } : {}),
  });
  if (method === "Browser.close") return refuse("Closing the browser is not allowed here.");
  if (method === "DOM.setFileInputFiles") return refuse("Reading local files through the browser is not allowed.");
  if (method === "Target.createTarget" || method === "Page.navigate") {
    const url = params && typeof params["url"] === "string" ? params["url"] : method === "Target.createTarget" ? "about:blank" : "";
    if (!allowedUrl(url)) return refuse("Only web pages can be opened here, not local files or browser pages.");
  }
  if (id !== undefined) state.methods.set(String(id), method);
  return { forward: true, msg };
}

/** Clean one answer or event from the browser before the agent sees it. */
export function gateServerMessage(msg: Obj, state: GateState, secrets: readonly string[]): Obj {
  const rawId = msg["id"];
  if (typeof rawId === "number" || typeof rawId === "string") state.methods.delete(String(rawId));
  const redacted = redactTree(msg, 0) as Obj;
  return scrubValue(redacted, secretForms(secrets), 0) as Obj;
}
