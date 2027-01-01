// The Chrome tools of an agent computer (spec 2.7; Vyre for Chrome signed in as the agent): read a page as a tree with refs, act, type, fill, open, tabs, wait, screenshot, eval, console, net, inspect,
// state, status, stop, resume, send, batch, plan, api, sources. Each is a request to agentd (common.ts); what this file adds is what must hold before the request leaves and the shape of the answer.
//
// Held items: agentd holds a send, a post or a payment instead of doing it and answers `heldId`. Only chrome_send releases it, and that capability is behind the Gate (the person approves).
// chrome_batch therefore refuses every tool the Gate or the risk class would treat differently from a plain step (send, api, eval, batch itself, stop, resume): a batch can never do what its parts
// could not do alone. #Handle.field references go to agentd untouched; it substitutes them on the computer and reports the values it used, which are scrubbed from every answer (common.ts).
import type { ComputerRow } from "../../projections.ts";
import { onPreview, pagePath, PREVIEW_TAB } from "../../sbrowser/preview-host.ts";
import { documentNetwork } from "../../../../lib/document-network.ts";
import { spaceNet } from "../../../../lib/space-reach.ts";
import { LIMIT, PROVIDERS, createLimiter, readPage, searchWeb } from "../../../../lib/web-read.ts";
import type { Provider } from "../../../../lib/web-read.ts";
import { searchHost } from "../../search-host.ts";
import { rememberSearchUrls, webTurnKey } from "../../../../lib/web-turns.ts";
import type { FetchDeps } from "../../../../lib/public-fetch.ts";
import { holdsHandedOutSecret } from "../../projections.ts";
import { scan } from "../../../../lib/secret-scrub.ts";
import { maskValue } from "../record.ts";
import { personalChrome, raise } from "../../projections.ts";
import { cardDigest } from "../../../../lib/chrome-card-digest.ts";
import type { CompCtx } from "../../projections.ts";
import { MY_CHROME, pageOf, call, clip, defined, keepShot, prepare, run, shape, siteOf, whereOf } from "./common.ts";
import { turnMessageAgeMs } from "./my-chrome-ask.ts";
import { guarded, openAbout, sizeAbout, specFor } from "./guard.ts";
import type { ToolAnswer, ToolArgs, ToolSpec } from "./common.ts";

interface Base {
  computerId?: string | undefined;
  inMyChrome?: boolean | undefined;
  tabId?: string | undefined;
  /** The step of a script this act is (guard.ts actKey). */
  step?: string | undefined;
}
const HTTP = /^https?:\/\//i;
const needRef = (ctx: CompCtx, ref: unknown, what: string): string => {
  if (typeof ref !== "string" || ref.trim() === "")
    raise(ctx, "validation.bad_input", `Name the element to ${what}: use a ref from chrome_snapshot.`);
  return ref;
};
// ---- reading

export async function snapshot(ctx: CompCtx, input: Base & { selector?: string; format?: "tree" | "text" }) {
  const out = await run(
    ctx,
    input,
    { name: "chrome_snapshot", caption: null },
    defined({ tabId: input.tabId, selector: input.selector, format: input.format }),
  );
  return shape(ctx, "chrome_snapshot", out, { url: "s", title: "s", tree: "s", truncated: "b" });
}

export async function screenshot(ctx: CompCtx, input: Base & { ref?: string; fullPage?: boolean; fromPx?: number }) {
  const spec: ToolSpec = { name: "chrome_screenshot", caption: null };
  // a picture of one element (with a ref) is that element's own rectangle: fromPx only moves the start of a whole-page picture
  const fromPx = input.fullPage === true && input.ref === undefined && typeof input.fromPx === "number" ? input.fromPx : undefined;
  const args = defined({ tabId: input.tabId, ref: input.ref, fullPage: input.fullPage, fromPx });
  let computer: ComputerRow;
  let out: ToolAnswer;
  if (input.tabId === PREVIEW_TAB) {
    out = await onPreview(ctx, input, spec.name, args);
    computer = { computerId: ctx.principal.id, agentId: ctx.principal.id } as unknown as ComputerRow;
  } else {
    const r = await prepare(ctx, whereOf(input), spec);
    if (!r) raise(ctx, "validation.bad_input", "The computer is asleep.");
    computer = r.computer;
    out = await call(ctx, r, spec, args);
  }
  const kept = await keepShot(ctx, computer, "chrome_screenshot", out, {
    ...(fromPx !== undefined ? { fromPx } : {}),
  });
  // the first answer after the browser was reopened says so (browserStep) and so does the first call in a person's own profile; a picture scaled to fit says so too
  const notes = [typeof out["note"] === "string" ? out["note"] : "", kept.note ?? ""].filter((x) => x !== "").join(" ");
  const { note: _scaled, ...shot } = kept; // the page size and scale stay in the answer
  return { ...shot, ...(out["reopened"] === true ? { reopened: true } : {}), ...(notes ? { note: notes } : {}) };
}

