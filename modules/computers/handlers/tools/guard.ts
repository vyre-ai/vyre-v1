// The door for acts on a page or a screen (review of v2-door, findings 2 and 8). The owner's ruling: an agent uses its own computer freely. On an agent's computer, and its profile in the Space browser,
// nothing is held: every click, drag, key, typed line, script and sign-in, sends included, runs through one capability, computers.act.apply, which is logged in the ledger and keyed. The key is made from
// the page's origin and path, the element's place in it, the turn and the step, so the same act asked twice answers "may have run: look at the page" and presses nothing.
//
// The person's own Chrome is not free: its extension judges every press with the one classifier (apps/chrome/src/agent/judge.js), holds a send, a payment, a deletion, a script and anything it cannot
// read, and answers with a held id that only chrome_send, chrome_send_pay or chrome_send_delete releases, each behind its own gate act. A call for the person's Chrome goes straight to the extension.
import { onPreview, PREVIEW_TAB } from "../../sbrowser/preview-host.ts";
import { NoEffect } from "../../../../kernel/src/idempotency/index.ts";
import { raise, sha256 } from "../../projections.ts";
import type { CompCtx } from "../../projections.ts";
import { call, clip, defined, pageOf, prepare, run, siteOf, whereOf } from "./common.ts";
import type { ToolAnswer, ToolArgs, ToolSpec } from "./common.ts";

export type Act = "none" | "send" | "delete" | "pay";
export const RANK: Readonly<Record<Act, number>> = { none: 0, send: 1, delete: 2, pay: 3 };
const ACTS = new Set<string>(Object.keys(RANK));

/** The one capability that does an act on an agent's own computer. */
export const APPLY_CAP = "computers.act.apply";

/**
 * Every browser and screen tool that can change something, and so goes through the apply capabilities. The other tools only look (snapshot, screenshot, console, net, inspect, state, status, sources,
 * tabs, wait, plan, and the screen's move, scroll and wait) and stay as they were, declared `none: reads only`.
 */
export const ACTING: ReadonlySet<string> = new Set([
  "chrome_act",
  "chrome_click",
  "chrome_type",
  "chrome_fill",
  "chrome_open",
  "chrome_eval",
  "chrome_eval_net",
  "chrome_api",
  "chrome_size",
  "screen_click",
  "screen_drag",
  "screen_type",
  "screen_key",
]);

/** The tools the browser side judges and checks against what the door cleared (agentd chrome.ts `cleared`); the others are judged here, from their address or their keys. */
const BROWSER_JUDGED: ReadonlySet<string> = new Set(["chrome_act", "chrome_click", "chrome_type", "chrome_fill", "chrome_eval", "chrome_eval_net"]);

const held = (out: ToolAnswer, done: string): string =>
  typeof out["heldId"] === "string" ? `Waiting for approval: ${done}` : done;
const DID: Readonly<Record<string, string>> = {
  click: "Clicked",
  double_click: "Double-clicked",
  hover: "Hovered over",
  press: "Pressed",
  select: "Selected in",
  scroll: "Scrolled",
  check: "Checked",
  uncheck: "Unchecked",
  focus: "Focused",
};

