// The gate between an agent's shell and its Space browser (lead thread csdt81fj, 28 Dec): the normal DevTools work passes, secrets and ways out of the browser do not.
// Commands: only the ones on the list below reach the browser. A new or unknown one is refused, so a way to read or leave that nobody thought of is closed until someone adds it.
// Answers and events: Cookie, Set-Cookie and Authorization header values and cookie values read as "hidden", and so does every Vault-filled value and every cookie value the browser
// holds, wherever it turns up, also when a page script read it. What is NOT covered, said plainly: a script that changes a value before returning it (reverses or splits it) is not
// recognised. It can only do that with values a page script can see at all: never an HttpOnly cookie, which is what most sign-ins are. The same is true of the chrome_eval tool.
// Pure, so the relay calls it on every message in both directions.

type Obj = Record<string, unknown>;

const HEADER_KEYS = new Set(["cookie", "set-cookie", "authorization"]);
const URL_SCHEMES = new Set(["http", "https", "about", "data", "blob"]);
const MAX_DEPTH = 64;
/** A shorter cookie value ("1", "en-US") is no sign-in, and hiding it everywhere would spoil every answer. */
const MIN_COOKIE = 8;
const MAX_SEEN = 4000;

const methodsOf = (domain: string, names: string): string[] => names.split(" ").map((n) => `${domain}.${n}`);

/** What Playwright's connectOverCDP and ordinary page work send. Deliberately absent: protocol inside a message (Target.sendMessageToTarget, exposeDevToolsProtocol), new browser
 *  contexts (they can carry their own proxy), loading a resource or a file by path, memory and page dumps (heap snapshot, tracing, MHTML), which carry secrets in pieces or encoded. */
const ALLOWED = new Set<string>([
  ...methodsOf("Accessibility", "enable disable getFullAXTree getPartialAXTree getRootAXNode getChildAXNodes queryAXTree getAXNodeAndAncestors"),
  ...methodsOf("Browser", "getVersion getWindowForTarget getWindowBounds setWindowBounds grantPermissions resetPermissions setPermission"),
  ...methodsOf("CSS", "enable disable getStyleSheetText getComputedStyleForNode getMatchedStylesForNode getInlineStylesForNode startRuleUsageTracking stopRuleUsageTracking"),
  ...methodsOf("Console", "enable disable clearMessages"),
  ...methodsOf("DOM", "enable disable describeNode getBoxModel getContentQuads getDocument getFlattenedDocument getFrameOwner getNodeForLocation getAttributes getOuterHTML querySelector querySelectorAll performSearch getSearchResults discardSearchResults requestNode requestChildNodes resolveNode scrollIntoViewIfNeeded focus setAttributeValue setNodeValue removeNode"),
  ...methodsOf("DOMSnapshot", "enable disable captureSnapshot"),
  ...methodsOf("Emulation", "setDeviceMetricsOverride clearDeviceMetricsOverride setEmulatedMedia setFocusEmulationEnabled setGeolocationOverride clearGeolocationOverride setLocaleOverride setTimezoneOverride setTouchEmulationEnabled setEmitTouchEventsForMouse setUserAgentOverride setScriptExecutionDisabled setDefaultBackgroundColorOverride setCPUThrottlingRate setIdleOverride clearIdleOverride setAutomationOverride setHardwareConcurrencyOverride setScrollbarsHidden setVisibleSize"),
  ...methodsOf("Fetch", "enable disable continueRequest continueResponse continueWithAuth failRequest fulfillRequest getResponseBody"),
  ...methodsOf("HeapProfiler", "collectGarbage"),
  ...methodsOf("IO", "read close"),
  ...methodsOf("Input", "dispatchKeyEvent dispatchMouseEvent dispatchTouchEvent insertText imeSetComposition setIgnoreInputEvents setInterceptDrags dispatchDragEvent synthesizeScrollGesture synthesizeTapGesture"),
  ...methodsOf("Inspector", "enable disable"),
  ...methodsOf("Log", "enable disable clear"),
  ...methodsOf("Network", "enable disable getResponseBody getRequestPostData getCookies getAllCookies setCookie setCookies deleteCookies clearBrowserCookies clearBrowserCache setCacheDisabled setBypassServiceWorker setExtraHTTPHeaders setUserAgentOverride emulateNetworkConditions setBlockedURLs"),
  ...methodsOf("Page", "enable disable setFontFamilies setFontSizes setDeviceMetricsOverride addScriptToEvaluateOnNewDocument removeScriptToEvaluateOnNewDocument bringToFront captureScreenshot close createIsolatedWorld getFrameTree getLayoutMetrics getNavigationHistory getResourceTree handleJavaScriptDialog navigate navigateToHistoryEntry reload stopLoading printToPDF setBypassCSP setDocumentContent setInterceptFileChooserDialog setLifecycleEventsEnabled startScreencast stopScreencast screencastFrameAck setWebLifecycleState"),
  ...methodsOf("Performance", "enable disable getMetrics"),
  ...methodsOf("Profiler", "enable disable start stop startPreciseCoverage stopPreciseCoverage takePreciseCoverage"),
  ...methodsOf("Runtime", "enable disable evaluate callFunctionOn getProperties releaseObject releaseObjectGroup runIfWaitingForDebugger addBinding removeBinding awaitPromise compileScript runScript discardConsoleEntries"),
  ...methodsOf("Security", "enable disable setIgnoreCertificateErrors"),
  ...methodsOf("Storage", "getCookies setCookies clearCookies getUsageAndQuota"),
  ...methodsOf("Target", "getTargets getTargetInfo createTarget closeTarget activateTarget attachToTarget attachToBrowserTarget detachFromTarget setAutoAttach setDiscoverTargets"),
]);