export async function consoleMessages(ctx: CompCtx, input: Base & { level?: string; limit?: number }) {
  const out = await run(
    ctx,
    input,
    { name: "chrome_console", caption: null },
    defined({ tabId: input.tabId, level: input.level, limit: input.limit }),
  );
  return shape(ctx, "chrome_console", out, { messages: "a" });
}

export async function net(ctx: CompCtx, input: Base & { filter?: string; bodies?: boolean; limit?: number }) {
  const out = await run(
    ctx,
    input,
    { name: "chrome_net", caption: null },
    defined({ tabId: input.tabId, filter: input.filter, bodies: input.bodies, limit: input.limit }),
  );
  const got = shape(ctx, "chrome_net", out, { requests: "a" });
  // Bodies are masked by key (a token in a JSON body) on top of the scrub of known Vault values; a body that is not JSON passes the scrub only.
  got["requests"] = (got["requests"] as unknown[]).map((q) => {
    if (typeof q !== "object" || q === null) return q;
    const r = { ...(q as Record<string, unknown>) };
    if (input.bodies !== true) delete r["body"];
    else if (typeof r["body"] === "string") {
      try {
        r["body"] = JSON.stringify(maskValue(JSON.parse(r["body"])));
      } catch {
        /* not JSON */
      }
    }
    return r;
  });
  return got;
}

export async function inspect(ctx: CompCtx, input: Base & { ref: string }) {
  const out = await run(
    ctx,
    input,
    { name: "chrome_inspect", caption: null },
    defined({ tabId: input.tabId, ref: needRef(ctx, input.ref, "inspect") }),
  );
  return shape(ctx, "chrome_inspect", out, { element: "o" });
}

export async function state(ctx: CompCtx, input: Base) {
  const out = await run(ctx, input, { name: "chrome_state", caption: null }, defined({ tabId: input.tabId }));
  return shape(ctx, "chrome_state", out, { url: "s", title: "s", loading: "b", downloads: "a?" });
}

/**
 * The open held cards in the person's own Chrome, for the side panel. A person sees every card in their own Chrome; an agent sees only its own, in the Chrome of the person it works for. The Chrome that
 * answers is the one signed in as that person (the port checks it), so one person never reads another's cards. What comes back is rebuilt field by field: no body and no header can pass through.
 */
export async function held(ctx: CompCtx) {
  const person = ctx.principal.kind === "person" ? ctx.principal.id : ctx.actingFor;
  const port = personalChrome();
  if (!port || !person || !(await port.available({ space: ctx.space, person }))) return { connected: false, cards: [] };
  let raw: Record<string, unknown>;
  try {
    raw = await port.call({
      tool: "chrome_held",
      args: { all: ctx.principal.kind === "person" },
      agent: { id: ctx.principal.id, name: ctx.principal.id },
      space: ctx.space,
      person,
      timeoutMs: 10_000,
    });
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    if (code === "offline" || code === "timeout") return { connected: false, cards: [] };
    raise(ctx, "validation.bad_input", e instanceof Error ? e.message.slice(0, 200) : "Your Chrome did not answer.");
  }
  const text = (v: unknown, n: number): string => (typeof v === "string" ? v.slice(0, n) : "");
  const rows = Array.isArray(raw["cards"]) ? (raw["cards"] as unknown[]) : [];
  const cards = (await Promise.all(rows.slice(0, 50).map(async (r) => {
    if (typeof r !== "object" || r === null) return [];
    const c = r as Record<string, unknown>;
    const kind = c["kind"] === "payment" || c["kind"] === "delete" || c["kind"] === "script" ? c["kind"] : "send";
    const agent = typeof c["agent"] === "object" && c["agent"] !== null ? (c["agent"] as Record<string, unknown>) : {};
    const requests = (Array.isArray(c["requests"]) ? (c["requests"] as unknown[]) : []).slice(0, 50).flatMap((q) => {
      if (typeof q !== "object" || q === null) return [];
      const x = q as Record<string, unknown>;
      return [{ method: text(x["method"], 10), host: text(x["host"], 200), path: text(x["path"], 300), other: x["other"] === true }];
    });
    if (typeof c["id"] !== "string" || c["id"] === "") return [];
    // what the person is shown, as a fingerprint their Allow carries back (lib/chrome-card-digest.ts)
    return [{ id: c["id"], kind, agent: { id: text(agent["id"], 80), name: text(agent["name"], 80) }, site: text(c["site"], 200), why: text(c["why"], 300), summary: text(c["summary"], 300), requests, expires: Number(c["expires"]) || 0, digest: await cardDigest(c) }];
  }))).flat();
  return { connected: true, cards: ctx.principal.kind === "person" ? await withTasks(ctx, cards) : cards };
}