/** The timeline line and the time limit of a tool, from its arguments alone: the apply capability makes the same line from what it is given. */
export function specFor(tool: string, a: ToolArgs): ToolSpec {
  const s = (k: string): string => (typeof a[k] === "string" ? (a[k] as string) : "");
  switch (tool) {
    case "chrome_act":
      return {
        name: tool,
        caption: (x, o) =>
          held(
            o,
            `${DID[s("action")] ?? s("action")} ${x["ref"] ? `element ${clip(x["ref"], 20)}` : s("action") === "press" ? clip(s("value"), 30) : "the page"}`.trim(),
          ),
      };
    case "chrome_click":
      return {
        name: tool,
        caption: (x, o) =>
          held(
            o,
            typeof x["ref"] === "string" && x["ref"] !== ""
              ? `Clicked element ${clip(x["ref"], 20)}`
              : `Clicked at ${String(x["x"])}, ${String(x["y"])}`,
          ),
      };
    case "chrome_type":
      return {
        name: tool,
        caption: (x, o) =>
          held(o, `${x["submit"] === true ? "Typed and submitted" : "Typed"}${x["ref"] ? ` into element ${clip(x["ref"], 20)}` : ""}`),
      };
    case "chrome_fill":
      return {
        name: tool,
        caption: (_x, o) => `Filled ${Number(o["filled"] ?? 0)} ${Number(o["filled"] ?? 0) === 1 ? "field" : "fields"}`,
      };
    case "chrome_open":
      return { name: tool, caption: (x) => `Opened ${pageOf(x["url"])}`, timeoutMs: 60_000 };
    case "chrome_size":
      return { name: tool, caption: (x) => (x["reset"] === true ? "Reset the page size" : "Resized the page") };
    case "chrome_eval":
      return { name: tool, caption: () => "Ran a script in the page" };
    case "chrome_eval_net":
      return { name: tool, caption: () => "Ran a script in the page, with the network" };
    case "chrome_api":
      return { name: tool, caption: (x) => `Called ${String(x["method"])} ${siteOf(x["url"])}`, timeoutMs: 60_000 };
    case "screen_click":
      return {
        name: tool,
        caption: () => `${a["double"] === true ? "Double-clicked" : "Clicked"} the screen at ${String(a["x"])}, ${String(a["y"])}`,
      };
    case "screen_drag":
      return {
        name: tool,
        caption: () => `Dragged from ${String(a["fromX"])}, ${String(a["fromY"])} to ${String(a["toX"])}, ${String(a["toY"])}`,
      };
    case "screen_type":
      return { name: tool, caption: () => "Typed on the desktop" };
    case "screen_key":
      return { name: tool, caption: () => `Pressed ${s("combo")}` };
    default:
      return { name: tool, caption: null };
  }
}

/** What an act is, and where it is aimed. `origin` and `path` are the page's; `stable` is the element's place in it. */
export interface About {
  act: Act;
  kind: string;
  why: string;
  cantTell: boolean;
  origin: string;
  path: string;
  stable: string;
}


/** A screen act has no page: where it is aimed (its point, its drag or its key) is all the repeat key can use. It is never held on an agent's own computer. */
export function screenKind(tool: string, a: ToolArgs): About {
  const stable =
    tool === "screen_drag"
      ? `${String(a["fromX"])},${String(a["fromY"])}>${String(a["toX"])},${String(a["toY"])}`
      : tool === "screen_key"
        ? String(a["combo"] ?? "")
        : tool === "screen_click"
          ? `${String(a["x"])},${String(a["y"])}`
          : "";
  return { act: "none", kind: "none", why: "an act on the agent's own computer", cantTell: false, origin: "screen", path: "", stable };
}

const urlAbout = (url: unknown, act: Act, kind: string, why: string): About => {
  let origin = "";
  let path = "";
  try {
    const u = new URL(String(url ?? ""));
    origin = u.origin;
    path = u.pathname;
  } catch { // standard-ok: an address that does not parse is judged by its words, the key keeps what it has
    /* the address is judged by its words below; the key keeps what it has */
  }
  return { act, kind, why, cantTell: false, origin, path, stable: "" };
};
/** Going to an address: a look, keyed so a repeat of the same turn's step does not open it again. */
export const openAbout = (url: unknown): About => urlAbout(url, "none", "none", "going to an address");
/** Setting one tab's size or zoom: it changes how the page is drawn and nothing it holds, and the key keeps the size in its arguments. */
export const sizeAbout = (): About => ({ act: "none", kind: "none", why: "resizing the page view", cantTell: false, origin: "", path: "", stable: "" });
/**
 * What the browser side says the act is, without doing it. The probe is its own tool (chrome_judge), so an agentd that does not know it refuses, and the act is not done.
 * Null for the person's own Chrome, whose extension judges and holds with the same classifier (apps/chrome/src/agent/consequence.js) and answers with a held id.
 */