export interface GateState {
  /** Cookie and credential values seen on this connection. Only ever grows: a value that has been removed from the browser can still be in an answer. Never logged. */
  seen: Set<string>;
}

export interface ClientResult {
  forward: boolean;
  /** Why a command was refused; answered to the agent with its id. */
  error?: string;
  /** Answered here as done, without asking the browser (a client sets this up on connect, and Vyre owns the setting). */
  answer?: Obj;
  id?: number | string;
  msg?: Obj;
}

export function createGateState(): GateState {
  return { seen: new Set() };
}

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function allowedUrl(raw: string): boolean {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(raw.trim());
  return m !== null && URL_SCHEMES.has(m[1].toLowerCase());
}

function see(state: GateState, value: unknown): void {
  if (typeof value !== "string" || value.length < MIN_COOKIE || state.seen.size >= MAX_SEEN) return;
  state.seen.add(value);
}

/** The values inside a Cookie, Set-Cookie or Authorization header. */
function seeHeader(state: GateState, name: string, value: unknown): void {
  if (typeof value !== "string") return;
  if (name === "authorization") {
    see(state, value.replace(/^\s*\S+\s+/, ""));
    return;
  }
  for (const line of value.split("\n")) {
    const pairs = name === "set-cookie" ? line.split(";", 1) : line.split(";");
    for (const pair of pairs) see(state, pair.slice(pair.indexOf("=") + 1).trim());
  }
}

/** Take the cookie values out of the browser's own answer to Storage.getCookies. */
export function seeCookies(state: GateState, result: unknown): void {
  const list = isObj(result) && Array.isArray(result["cookies"]) ? result["cookies"] : [];
  for (const c of list) if (isObj(c)) see(state, c["value"]);
}

function redactHeaders(v: unknown, state: GateState): unknown {
  // Fetch gives headers as a list of {name, value}; Network as an object.
  if (Array.isArray(v)) {
    return v.map((h) => {
      if (!isObj(h) || typeof h["name"] !== "string" || !HEADER_KEYS.has(h["name"].toLowerCase())) return h;
      seeHeader(state, h["name"].toLowerCase(), h["value"]);
      return { ...h, value: "hidden" };
    });
  }
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, val] of Object.entries(v)) {
    const lk = k.toLowerCase();
    if (HEADER_KEYS.has(lk)) {
      seeHeader(state, lk, val);
      out[k] = "hidden";
    } else out[k] = val;
  }
  return out;
}

function redactHeadersText(v: unknown, state: GateState): unknown {
  if (typeof v !== "string") return v;
  return v.replace(/^([^\r\n:]+):([^\r\n]*)/gm, (line, name: string, value: string) => {
    const lk = name.trim().toLowerCase();
    if (!HEADER_KEYS.has(lk)) return line;
    seeHeader(state, lk, value.trim());
    return `${name.trim()}: hidden`;
  });
}

function redactCookie(v: unknown, state: GateState, depth: number): unknown {
  if (!isObj(v)) return redactTree(v, state, depth);
  const out: Obj = {};
  for (const [k, val] of Object.entries(v)) {
    if (k === "value") {
      see(state, val);
      out[k] = "hidden";
    } else out[k] = redactTree(val, state, depth + 1);
  }
  return out;
}