/**
 * Tie each card to the agent's ask to send it. The ask is a held call to a Chrome send that names the card (computers.chrome.send, send_pay, send_delete): the Gate's hold for it has a task the person
 * decides (tasks.act approve to allow, gate.deny to refuse), so the panel needs both ids. A card nobody asked about yet has none. A Gate that cannot answer leaves the cards as they are.
 */
async function withTasks<T extends { id: string }>(ctx: CompCtx, cards: T[]): Promise<Array<T & { taskId?: string; holdId?: string }>> {
  if (cards.length === 0) return cards;
  let rows: Array<{ id?: unknown; taskId?: unknown; heldId?: unknown; capName?: unknown }> = [];
  try {
    rows = ((await ctx.call("gate.holds.list", { states: ["held"], limit: 200 })) as { holds?: typeof rows }).holds ?? [];
  } catch {
    return cards; // standard-ok: the cards still show; only the decide buttons wait for the Gate
  }
  return cards.map((c) => {
    const h = rows.find((r) => r.heldId === c.id && typeof r.capName === "string" && r.capName.startsWith("computers.chrome.send") && typeof r.taskId === "string" && typeof r.id === "string");
    return h ? { ...c, taskId: String(h.taskId), holdId: String(h.id) } : c;
  });
}

/** Does not wake a sleeping computer: asleep means no browser, so nothing is connected and nothing is held. */
export async function status(ctx: CompCtx, input: Base) {
  const out = await run(
    ctx,
    input,
    {
      name: "chrome_status",
      caption: null,
      noWake: true,
      duringTakeover: true,
      asleep: { connected: false, paused: false, held: [] },
    },
    {},
  );
  const got = shape(ctx, "chrome_status", out, { connected: "b", paused: "b", held: "a" });
  got["held"] = (got["held"] as unknown[]).filter((x): x is string => typeof x === "string");
  return got;
}

export async function sources(ctx: CompCtx, input: Base) {
  const out = await run(ctx, input, { name: "chrome_sources", caption: null }, defined({ tabId: input.tabId }));
  return shape(ctx, "chrome_sources", out, { scripts: "a", endpoints: "a" });
}

// ---- the public web (documentation of the site being worked on)