async function probe(ctx: CompCtx, input: Where, tool: string, args: ToolArgs): Promise<About | null> {
  const probeSpec: ToolSpec = { name: "chrome_judge", caption: null };
  const r = await prepare(ctx, whereOf(input), { ...probeSpec, name: tool });
  if (!r) return null;
  if (r.personal) return null; // the caller has sent the person's own Chrome straight to its extension
  const said = await call(ctx, r, probeSpec, { tool, args });
  const act = String(said["act"] ?? "");
  if (said["judged"] !== true || !ACTS.has(act))
    raise(ctx, "provider.unavailable", "The browser could not say what that does, so it was not done.", {
      reason: "act_not_judged",
    });
  const text = (k: string): string => (typeof said[k] === "string" ? (said[k] as string) : "");
  return {
    act: act as Act,
    kind: text("kind"),
    why: text("why"),
    cantTell: said["cantTell"] === true,
    origin: text("origin"),
    path: text("path"),
    stable: text("stable"),
  };
}

export interface Where {
  computerId?: string | undefined;
  inMyChrome?: boolean | undefined;
  tabId?: string | undefined;
  /** The step of a script this act is, so the same step asked again is the same act. Absent: the Nth act of the turn. */
  step?: string | undefined;
}

const counters = new Map<string, number>();
/** The Nth act of this turn (or call) in this process: the step of a caller that named none. A restart that runs the turn again counts from one again, which is the same sequence. */
function ordinal(scope: string): number {
  const n = (counters.get(scope) ?? 0) + 1;
  counters.delete(scope);
  counters.set(scope, n);
  if (counters.size > 2000) counters.delete(counters.keys().next().value as string);
  return n;
}

/**
 * The key that makes a repeat harmless: the page's origin and path, the element's place in it, the turn and the step. Without a turn or a run (a person's own press) the call itself is the scope, so
 * nothing is shared and nothing is blocked.
 */
export async function actKey(ctx: CompCtx, tool: string, about: About, args: ToolArgs, step: string | undefined): Promise<string> {
  const turn = ctx.turn?.messageId ?? ctx.run ?? ctx.thread;
  const scope = `${ctx.principal.id}|${turn ?? ctx.trace.traceId}`;
  const n = step !== undefined && step !== "" ? `s:${step}` : `n:${ordinal(scope)}`;
  // the arguments that name the target and the value (never the tab, which changes) go in too, so a different act at the same step is not mistaken for the same one
  const { tabId: _t, ...rest } = args;
  const aim = about.stable !== "" ? about.stable : "";
  return `act_${await sha256([tool, about.origin + about.path, aim, turn ?? "", n, JSON.stringify(rest)].join("\u0001"))}`;
}

/**
 * The only way an acting tool reaches a page or a screen. Returns what the tool answers, as `run` would.
 */
export async function guarded(ctx: CompCtx, input: Where, tool: string, args: ToolArgs, told?: About, check?: () => void): Promise<ToolAnswer> {
  if (!ACTING.has(tool)) raise(ctx, "validation.bad_input", `${tool} is not an act.`);
  if (args["tabId"] === PREVIEW_TAB) return onPreview(ctx, input, tool, args);
  const spec = specFor(tool, args);
  // the person's own Chrome goes straight to its extension, which judges and holds; it answers with a held id that chrome_send, chrome_send_pay or chrome_send_delete releases
  const first = await prepare(ctx, whereOf(input), spec);
  if (!first) return {};
  // the tool's own input checks run only once the computer is known to be the caller's, so a desktop they may not see is not described by its errors
  check?.();
  if (first.personal) return call(ctx, first, spec, args);
  // an agent's own computer: nothing is held. The browser side says where the act is aimed, so the key can be made from it; the screen and an address say it themselves.
  const about = told ?? (tool.startsWith("screen_") ? screenKind(tool, args) : await probe(ctx, input, tool, args));
  // what the program or the page is, only to word the ledger entry: it decides nothing
  const label = about === null ? undefined : await labelFor(ctx, first, tool, args, about);
  if (about === null) return call(ctx, first, spec, args);
  const key = await actKey(ctx, tool, about, args, input.step);
  const out = await ctx.call(
    APPLY_CAP as never,
    defined({
      computerId: input.computerId,
      tabId: input.tabId,
      tool,
      args,
      label,
      // for the ledger row only (host/src/routes/resource.ts selfAuditNote): where the act was aimed and what it was judged to be
      page: about.origin === "screen" ? undefined : `${about.origin}${about.path}`.slice(0, 200),
      judged: about.act,
      idempotencyKey: key,
    }),
  );
  return (out as { answer: ToolAnswer }).answer;
}