function redactTree(v: unknown, state: GateState, depth: number): unknown {
  if (depth > MAX_DEPTH) return "hidden";
  if (Array.isArray(v)) return v.map((x) => redactTree(x, state, depth + 1));
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, val] of Object.entries(v)) {
    const lk = k.toLowerCase();
    if (lk === "headers" || lk === "responseheaders") out[k] = redactHeaders(val, state);
    else if (lk === "headerstext" || lk === "requestheaderstext") out[k] = redactHeadersText(val, state);
    else if (lk === "cookies") out[k] = Array.isArray(val) ? val.map((c) => redactCookie(c, state, depth + 1)) : redactCookie(val, state, depth + 1);
    else if (lk === "cookie") out[k] = redactCookie(val, state, depth + 1);
    else out[k] = redactTree(val, state, depth + 1);
  }
  return out;
}

function secretForms(values: Iterable<string>): string[] {
  const forms = new Set<string>();
  for (const raw of values) {
    if (typeof raw !== "string" || raw.length < 3) continue;
    forms.add(raw);
    for (const f of [encodeSafe(raw), decodeSafe(raw), Buffer.from(raw, "utf8").toString("base64")]) if (f !== null && f.length >= 3) forms.add(f);
  }
  return [...forms].sort((a, b) => b.length - a.length);
}

function encodeSafe(s: string): string | null {
  try {
    return encodeURIComponent(s);
  } catch {
    return null;
  }
}

function decodeSafe(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

function scrubText(t: string, forms: readonly string[]): string {
  for (const f of forms) if (t.includes(f)) t = t.split(f).join("hidden");
  return t;
}

/** A body the browser sends in base64 (Network and Fetch getResponseBody, IO.read): looked through as text, and sent back as it came when nothing was in it. */
function scrubBase64(data: string, forms: readonly string[]): string {
  const text = Buffer.from(data, "base64").toString("latin1");
  const clean = scrubText(text, forms.map((f) => Buffer.from(f, "utf8").toString("latin1")));
  return clean === text ? data : Buffer.from(clean, "latin1").toString("base64");
}

function scrubValue(v: unknown, forms: readonly string[], depth: number): unknown {
  if (forms.length === 0) return v;
  if (typeof v === "string") return scrubText(v, forms);
  if (depth > MAX_DEPTH) return "hidden";
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, forms, depth + 1));
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, val] of Object.entries(v)) out[k] = scrubValue(val, forms, depth + 1);
  if (v["base64Encoded"] === true) for (const k of ["body", "data"]) if (typeof v[k] === "string") out[k] = scrubBase64(v[k] as string, forms);
  return out;
}

/** Decide what the agent's command may do: forward it, answer it here, or refuse it with a clear answer. */
export function gateClientMessage(msg: Obj): ClientResult {
  const method = typeof msg["method"] === "string" ? msg["method"] : "";
  const rawId = msg["id"];
  const id = typeof rawId === "number" || typeof rawId === "string" ? rawId : undefined;
  const params = isObj(msg["params"]) ? msg["params"] : {};
  const withId = id !== undefined ? { id } : {};
  const refuse = (reason: string): ClientResult => ({ forward: false, error: reason, ...withId });
  // Vyre collects this browser's downloads itself; a client asks for its own folder as it connects.
  if (method === "Browser.setDownloadBehavior" || method === "Page.setDownloadBehavior") return { forward: false, answer: {}, ...withId };
  if (method === "Browser.close") return refuse("Closing the browser is not allowed here.");
  if (method === "DOM.setFileInputFiles") return refuse("Reading local files through the browser is not allowed. To put a file into a page's upload box, save it in Files and call the chrome_upload tool with its file id.");
  if (!ALLOWED.has(method)) return refuse(`${method || "That command"} is not allowed on this line.`);
  if (method === "Input.dispatchDragEvent") {
    const data = isObj(params["data"]) ? params["data"] : {};
    if (Array.isArray(data["files"]) && data["files"].length > 0) return refuse("Reading local files through the browser is not allowed.");
  }
  // A child session that is not flat carries its commands inside a message, where nothing here could read them.
  if ((method === "Target.attachToTarget" || method === "Target.setAutoAttach") && params["flatten"] !== true) return refuse("Only flat sessions (flatten: true) are allowed here.");
  if (method === "Target.createTarget" && params["browserContextId"] !== undefined) return refuse("Only the browser's own context can be used here.");
  if (method === "Target.createTarget" || method === "Page.navigate") {
    const url = typeof params["url"] === "string" ? params["url"] : method === "Target.createTarget" ? "about:blank" : "";
    if (!allowedUrl(url)) return refuse("Only web pages can be opened here, not local files or browser pages.");
  }
  return { forward: true, msg };
}

/** Clean one answer or event from the browser before the agent sees it. */
export function gateServerMessage(msg: Obj, state: GateState, secrets: readonly string[]): Obj {
  const redacted = redactTree(msg, state, 0) as Obj;
  return scrubValue(redacted, secretForms([...secrets, ...state.seen]), 0) as Obj;
}