/** Reads and searches per agent, per minute: an agent that loops stops after a few. */
const webLimit = createLimiter(LIMIT.n, LIMIT.windowMs);
/** The hosts of this Space's own address: never opened, so a page can never send the reader back at the Space it runs in. */
async function ownHosts(ctx: CompCtx): Promise<Set<string>> {
  const hosts = new Set<string>();
  try {
    const out = (await ctx.call("spaces.get", {})) as { space?: { address?: unknown } } | null;
    const a = out?.space?.address;
    if (typeof a === "string" && a !== "")
      hosts.add(new URL(/^[a-z]+:\/\//i.test(a) ? a : `https://${a}`).hostname.toLowerCase());
  } catch {
    /* no address to refuse: the private-address checks still hold */
  }
  return hosts;
}
async function webNet(ctx: CompCtx): Promise<FetchDeps> {
  const own = await ownHosts(ctx);
  const base = documentNetwork();
  // a read dials the addresses that were checked (a pinned connection); a plain fetch would look the name up again and could be sent somewhere else (DNS rebinding), so without one nothing is read
  if (!base || typeof base.connect !== "function")
    raise(
      ctx,
      "provider.unavailable",
      "This Space cannot read the web safely here: its network for public pages is not set up.",
    );
  return spaceNet(ctx, { ...base, refuseHost: (h: string) => own.has(h) || [...own].some((o) => h.endsWith(`.${o}`)) });
}
function webGate(ctx: CompCtx): void {
  if (!webLimit.take(`${ctx.principal.kind}:${ctx.principal.id}`))
    raise(ctx, "rate_limit.exceeded", "That is too many reads in a minute. Wait a little, then go on.");
}

export async function readWeb(ctx: CompCtx, input: { url: string }) {
  webGate(ctx);
  // an address that carries a value the Vault gave this agent (a key, a password) is never opened, approved or not: it would be sending the secret out in the path or the query
  if (holdsHandedOutSecret(String(input.url ?? "")))
    raise(
      ctx,
      "validation.bad_input",
      "That address carries a value from the Vault. Secrets are never sent in an address.",
    );
  const found = scan(String(input.url ?? "").slice(0, 4000));
  if (found.length > 0)
    raise(
      ctx,
      "validation.bad_input",
      `That address looks like it carries a secret (${found[0]}). Secrets are never sent in an address.`,
    );
  const r = await readPage(String(input.url ?? ""), await webNet(ctx));
  if (!r.ok) raise(ctx, "validation.bad_input", r.reason);
  return { url: r.url, title: r.title, text: r.text, truncated: r.truncated, source: r.source };
}

/** The Space's search service: the key-less default unless an admin chose Brave Search or Bing in Console and named the Vault handle of its key. The key is read for this call only and never returned. */
async function searchProvider(ctx: CompCtx): Promise<Provider> {
  const read = async (key: string): Promise<unknown> => {
    try {
      return ((await ctx.call("settings.get", { key })) as { row?: { value?: unknown } } | null)?.row?.value;
    } catch {
      return undefined;
    }
  };
  const kind = await read("search.provider");
  if (kind !== "brave" && kind !== "bing") return { kind: "default" };
  if (!(PROVIDERS as readonly string[]).includes(kind)) return { kind: "default" };
  const handle = String((await read("search.key")) ?? "").trim();
  const host = searchHost();
  let key = "";
  if (handle !== "" && host) {
    try {
      key = await host.secret(handle);
    } catch {
      key = "";
    }
  }
  if (key === "")
    raise(
      ctx,
      "provider.unavailable",
      "The search service chosen for this Space has no key it can use. An admin sets the key's Vault handle in Console, Settings.",
    );
  return { kind, key };
}

export async function searchWebTool(ctx: CompCtx, input: { query: string; site?: string | undefined }) {
  webGate(ctx);
  if (holdsHandedOutSecret(String(input.query ?? "")))
    raise(
      ctx,
      "validation.bad_input",
      "That search carries a value from the Vault. Secrets are never sent to a search service.",
    );
  // a query goes to the search service: nothing that looks like a secret leaves in it, and the reason says what it looked like
  const found = scan(String(input.query ?? "").slice(0, 4000), { bare: true });
  if (found.length > 0)
    raise(
      ctx,
      "validation.bad_input",
      `That search looks like it contains a secret (${found[0]}). Secrets are never sent to a search service.`,
    );
  const r = await searchWeb(String(input.query ?? ""), input.site, await webNet(ctx), await searchProvider(ctx));
  if (!r.ok) raise(ctx, r.kind ? "provider.unavailable" : "validation.bad_input", r.reason);
  // what this search showed the agent in this turn: chrome_read opens exactly these addresses without asking (never a host, never with more in the query)
  rememberSearchUrls(
    webTurnKey(ctx.principal.id, ctx.thread),
    r.results.map((x) => x.url),
  );
  return { query: r.query, results: r.results, source: r.source };
}

// ---- acting

export async function act(ctx: CompCtx, input: Base & { ref?: string; action: string; value?: string }) {
  const keyOrScroll = input.action === "press" || input.action === "scroll";
  const ref = keyOrScroll ? input.ref : needRef(ctx, input.ref, input.action.replace("_", " "));
  if ((input.action === "press" || input.action === "select") && (input.value === undefined || input.value === ""))
    raise(
      ctx,
      "validation.bad_input",
      `${input.action === "press" ? "Name the key to press" : "Name the option to select"}.`,
    );
  const out = await guarded(
    ctx,
    input,
    "chrome_act",
    defined({ tabId: input.tabId, ref, action: input.action, value: input.value }),
  );
  return shape(ctx, "chrome_act", out, { ok: "b", heldId: "s?", act: "s?", snapshot: "s?", downloads: "a?" });
}

export async function click(ctx: CompCtx, input: Base & { ref?: string; x?: number; y?: number; button?: string }) {
  const byRef = typeof input.ref === "string" && input.ref !== "";
  const byXY = Number.isInteger(input.x) && Number.isInteger(input.y);
  if (!byRef && !byXY) raise(ctx, "validation.bad_input", "Name the element by ref, or give x and y.");
  if (byXY && ((input.x as number) < 0 || (input.y as number) < 0))
    raise(ctx, "validation.bad_input", "x and y are inside the page: zero or more.");
  const out = await guarded(
    ctx,
    input,
    "chrome_click",
    defined({
      tabId: input.tabId,
      ref: byRef ? input.ref : undefined,
      x: byRef ? undefined : input.x,
      y: byRef ? undefined : input.y,
      button: input.button,
    }),
  );
  return shape(ctx, "chrome_click", out, { ok: "b", heldId: "s?", act: "s?", downloads: "a?" });
}

export async function type(ctx: CompCtx, input: Base & { ref?: string; text: string; submit?: boolean }) {
  if (typeof input.text !== "string") raise(ctx, "validation.bad_input", "Give the text to type.");
  if (input.text.length > 20_000) raise(ctx, "validation.bad_input", "That is too much to type in one call.");
  // The caption never carries the text (guard.ts specFor): it may be a secret or a #Handle.field the computer is about to fill.
  const out = await guarded(
    ctx,
    input,
    "chrome_type",
    defined({ tabId: input.tabId, ref: input.ref, text: input.text, submit: input.submit }),
  );
  return shape(ctx, "chrome_type", out, { ok: "b", heldId: "s?", act: "s?", downloads: "a?" });
}

export async function fill(ctx: CompCtx, input: Base & { fields: Array<{ ref: string; value: string }> }) {
  if (!Array.isArray(input.fields) || input.fields.length === 0)
    raise(ctx, "validation.bad_input", "Give at least one field to fill.");
  if (input.fields.length > 100) raise(ctx, "validation.bad_input", "That is too many fields for one call.");
  for (const f of input.fields) {
    needRef(ctx, f.ref, "fill");
    if (typeof f.value !== "string") raise(ctx, "validation.bad_input", "Every field needs a value.");
  }
  const out = await guarded(ctx, input, "chrome_fill", defined({ tabId: input.tabId, fields: input.fields }));
  return shape(ctx, "chrome_fill", out, { ok: "b", filled: "n" });
}

export async function open(
  ctx: CompCtx,
  input: { computerId?: string | undefined; inMyChrome?: boolean | undefined; url: string; newTab?: boolean; step?: string | undefined },
) {
  const path = typeof input.url === "string" && ctx.principal.kind === "agent" ? pagePath(input.url) : null;
  if (path !== null) {
    const page = shape(ctx, "chrome_open", await onPreview(ctx, input, "chrome_open", {}, { path }), { tabId: "s?", url: "s?", title: "s?" });
    return { ...page, note: PREVIEW_NOTE };
  }
  if (typeof input.url !== "string" || !HTTP.test(input.url))
    raise(ctx, "validation.bad_input", "Open an http or https address.");
  const out = await guarded(ctx, input, "chrome_open", defined({ url: input.url, newTab: input.newTab }), openAbout(input.url));
  const opened = shape(ctx, "chrome_open", out, { tabId: "s?", url: "s?", title: "s?", heldId: "s?", act: "s?", downloads: "a?" });
  // the browser answers a failed load with its own error page, which says nothing of why: a server on the agent's computer is the case that sent agents to install a browser of their own
  return String(opened.url ?? "").startsWith("chrome-error:") ? { ...opened, note: NOT_LOADED } : opened;
}
const PREVIEW_NOTE =
  'A private preview of your own file, with no network and no sign-ins. Look and try it with the browser tools and tabId "preview". Open the file again after you change it.';
const NOT_LOADED =
  "The page did not load. Check the address. Your browser runs apart from your own computer: it can't reach localhost or a server you started there. To look at a page of your own, open its .html file by path. If you could not look at the page, say so.";

export async function tabs(
  ctx: CompCtx,
  input: Base & { action: "list" | "use" | "find" | "new" | "close"; url?: string; site?: string },
) {
  if ((input.action === "use" || input.action === "close") && !input.tabId)
    raise(ctx, "validation.bad_input", `Name the tab to ${input.action}.`);
  if (input.action === "find" && (typeof input.site !== "string" || input.site.trim() === ""))
    raise(
      ctx,
      "validation.bad_input",
      "Name the site to find a tab for, as an address or a host such as mail.google.com.",
    );
  if (input.url !== undefined && !HTTP.test(input.url))
    raise(ctx, "validation.bad_input", "A new tab opens an http or https address.");
  const words: Record<string, string> = { use: "Switched tab", new: "Opened a new tab", close: "Closed a tab" };
  const spec: ToolSpec = {
    name: "chrome_tabs",
    caption: input.action === "list" || input.action === "find" ? null : () => words[input.action] ?? "Changed tabs",
  };
  const out = await run(
    ctx,
    input,
    spec,
    defined({
      action: input.action,
      tabId: input.tabId,
      url: input.url,
      site: input.action === "find" ? input.site?.trim().slice(0, 200) : undefined,
    }),
  );
  // a new tab for an address that changes something waits for a yes in the person's own Chrome: the answer is a held id, with no tabs yet
  if (typeof out["heldId"] === "string") return shape(ctx, "chrome_tabs", out, { heldId: "s?", act: "s?", why: "s?" });
  const got = shape(ctx, "chrome_tabs", out, { tabs: "a" });
  got["tabs"] = (got["tabs"] as unknown[]).map((t) =>
    shape(ctx, "chrome_tabs", t as ToolAnswer, { tabId: "s", url: "s", title: "s", active: "b" }),
  );
  return got;
}


export async function size(
  ctx: CompCtx,
  input: Base & { width?: number; height?: number; zoom?: number; reset?: boolean },
) {
  const validate = (): void => {
    const given = [input.width, input.height, input.zoom].filter((v) => v !== undefined).length;
    if (input.reset === true && given > 0)
      raise(ctx, "validation.bad_input", "To reset, leave out width, height and zoom.");
    if (input.reset !== true && given === 0)
      raise(ctx, "validation.bad_input", "Give a width, a height, or a zoom, or reset to go back.");
    const check = (name: string, v: number | undefined, lo: number, hi: number): void => {
      if (v === undefined) return;
      if (!Number.isInteger(v)) raise(ctx, "validation.bad_input", `${name} must be a whole number.`);
      if (v < lo || v > hi) raise(ctx, "validation.bad_input", `Use ${name} from ${lo} to ${hi}.`);
    };
    check("width", input.width, 200, 4000);
    check("height", input.height, 200, 4000);
    check("zoom", input.zoom, 25, 500);
  };
  const out = await guarded(
    ctx,
    input,
    "chrome_size",
    defined({
      tabId: input.tabId,
      width: input.width,
      height: input.height,
      zoom: input.zoom,
      reset: input.reset,
    }),
    sizeAbout(),
    validate,
  );
  return shape(ctx, "chrome_size", out, { width: "n", height: "n", zoom: "n" });
}

export async function wait(ctx: CompCtx, input: Base & { until: string; value?: string; timeoutMs?: number }) {
  if ((input.until === "text" || input.until === "selector") && !input.value)
    raise(ctx, "validation.bad_input", `Say which ${input.until} to wait for.`);
  if (input.until === "time" && !(Number(input.value) >= 0 && Number(input.value) <= 120_000))
    raise(ctx, "validation.bad_input", "Waiting for a time takes milliseconds, up to 120000, as the value.");
  const limit = input.timeoutMs ?? 30_000;
  const what: Record<string, string> = {
    load: "the page to load",
    text: "text",
    selector: "an element",
    network_idle: "the network to settle",
    time: "a moment",
  };
  const out = await run(
    ctx,
    input,
    { name: "chrome_wait", caption: () => `Waited for ${what[input.until] ?? input.until}`, timeoutMs: limit + 5_000 },
    defined({ tabId: input.tabId, until: input.until, value: input.value, timeoutMs: limit }),
  );
  return shape(ctx, "chrome_wait", out, { ok: "b", waitedMs: "n", downloads: "a?" });
}

export async function evaluate(ctx: CompCtx, input: Base & { expression: string }) {
  if (typeof input.expression !== "string" || input.expression.trim() === "")
    raise(ctx, "validation.bad_input", "Give the expression to run.");
  if (input.expression.length > 20_000) raise(ctx, "validation.bad_input", "That expression is too long.");
  // the plain script: an isolated world with no network and no navigation (eval-world.js); it cannot post from the signed-in page
  const out = await guarded(ctx, input, "chrome_eval", defined({ tabId: input.tabId, expression: input.expression }));
  return shape(ctx, "chrome_eval", out, { result: "j?", heldId: "s?", act: "s?" });
}

/** The script with the network, in the page's own world: it can post from the person's signed-in session, so the door holds it for a person unless a rule covers it. */
export async function evaluateNet(ctx: CompCtx, input: Base & { expression: string }) {
  if (typeof input.expression !== "string" || input.expression.trim() === "")
    raise(ctx, "validation.bad_input", "Give the expression to run.");
  if (input.expression.length > 20_000) raise(ctx, "validation.bad_input", "That expression is too long.");
  const out = await guarded(ctx, input, "chrome_eval_net", defined({ tabId: input.tabId, expression: input.expression }));
  return shape(ctx, "chrome_eval_net", out, { result: "j?", heldId: "s?", act: "s?" });
}

export async function plan(
  ctx: CompCtx,
  input: { computerId?: string | undefined; inMyChrome?: boolean | undefined; goal: string; steps?: string[] },
) {
  if (typeof input.goal !== "string" || input.goal.trim() === "")
    raise(ctx, "validation.bad_input", "Say what the plan is for.");
  const out = await run(
    ctx,
    input,
    { name: "chrome_plan", caption: () => `Plan: ${clip(input.goal, 120)}` },
    defined({ goal: input.goal.slice(0, 500), steps: input.steps?.slice(0, 30).map((s) => String(s).slice(0, 300)) }),
  );
  return shape(ctx, "chrome_plan", out, { ok: "b" });
}

// ---- stop, resume, send

export async function stop(
  ctx: CompCtx,
  input: { computerId?: string | undefined; inMyChrome?: boolean | undefined; reason?: string },
) {
  const out = await run(
    ctx,
    input,
    {
      name: "chrome_stop",
      caption: () => "Stopped the browser",
      noWake: true,
      duringTakeover: true,
      asleep: { stopped: true },
    },
    defined({ reason: input.reason?.slice(0, 300) }),
  );
  return shape(ctx, "chrome_stop", out, { stopped: "b" });
}

export async function resume(
  ctx: CompCtx,
  input: { computerId?: string | undefined; inMyChrome?: boolean | undefined },
) {
  const out = await run(
    ctx,
    input,
    { name: "chrome_resume", caption: () => "Resumed the browser", noWake: true, asleep: { resumed: false } },
    // in the person's own Chrome, whether the agent may go on after a Stop is decided there, from when the person last wrote to it: the Space says when (the agent cannot)
    whereOf(input) === MY_CHROME ? defined({ turnMessageAgeMs: await turnMessageAgeMs(ctx) }) : {},
  );
  return shape(ctx, "chrome_resume", out, { resumed: "b" });
}

/** Releases what agentd held. The Gate has already asked the person (the capability is `outward`, gate "send"); this only does it. */
const releaseAs =
  (act: "send" | "pay" | "delete") =>
  async (ctx: CompCtx, input: { computerId?: string | undefined; inMyChrome?: boolean | undefined; heldId: string }) => {
    if (typeof input.heldId !== "string" || input.heldId === "")
      raise(ctx, "validation.bad_input", "Give the id of the held item.");
    // the capability the door cleared says which act the hold must be: the extension refuses to release a payment under the send act, or a deletion under the pay act
    const out = await run(
      ctx,
      input,
      { name: "chrome_send", caption: () => "Sent what was waiting for approval", timeoutMs: 60_000 },
      { heldId: input.heldId, act },
    );
    return shape(ctx, "chrome_send", out, { sent: "b", taskId: "s?", downloads: "a?", result: "j?" });
  };
export const send = releaseAs("send");
export const sendPay = releaseAs("pay");
export const sendDelete = releaseAs("delete");

// ---- api

const SENSITIVE_HEADER =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token)$/i;

/** A call to the site's own backend with this browser's session. The Gate already held a non-GET call. The answer keeps no credential the site sent back. */
export async function api(
  ctx: CompCtx,
  input: {
    computerId?: string | undefined;
    inMyChrome?: boolean | undefined;
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: unknown;
  },
) {
  if (typeof input.url !== "string" || !HTTP.test(input.url))
    raise(ctx, "validation.bad_input", "Call an http or https address.");
  if (input.method === "GET" && input.body !== undefined) raise(ctx, "validation.bad_input", "A GET call has no body.");
  const args = defined({ method: input.method, url: input.url, headers: input.headers, body: input.body });
  // A non-GET is held by this capability's own gate. On an agent's own computer a GET runs. In the person's own Chrome the extension holds a GET whose address changes something (an unsubscribe, a
  // confirm, a pay or a delete by address) and answers with a held id.
  const out = await run(ctx, input, specFor("chrome_api", args), args);
  const got = shape(ctx, "chrome_api", out, { status: "n?", headers: "o?", body: "j?", heldId: "s?", act: "s?" });
  if (got["headers"] !== undefined) {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(got["headers"] as Record<string, unknown>))
      headers[k] = SENSITIVE_HEADER.test(k) ? "[masked]" : String(v);
    got["headers"] = headers;
  }
  if (got["body"] !== undefined) got["body"] = maskValue(got["body"]);
  return got;
}