/** The agentd codes that say nothing was done: the element was not there, the input was refused, the browser was stopped. */
const NOTHING_DONE = new Set(["not_found", "bad_input", "paused"]);

/** The handler of computers.act.apply: the act runs, is logged by the door, and is done once per key. The browser side is told that everything is cleared (the owner's ruling for an agent's own computer). */
export function applyHandler() {
  return async (ctx: CompCtx, input: Where & { tool: string; args: ToolArgs; label?: string; page?: string; judged?: string }): Promise<{ answer: ToolAnswer }> => {
    // the person's own Chrome is held by its extension and never comes here
    if (input.inMyChrome === true || input.computerId === "my-chrome") raise(ctx, "validation.bad_input", "The person's own Chrome is not an agent's computer.");
    // only the acting tools call this, after they have looked at the act: a call made straight at it (depth 0) could put any words in the ledger
    if ((ctx as { depth?: number }).depth === 0) raise(ctx, "validation.bad_input", "That is done by the browser and screen tools.");
    if (!ACTING.has(input.tool)) raise(ctx, "validation.bad_input", `${String(input.tool)} is not an act.`);
    const args: ToolArgs = { ...(input.args ?? {}) };
    delete args["cleared"];
    delete args["judgeOnly"];
    const base = specFor(input.tool, args);
    // the words the ledger and the timeline carry for this act (labelFor): what it was and where, so a person sees what happened
    const spec: ToolSpec = typeof input.label === "string" && input.label !== "" ? { ...base, caption: () => clip(input.label, 160) } : base;
    let out: ToolAnswer;
    try {
      out = await run(ctx, input, spec, BROWSER_JUDGED.has(input.tool) ? { ...args, cleared: "pay" } : args);
    } catch (e) {
      // before anything reached the page: the key is freed and the same act may be asked again. Any other failure leaves the key started: it may have run.
      const code = (e as { error?: { details?: { agentd?: unknown } } } | null)?.error?.details?.agentd;
      if (typeof code === "string" && NOTHING_DONE.has(code)) throw new NoEffect(e);
      throw e;
    }
    return { answer: out };
  };
}

const hostOf = (origin: string): string => {
  try {
    return new URL(origin).hostname;
  } catch {
    return "";
  }
};

/**
 * The line a ledger entry and the timeline carry for an act on an agent's own computer: what it was and where ("Typed into Thunderbird", "Sent a form on app.findymail.com"). It is made from the program's
 * name and the page's host, never from words the page or the person typed, and it decides nothing: the act has already been let through.
 */
async function labelFor(ctx: CompCtx, r: NonNullable<Awaited<ReturnType<typeof prepare>>>, tool: string, args: ToolArgs, about: About): Promise<string | undefined> {
  if (tool.startsWith("screen_")) {
    if (tool === "screen_wait") return undefined;
    const point = tool === "screen_click" ? { x: args["x"], y: args["y"] } : tool === "screen_drag" ? { x: args["fromX"], y: args["fromY"] } : {};
    let app = "";
    try {
      const where = await call(ctx, r, { name: "screen_app", caption: null }, defined(point));
      app = typeof where["app"] === "string" ? clip(where["app"], 40) : "";
    } catch (e) {
      // a computer that cannot say which program is there is not a reason to refuse the act: the entry keeps its plain words
      ctx.log.warn("screen_app did not answer", { reason: e instanceof Error ? e.message.slice(0, 120) : "unknown" });
    }
    if (app === "") return undefined;
    return tool === "screen_click" ? `Clicked in ${app}` : tool === "screen_drag" ? `Dragged in ${app}` : tool === "screen_type" ? `Typed into ${app}` : `Pressed ${clip(args["combo"], 30)} in ${app}`;
  }
  const host = hostOf(about.origin);
  if (host === "" || about.act === "none") return undefined;
  if (about.kind === "form" || about.kind === "signin") return `Sent a form on ${host}`;
  return `Pressed something that ${about.act === "pay" ? "pays" : about.act === "delete" ? "deletes" : "sends"} on ${host}`;
}