// ---- batch

type StepFn = (ctx: CompCtx, input: any) => Promise<unknown>;
/** What a batch may run. Not here on purpose: send and api (Gate), eval (high risk, audited), stop and resume (control), batch (no nesting). */
const BATCHABLE: Readonly<Record<string, StepFn>> = {
  snapshot,
  act,
  click,
  type,
  fill,
  open,
  tabs,
  size,
  wait,
  screenshot,
  console: consoleMessages,
  net,
  inspect,
  state,
  plan,
  sources,
};

const messageOf = (e: unknown): string => {
  const shaped = e as { error?: { message?: string } } | null;
  return (shaped?.error?.message ?? (e instanceof Error ? e.message : "The step failed.")).slice(0, 300);
};

export async function batch(
  ctx: CompCtx,
  input: Base & { steps: Array<{ tool: string; args: Record<string, unknown> }> },
) {
  if (!Array.isArray(input.steps) || input.steps.length === 0)
    raise(ctx, "validation.bad_input", "Give at least one step.");
  if (input.steps.length > 50) raise(ctx, "validation.bad_input", "A batch has at most 50 steps.");
  const named = input.steps.map((s) =>
    String(s.tool)
      .replace(/^computers\.chrome\./, "")
      .replace(/^chrome_/, ""),
  );
  for (const n of named) {
    if (!Object.hasOwn(BATCHABLE, n))
      raise(
        ctx,
        "validation.bad_input",
        `chrome_batch cannot run "${n}". It runs ${Object.keys(BATCHABLE).join(", ")}.`,
        { tool: n },
      );
  }
  // The first step wakes the computer and settles who it is for; the rest run against it.
  const results: Array<{ tool: string; ok: boolean; result?: unknown; heldId?: string }> = [];
  for (let i = 0; i < input.steps.length; i++) {
    const name = named[i] as string;
    const args: ToolArgs = { ...(input.steps[i]?.args ?? {}) };
    delete args["computerId"];
    delete args["inMyChrome"];
    const stepInput = {
      ...args,
      ...(input.computerId ? { computerId: input.computerId } : {}),
      ...(input.inMyChrome === true ? { inMyChrome: true } : {}),
      ...(input.tabId && args["tabId"] === undefined ? { tabId: input.tabId } : {}),
    };
    try {
      const result = (await (BATCHABLE[name] as StepFn)(ctx, stepInput)) as Record<string, unknown>;
      const heldId = typeof result?.["heldId"] === "string" ? result["heldId"] : undefined;
      results.push({ tool: name, ok: true, result, ...(heldId ? { heldId } : {}) });
      if (heldId) break;
    } catch (e) {
      results.push({ tool: name, ok: false, result: { error: messageOf(e) } });
      break;
    }
  }
  return { results };
}
