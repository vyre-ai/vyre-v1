// Automation definitions (spec 2.12, 3.7; ARCH 7.7): create, update with versions, validation against the step and trigger catalogue, Groups, followers, alerts,
// webhook URL, Promote to the Space with its access diff, and the Personal copy. Starting Runs and the trigger consumer are in triggers.ts.
// DECISION: a new Automation is a draft. It turns on only when validate finds no error; saving a definition with errors is allowed while it is not on, refused while it is.
// A pasted secret is refused in every status, including a draft. The connection holds it.
// DECISION: a definition change appends a version; a name or description change does not.
// DECISION: Promote keeps the id, history and versions, makes the Automation a Space one owned by the named person and run as its own Service principal. The access it was
// confirmed with is stored (automations_access) with the vault names it may use (automations_vault); subscription keys must be replaced by shared API keys first.
import { EMPTY } from "../templates.ts";
import { failureClause, lower } from "../../../lib/words/failure.ts";
import { rememberMadeIn } from "./trouble.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import { approvedFor, localServices } from "../../../lib/local-services.ts";
import { agentStanding } from "../../../lib/agent-asker.ts";
import { ownerAnswered, ownerAsked, ownerReleased } from "../../../lib/owner-asked.ts";
import { registry } from "../../../generated/registry.ts";
import {
  allAutomations,
  clean,
  defaultAlerts,
  emitAuto,
  findGroup,
  getAutomation,
  isOwner,
  listGroups,
  listVersions,
  carryChecked,
  markChecked,
  markDeleted,
  markRestored,
  me,
  newId,
  newSecret,
  out,
  page,
  changedBy,
  noteRunsAs,
  raise,
  readPolicy,
  saveAutomation,
  saveVersion,
  touch,
  versionById,
  dropDraft,
  versionDefinition,
  findDraft,
  draftShown,
  writeDraft,
} from "../projections.ts";
import { rememberAccountPicks } from "../accounts.ts";
import { buttonType, noButtonLine } from "../button.ts";
import { namesFor } from "../names.ts";
import { flowParts, flowSentence } from "../../../lib/flow-sentence.ts";
import { keeperOf, nextTimes, usesAi } from "../overview.ts";
import { failuresInRow } from "../failures.ts";
import { missedOf } from "../schedule/missed.ts";
import type { Missed } from "../schedule/missed.ts";
import { restartSchedule } from "../schedule/restart.ts";
import { readsOf, textsIn } from "../../../lib/flow-reads.ts";
import { shapeIssues } from "../shape.ts";
import { NEWS_SHAPE, listsNamed, readIssues } from "../reads.ts";
import { regrant, postsOf, sendersOf, shareSenders } from "../grants.ts";
import { accountUseIssues } from "../account-use.ts";
import { aiAccounts, refsOf } from "../ai-accounts.ts";
import type { AccountLite } from "../ai-accounts.ts";
import { guardKeySteps, recordStepHosts, changeableKeyIds } from "../key-steps.ts";
import { blockedKeySteps } from "../key-run.ts";
import { hookBase } from "../key-ref-port.ts";
import { publishAllowed } from "../connector-breadth.ts";
import { storedLevel } from "../connector-level.ts";
import { admit, contractOf } from "../val.ts";
import { containsSecret } from "../trust.ts";
import { missingMessage } from "../../../lib/words/step-missing.ts";
import { SKILL_NEEDS_TASK, asksForSkill } from "../../../lib/ai-skill-hint.ts";
import { isHostService, isPersonPress } from "../../../lib/trust.ts";
import type { Alerts, AutoCtx, Automation, Db, Definition, Grant, MadeFrom, Node, Policy } from "../projections.ts";
import { renamed } from "../name-marks.ts";
import { ONE, nameTold } from "../name-told.ts";
import { olderOf, onThePage, shownAuthors, versionWritten, writersOf } from "../authors.ts";
import { claimable, known } from "../unkept.ts";
import { findProposal, proposalOut } from "../proposals.ts";
import { HIDDEN, openAmong, shutAmong, versionsShown } from "../shut.ts";
import { refuseClosedFolder, refuseClosedReader, refuseClosedTemplate, refuseClosedWords } from "../shown-to.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ---- the catalogue ----

const STEPS = new Map(registry.steps.map((s) => [s.key, s] as const));
const TRIGGERS = new Map(registry.triggers.map((t) => [t.key, t] as const));
export interface Issue {
  nodeId?: string;
  severity: "error" | "warning";
  message: string;
}
interface Sender {
  id: string;
  channel: string;
  address: string;
  usable: boolean;
  why?: string;
}
const issue = (severity: Issue["severity"], message: string, nodeId?: string): Issue =>
  clean({ nodeId, severity, message });
const requiredOf = (schema: unknown): string[] => {
  const r = (schema as { required?: unknown } | null)?.required;
  return Array.isArray(r) ? r.filter((x): x is string => typeof x === "string") : [];
};
/** `{{ trigger.x }}` style values count as present: they are filled when the Run starts. */
const present = (v: unknown): boolean => v !== undefined && v !== null && v !== "";

function edges(n: Node): string[] {
  return [
    ...(n.next ?? []),
    ...(n.branches ?? []).map((b) => b.to),
    ...(n.onError?.mode === "route" && n.onError.route ? [n.onError.route] : []),
  ];
}

function laneEntries(n: Node): string[] {
  if (n.branches && n.branches.length > 0) return n.branches.map((b) => b.to ?? "");
  const raw = n.input?.["branches"];
  if (Array.isArray(raw) && raw.every((x) => typeof x === "string")) return raw;
  return [];
}

function afterIds(n: Node): string[] {
  if (n.key === "loop") return n.next ?? [];
  const lanes = laneEntries(n);
  if (n.branches && n.branches.length > 0) return lanes;
  if (n.key === "parallel" && lanes.length > 0) return lanes;
  return n.next ?? [];
}

function reached(byId: Map<string, Node>, from: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string): void => {
    if (!id || seen.has(id)) return;
    const n = byId.get(id);
    if (!n) return;
    seen.add(id);
    out.push(id);
    if (n.key === "loop") {
      const body = laneEntries(n)[0];
      if (body) walk(body);
    }
    for (const s of afterIds(n)) walk(s);
  };
  walk(from);
  return out;
}

function joinId(byId: Map<string, Node>, n: Node): string | null {
  const heads = laneEntries(n).filter((id) => id.length > 0);
  if (heads.length < 2) return null;
  const sets = heads.map((h) => new Set(reached(byId, h)));
  for (const id of reached(byId, heads[0]!)) if (sets.every((s) => s.has(id))) return id;
  return null;
}

// The host refuses a Loop whose body contains another Loop. The body starts at the first branch and stops at this Loop and at what follows it.
function loopBody(byId: Map<string, Node>, loop: Node): Node[] {
  const entry = laneEntries(loop)[0] ?? "";
  if (!entry) return [];
  const stop = new Set<string>([loop.id, ...(loop.next ?? [])]);
  const out: Node[] = [];
  const seen = new Set<string>();
  const walk = (id: string): void => {
    if (!id || seen.has(id) || stop.has(id)) return;
    const n = byId.get(id);
    if (!n) return;
    seen.add(id);
    out.push(n);
    if (n.key === "parallel") {
      const join = joinId(byId, n);
      if (join) walk(join);
      else for (const s of n.next ?? []) walk(s);
      return;
    }
    if (n.key === "loop") {
      for (const s of n.next ?? []) walk(s);
      return;
    }
    const lanes = laneEntries(n);
    if ((n.key === "if" || n.key === "paths") && lanes.some((lane) => lane.length > 0)) {
      for (const lane of lanes) walk(lane);
      for (const s of n.next ?? []) walk(s);
      return;
    }
    for (const s of afterIds(n)) walk(s);
  };
  walk(entry);
  return out;
}

// A stored row is the only tested level. An input claim of tested or draft is still a draft.
function connectorLevel(n: Node, db?: Db): "draft" | "tested" | undefined {
  if (db) {
    const stored = storedLevel(db, n.key);
    if (stored === "tested" || stored === "draft") return stored;
  }
  const level = n.input["connectorLevel"];
  if (level === "draft" || level === "tested") return "draft";
  return undefined;
}

const VAULT_HANDLE = /^#[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)?$/;
/** The HTTP request step: an https address (a template is checked when it runs), a method that fits its body, and a key that is a Vault handle, never a value. */
function httpIssues(id: string, have: Record<string, unknown>): Issue[] {
  const out: Issue[] = [];
  const method = typeof have["method"] === "string" ? have["method"].toUpperCase() : "";
  const url = have["url"];
  if (method !== "" && !["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method))
    out.push(issue("error", `${method} is not an HTTP request method this step sends.`, id));
  if (
    typeof url === "string" &&
    !url.includes("{{") &&
    !/^https:\/\//i.test(url.trim()) &&
    approvedFor(localServices(), url.trim()) === undefined
  )
    out.push(
      issue(
        "error",
        "An HTTP request address must start with https://, unless it is a service approved for this server.",
        id,
      ),
    );
  if ((method === "GET" || method === "HEAD") && (present(have["json"]) || present(have["text"])))
    out.push(issue("error", `${method} cannot carry a body.`, id));
  if (present(have["json"]) && present(have["text"]))
    out.push(issue("error", "An HTTP request carries a JSON body or a text body, not both.", id));
  const auth = have["auth"];
  if (auth !== undefined && auth !== null) {
    const a = (typeof auth === "object" && !Array.isArray(auth) ? auth : {}) as Record<string, unknown>;
    if (a["kind"] !== "bearer" && a["kind"] !== "basic" && a["kind"] !== "header")
      out.push(issue("error", "Auth is bearer, basic or a named header.", id));
    if (typeof a["handle"] !== "string" || !VAULT_HANDLE.test(a["handle"]))
      out.push(
        issue("error", "Auth needs a Vault handle such as #Acme_API. Pick the key in the Vault; do not paste it.", id),
      );
    if (a["kind"] === "basic" && !present(a["username"])) out.push(issue("error", "Basic auth needs a user name.", id));
    if (a["kind"] === "header" && !present(a["header"]))
      out.push(issue("error", "Auth by header needs the header name.", id));
  }
  return out;
}

/** The names to choose from, for an unknown one. The steps of other companies' apps are many, so they are named by their start. */
const stepChoices = (wrong: string): string =>
  `${/chat|message|notify|tell/i.test(wrong) ? " To post in a chat use post_message." : ""} The step names are: ${[...STEPS.keys()].filter((k) => !/^(google|ms|github)\./.test(k)).join(", ")}, and the google., ms. and github. steps in automations_steps_list.`;

/** The structural problems that make a definition unreadable: duplicate ids, references to nodes that do not exist, steps and triggers that are not in the catalogue. */
export function structuralIssues(def: Definition): Issue[] {
  const out: Issue[] = [];
  const ids = new Set<string>();
  for (const n of def.nodes) {
    if (ids.has(n.id)) out.push(issue("error", `Two steps share the id ${n.id}.`, n.id));
    ids.add(n.id);
  }
  for (const t of def.triggers)
    if (!TRIGGERS.has(t.key)) out.push(issue("error", `There is no trigger called ${t.key}. The triggers are: ${[...TRIGGERS.keys()].join(", ")}.`));
  for (const n of def.nodes) {
    if (!STEPS.has(n.key) && connectorLevel(n) === undefined)
      out.push(issue("error", `There is no step called ${n.key}.${stepChoices(n.key)}`, n.id));
    for (const to of edges(n))
      if (!ids.has(to)) out.push(issue("error", `This step points at ${to}, which does not exist.`, n.id));
  }
  for (const s of def.start ?? []) if (!ids.has(s)) out.push(issue("error", `The start step ${s} does not exist.`));
  return out;
}

/** Check a definition against the step and trigger catalogue: structure, missing inputs, steps nothing reaches, loops without a Loop step, triggers a Personal Space cannot use. */
export function validateDefinition(def: Definition, policy: Policy): Issue[] {
  const out = structuralIssues(def);
  const byId = new Map(def.nodes.map((n) => [n.id, n] as const));
  for (const t of def.triggers) {
    const d = TRIGGERS.get(t.key);
    if (d && !d.personalOk && policy.personalSpace) out.push(issue("error", `${d.title} needs a Team Space.`));
  }
  if (def.nodes.length === 0) out.push(issue("warning", "This Automation has no steps yet."));
  for (const r of readIssues(def)) out.push(issue("error", r.message, r.nodeId));
  for (const n of def.nodes) {
    const s = STEPS.get(n.key);
    if (!s) continue;
    const have = { ...(n.ai ?? {}), ...n.input } as Record<string, unknown>;
    for (const k of requiredOf(s.input))
      if (!present(have[k])) out.push(issue("error", missingMessage(s.title, n.key, k), n.id));
    if (n.key === "send_email" && !present(have["mailboxId"]))
      out.push(issue("error", "Send an email needs a mailbox.", n.id));
    if (n.key === "send_sms" && !present(have["numberId"]))
      out.push(issue("error", "Send a text needs a number.", n.id));
    if (n.key === "connector_request" && !present(have["connector"]))
      out.push(issue("error", "An authenticated request needs a connector.", n.id));
    if (n.key === "connector_request" && !present(have["action"]))
      out.push(issue("error", "An authenticated request needs an action.", n.id));
    if (n.key === "connector_request" && !present(have["connectionId"]))
      out.push(issue("error", "An authenticated request needs a connection.", n.id));
    if (n.key === "connector_request" && containsSecret(have["input"]))
      out.push(issue("error", "An authenticated request cannot hold a secret. Use the connection.", n.id));
    if (n.key === "http_request") out.push(...httpIssues(n.id, have));
    if (
      n.key === "ai" &&
      n.ai?.mode !== "task" &&
      have["mode"] !== "task" &&
      !(n.ai?.skills?.length ?? 0) &&
      asksForSkill(have["prompt"])
    )
      out.push(issue("warning", SKILL_NEEDS_TASK, n.id));
    if (n.key === "loop") {
      const max = have["maxIterations"];
      if (typeof max === "number" && max > 1000)
        out.push(issue("error", "A loop allows at most 1000 iterations.", n.id));
    }
    if (n.askBeforeSending !== undefined && s.effects !== "outward")
      out.push(issue("error", "Ask before sending applies only to a step that sends.", n.id));
    if (n.onError?.mode === "route" && !n.onError.route)
      out.push(issue("error", "On error: route needs a step to go to.", n.id));
  }
  const nested = new Set<string>();
  for (const n of def.nodes) {
    if (n.key !== "loop") continue;
    for (const inner of loopBody(byId, n)) {
      if (inner.key !== "loop" || nested.has(inner.id)) continue;
      nested.add(inner.id);
      out.push(issue("error", "A loop cannot contain another loop.", inner.id));
    }
  }
  const starts = (def.start && def.start.length ? def.start : def.nodes[0] ? [def.nodes[0].id] : []).filter((s) =>
    byId.has(s),
  );
  const seen = new Set<string>();
  const stack = [...starts];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const to of edges(byId.get(id)!)) if (byId.has(to)) stack.push(to);
  }
  for (const n of def.nodes) if (!seen.has(n.id)) out.push(issue("warning", "No path reaches this step.", n.id));
  // a cycle is fine only when it passes through a Loop step
  const state = new Map<string, 0 | 1 | 2>();
  const path: string[] = [];
  const dfs = (id: string): void => {
    state.set(id, 1);
    path.push(id);
    for (const to of edges(byId.get(id)!)) {
      if (!byId.has(to)) continue;
      const st = state.get(to) ?? 0;
      if (st === 0) dfs(to);
      else if (st === 1) {
        const cycle = path.slice(path.indexOf(to));
        if (!cycle.some((c) => byId.get(c)!.key === "loop"))
          out.push(issue("error", `This path loops back to ${to} without a Loop step.`, id));
      }
    }
    path.pop();
    state.set(id, 2);
  };
  for (const n of def.nodes) if ((state.get(n.id) ?? 0) === 0) dfs(n.id);
  if (hasPastedSecret(def)) out.push(issue("error", "A definition cannot hold a secret. Use a connection."));
  return out;
}

// `pageToken` is a normal cursor. The letters "token" inside it are not a secret field.
function pageTokenField(key: string): boolean {
  if (!/page[-_]?tokens?/i.test(key)) return false;
  const rest = key.replace(/page[-_]?tokens?/gi, "");
  return !containsSecret({ [rest || "ok"]: 1 });
}

/** A secret anywhere in the definition: a secret-like field, or a value that is a bearer, sk-, or key_ secret. */
function hasPastedSecret(value: unknown): boolean {
  if (typeof value === "string") return containsSecret(value);
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((item) => hasPastedSecret(item));
  return Object.entries(value as Record<string, unknown>).some(([key, item]) => {
    if (pageTokenField(key)) return hasPastedSecret(item);
    if (containsSecret({ [key]: 1 })) return true;
    return hasPastedSecret(item);
  });
}

export function refuseSecret(ctx: AutoCtx, def: Definition): void {
  if (!hasPastedSecret(def)) return;
  raise(ctx, "validation.bad_input", "A definition cannot hold a secret. Use a connection.", { reason: "secret" });
}
const hasErrors = (issues: readonly Issue[]): boolean => issues.some((i) => i.severity === "error");

// AI and Code are live steps. A draft may hold either. Turning the Automation on checks that this server can run them and that the AI step has an account to pay for it.
//   Run code needs the sandbox (steps.support says whether this server has it), and is refused with the reason where it does not.
//   An AI step in a Personal automation runs on its owner's own account (keyId may pick one); in a Space automation it needs a Space-shared key in keyId. The message names what to add.
interface Support {
  code: { available: boolean; reason?: string };
  ai: { available: boolean; reason?: string };
}
async function supportOf(ctx: AutoCtx): Promise<Support> {
  const none = { available: false, reason: "This server has not started the part that runs it." };
  if (!ctx.call) return { code: none, ai: none };
  try {
    const r = (await ctx.call("steps.support", {})) as Partial<Support> | null;
    return { code: r?.code ?? none, ai: r?.ai ?? none };
  } catch {
    return { code: none, ai: none };
  }
}

/** The apps whose steps are listed only when the app is connected: the step key's start, the app's name in words, and how connected is read. */
export const APP_STEPS = [
  { start: "google.", connector: "google" },
  { start: "ms.", connector: "microsoft" },
  { start: "github.", connector: "github" },
] as const;

/**
 * The apps connected on this Space that the caller may use (owner, 13 Nov 2026: "it should only show me the things that I have in vault and have access to"). Google and Microsoft are connections: the
 * list of connections is the product's own access check (a person sees the Space's connections and their own, nobody else's), and a connection still waiting to be finished is not connected. GitHub is
 * the caller's own GitHub, or the Space's app when the caller may read it. A check that cannot be made counts as not connected: nothing is listed that could not be used.
 */
export async function connectedApps(ctx: AutoCtx): Promise<{ apps: Set<string>; checked: boolean }> {
  const out = new Set<string>();
  if (!ctx.call) return { apps: out, checked: false };
  const call = ctx.call;
  let checked = true;
  const rows = await call("connections.list", { whose: "all", limit: 500 }).then(
    (r) => (r as { connections?: { connector?: unknown; state?: unknown }[] } | null)?.connections ?? [],
    () => {
      checked = false;
      return [];
    },
  );
  for (const c of rows) if (typeof c.connector === "string" && c.state !== "pending") out.add(c.connector);
  const mine = await call("github.me.status", {}).then(
    (r) => (r as { connected?: unknown } | null)?.connected === true,
    () => false,
  );
  const space = mine
    ? true
    : await call("github.installations.list", {}).then(
        (r) => ((r as { installations?: unknown[] } | null)?.installations ?? []).length > 0,
        () => false,
      );
  if (space) out.add("github");
  return { apps: out, checked };
}

/** The steps this server cannot run, or whose app is not connected for the caller, hidden from the catalogue. A step that is here but not yet usable is not hidden: its problem shows when it is turned on. */
async function hiddenSteps(ctx: AutoCtx, everyApp = false): Promise<{ hidden: Set<string>; checked: boolean }> {
  const s = await supportOf(ctx);
  // the editor of an existing Automation asks for every step (`all`): its steps keep their forms whoever opens it; only the picker is filtered
  const seen = everyApp
    ? { apps: new Set<string>(APP_STEPS.map((a) => a.connector)), checked: true }
    : await connectedApps(ctx);
  const apps = seen.apps;
  const unconnected = registry.steps
    .filter((st) => APP_STEPS.some((a) => st.key.startsWith(a.start) && !apps.has(a.connector)))
    .map((st) => st.key);
  return {
    hidden: new Set([...(s.code.available ? [] : ["code"]), ...(s.ai.available ? [] : ["ai"]), ...unconnected]),
    checked: seen.checked,
  };
}

const nameOf = (p: AccountLite): string => p.name ?? p.title;
/** A Space AI account, kept for automations, working and under its cap: what Automatic picks from (the resolver's own answer for the automation place). */
const paysForAutomations = (p: AccountLite): boolean => !p.mine && p.usable === true;

/** Why the AI steps of this definition cannot pay for their turns when it goes live, one issue per step. */
export async function aiAccountIssues(ctx: AutoCtx, kind: Automation["kind"], def: Definition): Promise<Issue[]> {
  const nodes = def.nodes.filter((n) => n.key === "ai");
  if (nodes.length === 0) return [];
  // an account the step itself names is the person's own choice for it, so a Space account is not checked against what it is kept for; the automation's own account and Automatic are
  const payer = kind === "space" ? "space" : "person";
  const forAutomation = await aiAccounts(ctx, { runsAs: payer });
  const forStep = def.nodes.some(
    (n) => n.key === "ai" && typeof ({ ...(n.ai ?? {}), ...n.input } as Record<string, unknown>)["keyId"] === "string",
  )
    ? await aiAccounts(ctx, { runsAs: payer, explicit: true })
    : forAutomation;
  const out: Issue[] = [];
  for (const n of nodes) {
    const have = { ...(n.ai ?? {}), ...n.input } as Record<string, unknown>;
    // the step's own account, else the automation's AI account and backup (Settings > AI account); neither is Automatic
    const own = typeof have["keyId"] === "string" && have["keyId"] !== "" ? have["keyId"] : undefined;
    const key = own ?? (def.ai?.keyId && def.ai.keyId !== "" ? def.ai.keyId : undefined);
    const backup =
      typeof have["backupKeyId"] === "string" && have["backupKeyId"] !== ""
        ? have["backupKeyId"]
        : own === undefined && def.ai?.backupKeyId
          ? def.ai.backupKeyId
          : undefined;
    const fromAutomation = own === undefined;
    const providers = own === undefined ? forAutomation : forStep;
    const pick = (ref: string): AccountLite | undefined => providers?.find((p) => refsOf(p).includes(ref));
    if (providers === null) {
      out.push(issue("error", "AI steps run on the agent runtime, which this server has not started.", n.id));
      continue;
    }
    if (kind === "space") {
      if (!key) {
        // Automatic: the cheapest Space AI account that is kept for automations
        if (!providers.some(paysForAutomations))
          out.push(
            issue(
              "error",
              "A Space AI step needs a Space AI account that pays for automations. An admin adds one in the Vault under AI accounts and ticks Automations, or you choose one in this step or in the automation's Settings.",
              n.id,
            ),
          );
        if (backup) {
          const b = pick(backup);
          if (!b)
            out.push(
              issue("error", `The backup AI account ${backup} is not in the Vault. Choose another in Settings.`, n.id),
            );
        }
        continue;
      }
      for (const ref of [key, ...(backup ? [backup] : [])]) {
        const p = pick(ref);
        if (!p)
          out.push(
            issue(
              "error",
              `The AI key ${ref} is not in the Vault. Add a Space-shared AI key and choose it in this step.`,
              n.id,
            ),
          );
        else if (p.mine)
          out.push(
            issue(
              "error",
              `The AI key ${nameOf(p)} belongs to one person. A Space automation needs a Space-shared AI key: share it with the Space in the Vault, or add one.`,
              n.id,
            ),
          );
        else if (p.usable === false)
          out.push(
            issue(
              "error",
              `${nameOf(p)}, the AI account chosen for ${fromAutomation ? "this automation" : "this step"}, cannot run it. ${p.why ?? "Fix it in AI settings or choose another."}`,
              n.id,
            ),
          );
      }
      continue;
    }
    if (key) {
      const p = pick(key);
      if (!p) {
        out.push(
          issue(
            "error",
            `The AI key ${key} is not in the Vault. Pick one of your AI accounts, or clear the choice to use your default.`,
            n.id,
          ),
        );
        continue;
      }
      if (p.usable === false)
        out.push(
          issue(
            "error",
            `${nameOf(p)} cannot run this step. ${p.why ?? "Fix it in AI settings or choose another."}`,
            n.id,
          ),
        );
      continue;
    }
    if (!providers.some((p) => p.usable === true))
      out.push(
        issue(
          "error",
          "This AI step runs on your own AI account and you have none that works on the server. Add an API key, or sign in with Claude or Codex and turn on Let the Space run work on my subscription, in AI settings.",
          n.id,
        ),
      );
  }
  return out;
}

/** What stops this definition going live because of the live steps in it. */
export async function liveStepIssues(ctx: AutoCtx, kind: Automation["kind"], def: Definition): Promise<Issue[]> {
  const out: Issue[] = [];
  if (def.nodes.some((n) => n.key === "code")) {
    const code = (await supportOf(ctx)).code;
    if (!code.available)
      for (const n of def.nodes)
        if (n.key === "code")
          out.push(
            issue("error", `Run code cannot be turned on here. ${code.reason ?? "This server has no sandbox."}`, n.id),
          );
  }
  return [...out, ...(await aiAccountIssues(ctx, kind, def)), ...(await agentStepIssues(ctx, kind, def))];
}

/**
 * The agent an AI step names must be one the person building the Automation could ask (Can use, as for a task), and never someone's Assistant: a Space Automation runs on its own access, so no
 * person's Assistant, and a Personal one only its owner's own (lead 12 Nov, rule 4). The step checks again when it runs (steps-core ai-step), since the agent may have changed since.
 */
export async function agentStepIssues(ctx: AutoCtx, kind: Automation["kind"], def: Definition): Promise<Issue[]> {
  if (!ctx.call) return [];
  const out: Issue[] = [];
  for (const n of def.nodes) {
    if (n.key !== "ai") continue;
    const cfg = { ...(n.input ?? {}), ...(n.ai ?? {}) } as Record<string, unknown>;
    const ids = new Set<string>();
    if (typeof cfg["agentId"] === "string" && cfg["agentId"] !== "") ids.add(cfg["agentId"]);
    for (const slot of ["assigned", "reviewer", "approver"]) {
      const w = cfg[slot] as { kind?: unknown; id?: unknown } | undefined;
      if (w && w.kind === "agent" && typeof w.id === "string") ids.add(w.id);
    }
    for (const agentId of ids) {
      const line = await agentRefusal(ctx, kind, agentId, me(ctx));
      if (line) {
        out.push(issue("error", line, n.id));
        break;
      }
    }
  }
  return out;
}

/** Why this Automation may not hand work to this agent, in a plain line, or null. Used at save (as the person saving) and at run. */
export async function agentRefusal(
  ctx: AutoCtx,
  kind: Automation["kind"],
  agentId: string,
  builder: string | undefined,
): Promise<string | null> {
  if (!ctx.call) return null;
  const got = (await ctx.call("agents.get", { agentId }).catch(() => null)) as {
    agent?: { kind?: string; ownerId?: string; name?: string };
  } | null;
  const a = got?.agent;
  if (!a) {
    // an agent deleted for good is never silently dropped from a step: the step asks for another one (one orange line, one button), and a Run refuses with the same line
    const gone = (await ctx.call("agents.erased", {}).catch(() => null)) as {
      agents?: Array<{ agentId: string }>;
    } | null;
    return gone?.agents?.some((g) => g.agentId === agentId) ? "AI step: choose an agent." : null; // any other missing agent is found where it matters, as before
  }
  const name = a.name ?? "That agent";
  if (a.kind === "assistant" && kind === "space")
    return `${name} is a person's own agent. A Space automation cannot give work to anyone's own agent: choose a team agent.`;
  if (a.kind === "assistant" && a.ownerId !== builder)
    return `${name} is someone else's agent. Choose your own agent or a team agent.`;
  if (ctx.principal.kind === "person") {
    const u = (await ctx.call("agents.outside.usable", { agentId }).catch(() => null)) as { usable?: boolean } | null;
    if (u?.usable === false)
      return `You cannot give ${name} work. Ask its owner to share it with you with Can use, or choose another agent.`;
  }
  return null;
}

/** Live publish runs admit() on every catalogue step. */
export function admissionIssues(def: Definition): Issue[] {
  const out: Issue[] = [];
  for (const n of def.nodes) {
    const step = STEPS.get(n.key);
    if (!step) continue;
    const verdict = admit(contractOf(step));
    if (verdict.stable) continue;
    for (const item of verdict.issues) out.push(issue("error", item.message, n.id));
  }
  return out;
}

function draftedActionIssues(def: Definition, db: Db): Issue[] {
  const out: Issue[] = [];
  for (const n of def.nodes) {
    const level = connectorLevel(n, db);
    if (level === undefined) continue;
    const verdict = publishAllowed(level);
    if (!verdict.ok) out.push(issue("error", verdict.reason, n.id));
  }
  return out;
}

/** Turn on says it plainly when a send step has nothing to send from, in the words the Inbox uses for the same sender. A person's own list decides: their access is what the Automation will get. */
export async function senderIssues(ctx: AutoCtx, def: Definition): Promise<Issue[]> {
  const steps = def.nodes.filter(
    (n) => (n.key === "send_email" && n.input?.["draftOnly"] !== true) || n.key === "send_sms",
  );
  if (steps.length === 0 || ctx.principal.kind !== "person" || !ctx.call) return [];
  let senders: Sender[];
  try {
    senders = ((await ctx.call("comms.senders.list", {})) as { senders: Sender[] }).senders;
  } catch {
    return [];
  } // no list, no verdict: the send itself still checks
  const out: Issue[] = [];
  const named = new Map(sendersOf(def).map((s) => [s.stepId, s.resource.id] as const));
  for (const n of steps) {
    const email = n.key === "send_email";
    const ofKind = senders.filter((s) => s.channel === (email ? "email" : "text"));
    const id = named.get(n.id);
    if (ofKind.length === 0)
      out.push(
        issue(
          "error",
          email
            ? "No mailbox is connected yet. Connect one in Console, Comms, then turn this on."
            : "No texting number is connected yet. Connect one in Console, Comms, then turn this on.",
          n.id,
        ),
      );
    else if (id === undefined)
      continue; // validation names the missing pick
    else {
      const s = ofKind.find((x) => x.id === id);
      if (!s)
        out.push(
          issue(
            "error",
            `You cannot send from the ${email ? "mailbox" : "number"} this step names. Pick another, or ask for access to it.`,
            n.id,
          ),
        );
      else if (!s.usable) out.push(issue("error", `${s.address} cannot send right now. ${s.why ?? ""}`.trim(), n.id));
    }
  }
  return out;
}

/** A company Automation posts only in open channels: it is in no closed one and in nobody's chat, so Turn on says so instead of every run failing. */
export async function postIssues(ctx: AutoCtx, kind: Automation["kind"], def: Definition): Promise<Issue[]> {
  if (kind !== "space" || ctx.principal.kind !== "person" || !ctx.call) return [];
  return (await postsOf(ctx, def))
    .filter((s) => s.channelId === null)
    .map((s) => issue("error", "A company automation can post only in an open channel you can post in yourself. Pick another channel for this step.", s.stepId));
}

export async function senders(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  const named = sendersOf(a.definition);
  if (named.length === 0 || !ctx.call) return { senders: [] };
  const known = await ctx.call("comms.senders.list", {}).then(
    (o) => (o as { senders: Sender[] }).senders,
    () => [] as Sender[],
  );
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const { resource } of named) {
    if (seen.has(resource.id)) continue;
    seen.add(resource.id);
    const s = known.find((x) => x.id === resource.id);
    out.push(
      clean({
        id: resource.id,
        channel: resource.type === "mailbox" ? "email" : "text",
        address: s?.address ?? resource.id,
        usable: s?.usable === true,
        why: s ? s.why : "You cannot see this sender.",
      }),
    );
  }
  return { senders: out };
}

async function blocksGoingLive(
  ctx: AutoCtx,
  kind: Automation["kind"],
  def: Definition,
  policy: Policy,
): Promise<Issue[]> {
  return [
    ...(await senderIssues(ctx, def)),
    ...(await postIssues(ctx, kind, def)),
    ...validateDefinition(def, policy),
    ...admissionIssues(def),
    ...draftedActionIssues(def, ctx.db),
    ...(await liveStepIssues(ctx, kind, def)),
  ];
}

// ---- reads ----

export async function get(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  await refuseClosedTemplate(ctx, a);
  const d = findDraft(ctx.db, a.id);
  const p = findProposal(ctx.db, a.id);
  // a run's page reads the version the run RAN on (pinned), not the definition as it is now
  const ran =
    typeof input.version === "number" && input.version !== a.version
      ? versionDefinition(ctx.db, a.id, input.version)
      : undefined;
  const authors = versionWritten(ctx.db, a.id, ran ? Number(input.version) : a.version)[0]?.authors;
  return {
    automation: ran ? { ...out(a), definition: ran } : out(a),
    ...(authors ? { authors: shownAuthors(authors) } : {}),
    ...(!ran && claimable(ctx.db, a.id, a.version, a.ownerId) ? { unkept: true } : {}),
    canEdit: await canChangeSpace(ctx, a),
    ...notRunning(ctx, a),
    reads: listsNamed(a.definition),
    ...(d ? { draftReads: listsNamed(d.definition) } : {}),
    ...(d ? { draft: draftShown(d) } : {}),
    ...(p ? { proposal: proposalOut(p) } : {}),
  };
}

/** Who may see an Automation: the owner, a follower, a service caller, or anyone the kernel lets view it. */
export function canView(ctx: AutoCtx, a: Automation): boolean {
  // the agent that created it stands behind it only for the people it belongs to (lib/agent-asker.ts)
  if (
    isTrustedService(ctx.principal) ||
    isOwner(ctx, a) ||
    a.followers.includes(me(ctx)) ||
    (a.createdBy === ctx.principal.id && agentStanding(ctx, (p) => p === a.ownerId || a.followers.includes(p)))
  )
    return true;
  return (
    !!ctx.authorize && ctx.authorize({ perm: null, level: "view" }, { type: "automation", id: a.id }).effect === "allow"
  );
}
/**
 * May the caller change or delete this Automation (owner ruling, 3 Nov 2026)? A Personal one: whoever the gateway let through. A Space one: the Space's owners and admins (Manage on the
 * Space), its accountable owner, the server itself, and a person or group given Edit on that automation itself. Everyone else, including a member whose Edit comes only from the Space, reads
 * it, runs it as its run permission allows, makes a personal copy, or asks an admin.
 */
export async function canChangeSpace(ctx: AutoCtx, a: Automation): Promise<boolean> {
  if (a.kind !== "space" || isTrustedService(ctx.principal) || isOwner(ctx, a) || !ctx.authorize) return true;
  if (ctx.authorize({ perm: null, level: "manage" }, { type: "space", id: ctx.space }).effect === "allow") return true;
  if (ctx.authorize({ perm: null, level: "manage" }, { type: "automation", id: a.id }).effect === "allow") return true;
  // Edit given on that automation itself (a person or one of their groups), not the Edit every member holds on the Space: the kernel's direct check, no inner read to be refused
  return (
    ctx.authorize({ perm: null, level: "edit", direct: true }, { type: "automation", id: a.id }).effect === "allow"
  );
}
/** Refuse a change to a Space Automation the caller may not change, before anything is written. */
export async function mustChange(ctx: AutoCtx, a: Automation): Promise<void> {
  if (!(await canChangeSpace(ctx, a)))
    raise(
      ctx,
      "permission.role_lacks_permission",
      "Owners and admins change Space automations. Make a personal copy, or ask an admin.",
      { reason: "space_automation" },
    );
}
export function visible(ctx: AutoCtx, a: Automation): Automation {
  if (!canView(ctx, a)) raise(ctx, "permission.not_found", "That automation is not available.");
  return a;
}

/** Why the last Run stopped. A code with no words of its own says what the Run itself said, as its row in Runs does. */
export function stoppedWhy(run: { errorCode?: string; summary?: string }): string {
  const byCode = failureClause(run.errorCode);
  const said = run.summary?.trim().replace(/\.$/, "");
  return byCode === failureClause("unknown") && said ? lower(said) : byCode;
}

async function runStats(
  ctx: AutoCtx,
  id: string,
): Promise<{ lastRun?: { runId: string; status: string; at: number; why?: string }; failedRuns: number }> {
  if (!ctx.call) return { failedRuns: 0 };
  try {
    const subject = { type: "automation", id };
    const last = (await ctx.call("runs.list", { scope: "subject", subject, kinds: ["automation"], limit: 1 })) as {
      runs?: { id: string; status: string; startedAt: number }[];
    } | null;
    const failed = (await ctx.call("runs.list", {
      scope: "subject",
      subject,
      kinds: ["automation"],
      statuses: ["failed"],
      limit: 1,
    })) as {
      total?: number;
    } | null;
    const r = last?.runs?.[0];
    // a list row does not say why, so the one that failed is read
    const got =
      r?.status === "failed"
        ? ((await ctx.call("runs.get", { runId: r.id }).catch(() => null)) as { run?: { errorCode?: string; summary?: string } } | null)
        : null;
    const why = got?.run ? stoppedWhy(got.run) : undefined;
    return clean({
      lastRun: r ? clean({ runId: r.id, status: r.status, at: r.startedAt, why }) : undefined,
      failedRuns: failed?.total ?? 0,
    });
  } catch {
    return { failedRuns: 0 };
  }
}

/** Does the sentence of this definition name a record type or a field? Only then are the Space's record types read for it. */
const namesRecords = (def: Definition): boolean =>
  def.triggers.some((t) => typeof (t.filter as { type?: unknown } | null | undefined)?.type === "string") ||
  def.nodes.some((n) => n.key === "records.create" || n.key === "records.update");

/** What keeps one that is on from doing its work: planned times without a run, and failures in a row. */
function notRunning(ctx: AutoCtx, a: Automation): { missed?: Missed; failedInRow?: number } {
  if (a.status !== "on") return {};
  const missed = missedOf(ctx.db, a.id);
  const failedInRow = failuresInRow(ctx.db, a);
  return { ...(missed ? { missed } : {}), ...(failedInRow > 0 ? { failedInRow } : {}) };
}

export async function list(ctx: AutoCtx, input: In): Promise<unknown> {
  const who = me(ctx);
  let rows = allAutomations(ctx.db).filter((a) => canView(ctx, a));
  if (input.section === "personal") rows = rows.filter((a) => a.kind === "personal" && a.ownerId === who);
  else if (input.section === "shared") rows = rows.filter((a) => a.kind === "personal" && a.ownerId !== who);
  else if (input.section === "space") rows = rows.filter((a) => a.kind === "space");
  if (input.folder) rows = rows.filter((a) => a.folderId === input.folder);
  if (input.groupId) rows = rows.filter((a) => a.groupId === input.groupId);
  if (input.status) rows = rows.filter((a) => a.status === input.status);
  if (typeof input.q === "string" && input.q.trim()) {
    const q = input.q.trim().toLowerCase();
    rows = await openAmong(ctx, rows.filter((a) => a.name.toLowerCase().includes(q))); // finding it by a word would tell the word
  }
  const p = page(rows, input.cursor, input.limit);
  const automations = [];
  // what each one does, in one sentence, with the Space's own names for its record types and fields (one read for the whole list)
  const names = p.rows.some((a) => namesRecords(a.definition)) ? await namesFor(ctx) : undefined;
  const now = ctx.now();
  const shut = await shutAmong(ctx, p.rows);
  for (const a of p.rows) {
    const s = await runStats(ctx, a.id);
    const hidden = shut.has(a.id);
    const parts = hidden ? undefined : flowParts(a.definition, names);
    automations.push(
      clean({
        id: a.id,
        name: hidden ? HIDDEN : a.name,
        kind: a.kind,
        groupId: a.groupId,
        ownerId: a.ownerId,
        status: a.status,
        version: a.version,
        triggers: hidden ? [] : a.definition.triggers.map((t) => t.key),
        updatedAt: a.updatedAt,
        lastRun: s.lastRun,
        failedRuns: s.failedRuns,
        ...notRunning(ctx, a),
        ...(hidden ? { missed: undefined } : {}), // the times it missed tell when it runs, like `next`
        sentence: hidden ? undefined : flowSentence(a.definition, names),
        when: parts?.when,
        does: parts?.does || undefined,
        usesAi: usesAi(a.definition),
        keeper: keeperOf(a),
        next: a.status === "on" && !hidden ? nextTimes(a.definition, now) : [],
      }),
    );
  }
  return clean({ automations, next: p.next, total: p.total });
}

/** A step that names an agent deleted for good asks for another one: one error on the step, the same source as every other needs-you line there (F77). */
async function goneAgentIssues(ctx: AutoCtx, def: Definition): Promise<Issue[]> {
  if (!ctx.call) return [];
  const ids = def.nodes.flatMap((n) => {
    const a =
      (n.ai as { agentId?: unknown } | undefined)?.agentId ?? (n.input as { agentId?: unknown } | undefined)?.agentId;
    return n.key === "ai" && typeof a === "string" && a !== "" ? [[n.id, a] as const] : [];
  });
  if (ids.length === 0) return [];
  const erased = (await ctx.call("agents.erased", {}).catch(() => null)) as {
    agents?: Array<{ agentId: string }>;
  } | null;
  const set = new Set((erased?.agents ?? []).map((g) => g.agentId));
  return ids.filter(([, a]) => set.has(a)).map(([id]) => issue("error", "AI step: choose an agent.", id));
}

/** A button trigger set to a record type that has no Button field: nothing can press it. */
async function buttonIssues(ctx: AutoCtx, def: Definition): Promise<Issue[]> {
  const type = def.triggers.some((t) => t.key === "button") ? buttonType(def) : undefined;
  const line = type ? await noButtonLine(ctx, type) : undefined;
  return line ? [issue("error", line)] : [];
}

/** A `{{journey.x}}` has to be a value some Journey carries: said at save, before the Run that would fail on it. Nothing is asked when no step reads one. */
export async function journeyValueIssues(ctx: AutoCtx, def: Definition): Promise<Issue[]> {
  const reads = def.nodes.flatMap((n) =>
    [...textsIn(n.input), ...textsIn(n.ai ?? {})].flatMap((t) =>
      readsOf(t)
        .filter((r) => r.root === "journey" && r.segs[0] !== undefined)
        .map((r) => ({ nodeId: n.id, text: r.text, key: r.segs[0]! })),
    ),
  );
  if (reads.length === 0 || !ctx.call) return [];
  let carried: { key: string; title: string }[];
  try {
    const got = (await ctx.call("journeys.list", {})) as {
      journeys?: { variables?: { key: string; title: string }[] }[];
    };
    carried = (got.journeys ?? []).flatMap((j) => j.variables ?? []);
  } catch {
    return [];
  }
  const keys = new Set(carried.map((v) => v.key));
  const seen = new Set<string>();
  const out: Issue[] = [];
  for (const r of reads) {
    if (keys.has(r.key) || seen.has(`${r.nodeId}:${r.text}`)) continue;
    seen.add(`${r.nodeId}:${r.text}`);
    out.push(
      issue(
        "error",
        carried.length
          ? `{{${r.text}}} is not a value any Journey carries. They carry ${[...new Set(carried.map((v) => v.title))].join(", ")}.`
          : `{{${r.text}}} reads a Journey value, and no Journey carries any yet.`,
        r.nodeId,
      ),
    );
  }
  return out;
}

/** A skill an AI step names has to be in the Space (or the step's agent): said at save, with the names that are. */
export async function skillIssues(ctx: AutoCtx, def: Definition): Promise<Issue[]> {
  const named = def.nodes.filter((n) => n.key === "ai" && (n.ai?.skills?.length ?? 0) > 0);
  if (named.length === 0 || !ctx.call) return [];
  const out: Issue[] = [];
  const have = new Map<string, Set<string>>();
  for (const n of named) {
    if (n.ai!.skills!.length > 5) out.push(issue("error", "A step can be given up to five skills.", n.id));
    const agent = n.ai?.agentId ?? "";
    if (!have.has(agent)) {
      try {
        const r = (await ctx.call("skills.list", agent ? { agentId: agent } : {})) as {
          skills?: { name: string; shadowedBy?: unknown; broken?: unknown; enabled?: boolean }[];
        };
        have.set(
          agent,
          new Set((r.skills ?? []).filter((s) => !s.shadowedBy && !s.broken && s.enabled !== false).map((s) => s.name)),
        );
      } catch {
        return [];
      }
    }
    const names = have.get(agent)!;
    for (const k of n.ai!.skills!)
      if (!names.has(k))
        out.push(
          issue(
            "error",
            `The skill "${k}" is not in this Space${names.size ? `. Skills: ${[...names].sort().slice(0, 8).join(", ")}` : ""}.`,
            n.id,
          ),
        );
  }
  return out;
}

async function refuseJourneyValues(ctx: AutoCtx, def: Definition): Promise<void> {
  const bad = [...(await journeyValueIssues(ctx, def)), ...(await skillIssues(ctx, def))];
  if (bad.length) raise(ctx, "validation.bad_input", bad[0]!.message, { issues: bad });
}

export async function validate(ctx: AutoCtx, input: In): Promise<unknown> {
  const def = input.definition as Definition;
  // a key-bearing step whose host was taken off its key's list shows before the next Run, with the line that Run would fail with
  const keyBlocked = Array.isArray(def?.nodes)
    ? (await blockedKeySteps(ctx, def.nodes)).map((b) => issue("error", b.line, b.nodeId))
    : [];
  const useBlocked = Array.isArray(def?.nodes) ? await accountUseIssues(ctx, def) : [];
  const gone = Array.isArray(def?.nodes) ? await goneAgentIssues(ctx, def) : [];
  const button = Array.isArray(def?.triggers) ? await buttonIssues(ctx, def) : [];
  const journeyValues = Array.isArray(def?.nodes)
    ? [...(await journeyValueIssues(ctx, def)), ...(await skillIssues(ctx, def))]
    : [];
  const issues = [
    ...validateDefinition(def, readPolicy(ctx.db)),
    ...keyBlocked,
    ...useBlocked,
    ...gone,
    ...button,
    ...journeyValues,
  ];
  return { ok: !hasErrors(issues), issues: told(ctx, issues) };
}
export async function triggersList(): Promise<unknown> {
  return {
    triggers: registry.triggers.map((t) => ({
      key: t.key,
      title: t.title,
      payload: t.payload,
      sample: t.sample,
      personalOk: t.personalOk,
      allowSelfTrigger: t.allowSelfTrigger,
    })),
  };
}
const SCHEMA_DEFS = (registry as unknown as { $defs?: Record<string, unknown> }).$defs ?? {};
/** Put each `$ref` of an input schema in place, so a client that has no `$defs` table (the step panel) can still draw a field for every property. The depth is capped, so a cycle ends. */
export function inlineRefs(schema: unknown, depth = 0): unknown {
  if (depth > 6 || !schema || typeof schema !== "object" || Array.isArray(schema)) return schema;
  const rec = schema as Record<string, unknown>;
  const ref = rec["$ref"];
  if (typeof ref === "string") {
    const hit = SCHEMA_DEFS[ref.replace(/^#\/\$defs\//, "")];
    return hit === undefined ? schema : inlineRefs(hit, depth + 1);
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (k === "properties" && v && typeof v === "object")
      out[k] = Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([name, p]) => [name, inlineRefs(p, depth + 1)]),
      );
    else if (k === "items") out[k] = inlineRefs(v, depth + 1);
    else out[k] = v;
  }
  return out;
}

export async function stepsList(ctx: AutoCtx, input: In): Promise<unknown> {
  const { hidden, checked } = await hiddenSteps(ctx, input.all === true);
  const steps = registry.steps.filter((s) => !hidden.has(s.key) && (!input.category || s.category === input.category));
  return {
    steps: steps.map((s) =>
      clean({
        key: s.key,
        title: s.title,
        category: s.category,
        kind: s.kind,
        input: inlineRefs(s.input),
        output: s.output,
        effects: s.effects,
        gateAct: s.gateAct,
      }),
    ),
    ...(checked ? {} : { checked: false }),
  };
}

// ---- create, update, versions ----

/** `draft`: it is off or only a draft, so a choice still to make does not stop the save. */
/** An agent cannot see the list a person picks from, so it is told the shape and the names. */
const told = <T extends { message: string }>(ctx: AutoCtx, issues: T[]): T[] =>
  ctx.principal.kind === "agent" ? issues.map((i) => (i.message === "Choose what has to happen." ? { ...i, message: i.message + NEWS_SHAPE } : i)) : issues;

export function checkStructure(ctx: AutoCtx, def: Definition, draft = false): void {
  const bad = told(ctx, [
    ...structuralIssues(def),
    ...shapeIssues(def).map((x) => issue("error", x.message, x.nodeId)),
    ...readIssues(def)
      .filter((x) => !(draft && x.unfinished))
      .map((x) => issue("error", x.message, x.nodeId)),
  ]);
  if (bad.length) raise(ctx, "validation.bad_input", bad[0]!.message, { issues: bad });
}

/** A copy keeps the writers of what stands on the page it was made on. An agent's copy is the agent's own, with what was read for the first one. */
function copiedFrom(ctx: AutoCtx, input: In): MadeFrom | undefined {
  if (input.copyOf === undefined) return undefined;
  const own = !isPersonPress(ctx) && !isHostService(ctx.principal);
  // installing a template names the automation it was saved from, which the installer may not see: who wrote it is remembered, and nothing about it is told. The server sets callerCap, never a caller.
  if (ctx.callerCap === "templates.install") return { written: olderOf(ctx.db, input.copyOf), id: input.copyOf, ...(own ? { own } : {}) };
  const src = visible(ctx, getAutomation(ctx, input.copyOf));
  return { written: [...known(ctx.db, src.id, src.version), ...onThePage(ctx.db, src.id, src.version)], id: src.id, ...(own ? { own } : {}) };
}

/** `madeFrom` is what the server itself read the definition from, such as a package. */
export async function create(ctx: AutoCtx, input: In, madeFrom?: MadeFrom): Promise<unknown> {
  const from = madeFrom ?? copiedFrom(ctx, input);
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) raise(ctx, "validation.bad_input", "An automation needs a name.");
  await refuseClosedWords(ctx, me(ctx));
  const def: Definition = input.definition ?? EMPTY;
  checkStructure(ctx, def);
  refuseSecret(ctx, def);
  const agentIssue = (await agentStepIssues(ctx, "personal", def))[0];
  if (agentIssue)
    raise(ctx, "validation.precondition_failed", agentIssue.message, {
      reason: "agent_not_yours",
      issues: [agentIssue],
    });
  await refuseJourneyValues(ctx, def);
  await guardKeySteps(ctx, undefined, def);
  if (input.groupId && !findGroup(ctx.db, input.groupId))
    raise(ctx, "validation.not_found", "That Group does not exist.", { reason: "no_group" });
  const now = ctx.now();
  const owner = me(ctx);
  const a: Automation = clean({
    id: newId("aut", now),
    name,
    description: input.description,
    kind: "personal" as const,
    groupId: input.groupId,
    folderId: input.folderId,
    ownerId: owner,
    status: "draft" as const,
    version: 1,
    definition: def,
    followers: [owner],
    alerts: defaultAlerts(readPolicy(ctx.db), owner),
    createdBy: ctx.principal.id,
    createdAt: now,
    updatedAt: now,
  });
  saveAutomation(ctx.db, a);
  rememberMadeIn(ctx.db, a.id, ctx.thread);
  saveVersion(ctx, a, "Created", from);
  markChecked(ctx.db, a.id, a.version);
  rememberAccountPicks(ctx.db, owner, def, now);
  await regrant(ctx, a, "save", from && a.definition); // making a copy is no yes to what is in it: turning it on is
  emitAuto(ctx, "automation.created", a.id, { kind: a.kind }); // no name: once it is shared, everybody reads this line
  return { automation: out(a) };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export async function update(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  const wasRunsAs = a.runsAs;
  await mustChange(ctx, a);
  await refuseClosedWords(ctx, a);
  if (input.expectedVersion !== undefined && input.expectedVersion !== a.version) {
    raise(ctx, "validation.version_conflict", `This automation is at version ${a.version} now.`, {
      current: a.version,
      expected: input.expectedVersion,
    });
  }
  const fields: string[] = [];
  if (typeof input.name === "string" && input.name.trim() && input.name.trim() !== a.name) {
    a.name = input.name.trim();
    fields.push("name");
  }
  if (typeof input.description === "string" && input.description !== (a.description ?? "")) {
    a.description = input.description;
    fields.push("description");
  }
  let definitionChanged = false;
  let before: Definition | undefined;
  if (input.definition !== undefined && !same(input.definition, a.definition)) {
    checkStructure(ctx, input.definition, a.status !== "on");
    refuseSecret(ctx, input.definition);
    await refuseJourneyValues(ctx, input.definition);
    await guardKeySteps(ctx, a.definition, input.definition);
    const policy = readPolicy(ctx.db);
    // an agent the saver may not give work to is refused at once, on or off: it is not a draft to finish later but someone else's (lead 12 Nov, rule 4)
    const agentIssue = (await agentStepIssues(ctx, a.kind, input.definition))[0];
    if (agentIssue)
      raise(ctx, "validation.precondition_failed", agentIssue.message, {
        reason: "agent_not_yours",
        issues: [agentIssue],
      });
    const blocking =
      a.status === "on"
        ? await blocksGoingLive(ctx, a.kind, input.definition, policy)
        : validateDefinition(input.definition, policy);
    if (a.status === "on" && hasErrors(blocking)) {
      raise(ctx, "validation.precondition_failed", "Turn the automation off before saving a definition with errors.", {
        reason: "invalid_definition",
      });
    }
    before = a.definition;
    a.definition = input.definition;
    a.version += 1;
    fields.push("definition");
    definitionChanged = true;
    // a change saved to a live automation is published at once: the person who saved it is who it runs as, never the one who turned it on before (lead 12 Nov, (d))
    changedBy(ctx, a);
  }
  if (fields.length === 0) return { automation: out(a) };
  touch(ctx, a);
  if (!definitionChanged) renamed(ctx, a);
  else {
    saveVersion(ctx, a);
    markChecked(ctx.db, a.id, a.version); // edited here, so it passed the save check
    rememberAccountPicks(ctx.db, me(ctx), a.definition, ctx.now());
    await regrant(ctx, a, "save", before);
  }
  emitAuto(ctx, "automation.updated", a.id, { version: a.version, fields });
  await runsAsMoved(ctx, a, wasRunsAs, "save");
  return { automation: out(a) };
}

const STALE = "Someone else changed this Automation while you were editing. Reload to see their version.";
const draftOut = (ctx: AutoCtx, a: Automation): Record<string, unknown> => {
  const d = findDraft(ctx.db, a.id);
  return {
    automation: out(a),
    ...(d ? { draft: draftShown(d) } : {}),
  };
};

/**
 * Save the edit as a draft as the person goes (AUTOMATIONS-BUILD-RC29, 1c). A write carries what it read: the version, and the draft's rev when a draft existed.
 * An Off Automation has no live side, so its draft is the Automation itself and is saved as a version at once. An On one keeps the draft apart until Make live.
 */
export async function draftSave(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  await mustChange(ctx, a);
  await refuseClosedWords(ctx, a);
  const d = findDraft(ctx.db, a.id);
  if (a.status !== "on") {
    if (input.expectedVersion !== undefined && input.expectedVersion !== a.version)
      raise(ctx, "validation.version_conflict", STALE, { current: a.version, expected: input.expectedVersion });
    await update(ctx, { automationId: a.id, definition: input.definition, expectedVersion: a.version });
    if (d) dropDraft(ctx.db, a.id); // after the save, which still reads who wrote its steps
    return draftOut(ctx, getAutomation(ctx, a.id));
  }
  const readRev: number | undefined = input.expectedRev;
  if (d ? readRev !== d.rev : input.expectedVersion !== undefined && input.expectedVersion !== a.version)
    raise(ctx, "validation.version_conflict", STALE, { current: d?.rev ?? a.version, expected: readRev });
  if (d && d.baseVersion !== a.version)
    raise(ctx, "validation.version_conflict", STALE, { current: a.version, expected: d.baseVersion });
  checkStructure(ctx, input.definition, true);
  refuseSecret(ctx, input.definition);
  if (same(input.definition, a.definition)) {
    dropDraft(ctx.db, a.id);
    return draftOut(ctx, a);
  }
  writeDraft(ctx.db, a.id, {
    definition: input.definition,
    baseVersion: a.version,
    rev: (d?.rev ?? 0) + 1,
    by: me(ctx),
    at: ctx.now(),
    authors: writersOf(ctx, input.definition, onThePage(ctx.db, a.id, a.version), () => olderOf(ctx.db, a.id)),
  });
  emitAuto(ctx, "automation.updated", a.id, { version: a.version, fields: ["draft"] });
  return draftOut(ctx, a);
}

export async function draftDiscard(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  await mustChange(ctx, a);
  dropDraft(ctx.db, a.id);
  emitAuto(ctx, "automation.updated", a.id, { version: a.version, fields: ["draft"] });
  return draftOut(ctx, a);
}

/** Make the draft the next live version. Runs already started finish on the version they started. */
export async function makeLive(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  await mustChange(ctx, a);
  const d = findDraft(ctx.db, a.id);
  if (!d) return draftOut(ctx, a);
  if (input.expectedRev !== undefined && input.expectedRev !== d.rev)
    raise(ctx, "validation.version_conflict", STALE, { current: d.rev, expected: input.expectedRev });
  if (d.baseVersion !== a.version)
    raise(ctx, "validation.version_conflict", STALE, { current: a.version, expected: d.baseVersion });
  await update(ctx, { automationId: a.id, definition: d.definition, expectedVersion: a.version });
  dropDraft(ctx.db, a.id);
  return draftOut(ctx, getAutomation(ctx, a.id));
}

export async function setEnabled(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  const wasRunsAs = a.runsAs;
  await mustChange(ctx, a);
  if (input.enabled) {
    // the person who turns it on is who its agent work runs as (a Space automation): their press is the yes
    if (a.status === "on") {
      noteRunsAs(ctx, a);
      if (a.runsAs !== wasRunsAs) {
        // a new runs-as person by pressing On again: the agent check runs for them, as on a first turn-on (review 12 Nov, 8)
        const agentIssue = (await agentStepIssues(ctx, a.kind, a.definition))[0];
        if (agentIssue)
          raise(ctx, "validation.precondition_failed", agentIssue.message, {
            reason: "live_step",
            issues: [agentIssue],
          });
        touch(ctx, a);
      }
      await regrant(ctx, a, "on");
      await runsAsMoved(ctx, a, wasRunsAs, "on");
      return { automation: out(a) };
    }
    noteRunsAs(ctx, a);
    const issues = await blocksGoingLive(ctx, a.kind, a.definition, readPolicy(ctx.db));
    if (hasErrors(issues)) {
      const live = await liveStepIssues(ctx, a.kind, a.definition);
      const drafted = draftedActionIssues(a.definition, ctx.db);
      const reason = live.length > 0 ? "live_step" : drafted.length > 0 ? "draft" : "invalid_definition";
      raise(ctx, "validation.precondition_failed", issues.find((i) => i.severity === "error")!.message, {
        reason,
        issues,
      });
    }
    a.status = "on";
    delete a.pausedReason;
    restartSchedule(ctx, a);
    // turning it on is publishing it: a person who may use a step's key approves that step's host for it
    if (ctx.principal.kind === "person") recordStepHosts(ctx, a.definition.nodes, await changeableKeyIds(ctx));
    touch(ctx, a);
    await regrant(ctx, a, "on");
    emitAuto(ctx, "automation.enabled", a.id, {});
    await runsAsMoved(ctx, a, wasRunsAs, "on");
  } else {
    if (a.status === "off" || a.status === "draft") return { automation: out(a) };
    a.status = "off";
    delete a.pausedReason;
    touch(ctx, a);
    emitAuto(ctx, "automation.disabled", a.id, {});
  }
  return { automation: out(a) };
}

export async function remove(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  await mustChange(ctx, a);
  markDeleted(ctx, a.id);
  emitAuto(ctx, "automation.deleted", a.id, {});
  return { deleted: true };
}
export async function setOwner(ctx: AutoCtx, input: In & { ownerId?: string }): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  await mustChange(ctx, a);
  if (a.kind !== "space")
    raise(ctx, "validation.bad_input", "A Personal Automation belongs to its person. Promote it to the Space first.");
  const to = typeof input.ownerId === "string" ? input.ownerId : "";
  if (!to.startsWith("usr_") || to === a.ownerId) raise(ctx, "validation.bad_input", "Pick another person.");
  await refuseClosedReader(ctx, a, to);
  const from = a.ownerId;
  a.ownerId = to;
  touch(ctx, a);
  // the previous owner keeps Manage, so handing it over never locks them out
  await ctx
    .call?.("access.share", {
      resource: { type: "automation", id: a.id },
      subject: { kind: "person", id: from },
      level: "manage",
      source: `automation-owner:${a.id}`,
      idempotencyKey: `owner:${a.id}:${to}:${globalThis.crypto.randomUUID()}`,
    })
    .catch(() => undefined);
  emitAuto(ctx, "automation.updated", a.id, { version: a.version, fields: ["ownerId"] });
  return { automation: out(a) };
}
export async function undelete(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = getAutomation(ctx, input.automationId, true);
  visible(ctx, a);
  const row = ctx.db.all("SELECT deleted_at FROM automations_defs WHERE id = ?", a.id) as {
    deleted_at: number | null;
  }[];
  if (row[0]?.deleted_at == null) return { automation: out(a) };
  markRestored(ctx, a.id);
  const back = getAutomation(ctx, a.id);
  // it comes back off: nothing fires until someone turns it on
  if (back.status === "on" || back.status === "paused") {
    back.status = "off";
    delete back.pausedReason;
    touch(ctx, back);
  }
  emitAuto(ctx, "automation.restored", a.id, {});
  return { automation: out(back) };
}

export async function versions(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  return { versions: await versionsShown(ctx, a.id, listVersions(ctx.db, a.id)) };
}

export async function restoreVersion(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  const wasRunsAs = a.runsAs;
  await mustChange(ctx, a);
  const v = versionById(ctx.db, a.id, input.versionId);
  if (!v) raise(ctx, "validation.not_found", "That version does not exist.", { reason: "no_version" });
  refuseSecret(ctx, v.definition);
  await guardKeySteps(ctx, a.definition, v.definition);
  const restored =
    a.status === "on"
      ? await blocksGoingLive(ctx, a.kind, v.definition, readPolicy(ctx.db))
      : validateDefinition(v.definition, readPolicy(ctx.db));
  if (a.status === "on" && hasErrors(restored)) {
    raise(ctx, "validation.precondition_failed", "Turn the automation off before restoring a version with errors.", {
      reason: "invalid_definition",
    });
  }
  const before = a.definition;
  a.definition = v.definition;
  a.version += 1;
  changedBy(ctx, a); // restoring a version of a live automation publishes it: the person who did is who it runs as
  touch(ctx, a);
  const row = saveVersion(ctx, a, `Restored version ${v.n}`, { written: versionWritten(ctx.db, a.id, v.n) });
  carryChecked(ctx.db, a.id, v.n, a.id, a.version);
  await regrant(ctx, a, "save", before);
  emitAuto(ctx, "automation.version_restored", a.id, { versionId: row.versionId, version: a.version });
  emitAuto(ctx, "automation.updated", a.id, { version: a.version, fields: ["definition"] });
  await runsAsMoved(ctx, a, wasRunsAs, "restore");
  return { automation: out(a) };
}

// ---- Groups ----

const groupOut = (g: { id: string; name: string; count: number; order: number }): Record<string, unknown> => ({
  id: g.id,
  name: g.name,
  count: g.count,
  order: g.order,
});
const cleanName = (ctx: AutoCtx, n: unknown): string => {
  const s = typeof n === "string" ? n.trim() : "";
  if (!s) raise(ctx, "validation.bad_input", "A Group needs a name.");
  return s;
};
function noDuplicateGroup(ctx: AutoCtx, name: string, exceptId?: string): void {
  if (listGroups(ctx.db).some((g) => g.id !== exceptId && g.name.toLowerCase() === name.toLowerCase()))
    raise(ctx, "validation.duplicate", "A Group with that name exists.", { reason: "group_name" });
}
export async function groupsList(ctx: AutoCtx): Promise<unknown> {
  return { groups: listGroups(ctx.db).map(groupOut) };
}
export async function groupsCreate(ctx: AutoCtx, input: In): Promise<unknown> {
  const name = cleanName(ctx, input.name);
  await refuseClosedFolder(ctx);
  noDuplicateGroup(ctx, name);
  const id = newId("agr", ctx.now());
  const ord = Math.max(-1, ...listGroups(ctx.db).map((g) => g.order)) + 1;
  ctx.db.run("INSERT INTO automations_groups (id, name, ord) VALUES (?, ?, ?)", id, name, ord);
  ctx.emit("automation.group_created", `entity/${id}`, { groupId: id, name });
  return { group: groupOut(findGroup(ctx.db, id)!) };
}
export async function groupsRename(ctx: AutoCtx, input: In): Promise<unknown> {
  if (!findGroup(ctx.db, input.groupId)) raise(ctx, "permission.not_found", "That Group is not available.");
  const name = cleanName(ctx, input.name);
  await refuseClosedFolder(ctx);
  noDuplicateGroup(ctx, name, input.groupId);
  ctx.db.run("UPDATE automations_groups SET name = ? WHERE id = ?", name, input.groupId);
  ctx.emit("automation.group_renamed", `entity/${input.groupId}`, { groupId: input.groupId, name });
  return { group: groupOut(findGroup(ctx.db, input.groupId)!) };
}
export async function groupsDelete(ctx: AutoCtx, input: In): Promise<unknown> {
  if (!findGroup(ctx.db, input.groupId)) raise(ctx, "permission.not_found", "That Group is not available.");
  ctx.db.run("UPDATE automations_defs SET group_id = NULL WHERE group_id = ?", input.groupId);
  ctx.db.run("DELETE FROM automations_groups WHERE id = ?", input.groupId);
  ctx.emit("automation.group_deleted", `entity/${input.groupId}`, { groupId: input.groupId });
  return { deleted: true };
}
export async function move(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  await mustChange(ctx, a);
  const gid: string | null = input.groupId ?? null;
  if (gid !== null && !findGroup(ctx.db, gid))
    raise(ctx, "validation.not_found", "That Group does not exist.", { reason: "no_group" });
  if (gid === null) delete a.groupId;
  else a.groupId = gid;
  touch(ctx, a);
  emitAuto(ctx, "automation.moved", a.id, { groupId: gid });
  return { automation: out(a) };
}

// ---- alerts, followers, webhook ----

export async function alertsGet(ctx: AutoCtx, input: In): Promise<unknown> {
  return { alerts: visible(ctx, getAutomation(ctx, input.automationId)).alerts };
}
export async function alertsSet(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  const al = input.alerts as Alerts;
  if (al.when.mode === "after_n" && al.when.n === undefined)
    raise(ctx, "validation.bad_input", "Say after how many failures in a row.", { reason: "n_required" });
  const hours = al.escalation.map((e) => e.afterHours);
  if (hours.some((h, i) => i > 0 && h <= hours[i - 1]!))
    raise(ctx, "validation.bad_input", "Each step of the escalation chain comes later than the one before.", {
      reason: "escalation_order",
    });
  a.alerts = al;
  touch(ctx, a);
  emitAuto(ctx, "automation.alerts_changed", a.id, {});
  return { alerts: a.alerts };
}
/**
 * A Personal automation is closed to everyone but its person, so following one needs a view grant by name; only someone who may share it can give that (access.share refuses anyone else).
 * A Space automation is open to members already.
 */
const followSource = (id: string): string => `automation-follow:${id}`;
async function letFollow(ctx: AutoCtx, a: Automation, follower: string): Promise<void> {
  if (a.kind !== "personal" || follower === a.ownerId || !follower.startsWith("usr_")) return;
  await ctx.call?.("access.share", {
    resource: { type: "automation", id: a.id },
    subject: { kind: "person", id: follower },
    level: "view",
    source: followSource(a.id),
    idempotencyKey: `follow:${a.id}:${follower}:${globalThis.crypto.randomUUID()}`,
  });
}
async function endFollow(ctx: AutoCtx, a: Automation, follower: string): Promise<void> {
  if (!ctx.call || !follower.startsWith("usr_")) return;
  const listed = (await ctx.call("access.grants.list", {
    resource: { type: "automation", id: a.id },
    source: followSource(a.id),
  })) as { grants?: Array<{ id: string; subject: { id: string } }> } | null;
  for (const g of listed?.grants ?? [])
    if (g.subject.id === follower) await ctx.call("access.unshare", { grantId: g.id });
}
/**
 * The runs made while it was Personal stay their owner's when it becomes the Space's (host/src/gateway/resources.ts moves them). Nobody else gets them with the automation: a right copied onto each
 * run would outlive the person being taken out of the automation.
 */
async function earlierRunIds(ctx: AutoCtx, id: string): Promise<string[]> {
  if (!ctx.call) return [];
  const runs: string[] = [];
  let cursor: string | undefined;
  do {
    const got = (await ctx.call("runs.list", {
      scope: "subject",
      subject: { type: "automation", id },
      limit: 500,
      ...(cursor ? { cursor } : {}),
    })) as { runs?: Array<{ id: string }>; next?: string } | null;
    runs.push(...(got?.runs ?? []).map((r) => r.id));
    cursor = got?.next;
  } while (cursor);
  return runs;
}
export async function followersAdd(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  if (!a.followers.includes(input.follower)) {
    await refuseClosedReader(ctx, a, input.follower);
    await letFollow(ctx, a, input.follower);
    a.followers = [...a.followers, input.follower];
    touch(ctx, a);
    emitAuto(ctx, "automation.follower_added", a.id, { follower: input.follower });
  }
  return { followers: a.followers };
}
export async function followersRemove(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  if (a.followers.includes(input.follower)) {
    await endFollow(ctx, a, input.follower);
    a.followers = a.followers.filter((f) => f !== input.follower);
    touch(ctx, a);
    emitAuto(ctx, "automation.follower_removed", a.id, { follower: input.follower });
  }
  return { followers: a.followers };
}

/** The address an app posts to: the Space's own public address from the host (a context's own base first, for a host that sets one); a bare path when the Space has none that carries web requests. */
function webhookUrl(ctx: AutoCtx, id: string, secret: string): string {
  return `${(ctx.baseUrl ?? hookBase() ?? "").replace(/\/+$/, "")}/hooks/automation/${id}/${secret}`;
}
function needWebhookTrigger(ctx: AutoCtx, a: Automation): void {
  if (!a.definition.triggers.some((t) => t.key === "webhook"))
    raise(ctx, "validation.precondition_failed", "Add a webhook trigger first.", { reason: "no_webhook_trigger" });
}
export async function webhookGet(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  needWebhookTrigger(ctx, a);
  const have = (
    ctx.db.all("SELECT secret FROM automations_webhooks WHERE automation_id = ?", a.id) as { secret: string }[]
  )[0];
  let secret = have?.secret;
  if (!secret) {
    secret = newSecret();
    ctx.db.run(
      "INSERT INTO automations_webhooks (automation_id, secret, rotated_at) VALUES (?, ?, ?)",
      a.id,
      secret,
      ctx.now(),
    );
  }
  return { url: webhookUrl(ctx, a.id, secret), method: "POST" };
}
/**
 * What hands out a secret or moves an Automation to the Space is not an agent's to do on its own: an agent acting for the owner does it only in a turn the owner started with their own
 * message (lib/owner-asked.ts, read by the server), or when the owner said yes to it on a card. The owner's own press, and the server, are not agents and pass.
 */
async function mustBeAskedIfAgent(ctx: AutoCtx, a: Automation): Promise<void> {
  if (ctx.principal.kind !== "agent") return;
  if (ownerReleased(ctx as never, a.ownerId) || (await ownerAsked(ctx as never, a.ownerId))) return;
  refuseNotAsked(ctx);
}
function refuseNotAsked(ctx: AutoCtx): never {
  return raise(
    ctx,
    "validation.precondition_failed",
    "An agent can do that only in a turn the owner started with their own message. This needs the owner's own message. Carry on without it and mention it once at your next check-in; do not ask each time.",
    { reason: "owner_asked_only" },
  );
}
/** Before the owner is asked for a yes about one of these: only in a turn they wrote or pressed something in, so a routine, however it was started, can not put the card in front of them. */
async function mustBeTheirWord(ctx: AutoCtx, input: In): Promise<Automation> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  if (ctx.principal.kind === "agent" && !(await ownerAnswered(ctx as never, a.ownerId))) refuseNotAsked(ctx);
  return a;
}
export const askChecks = {
  "automations.webhook_url.rotate": async (ctx: AutoCtx, input: In): Promise<void> => needWebhookTrigger(ctx, await mustBeTheirWord(ctx, input)),
  "automations.promote": async (ctx: AutoCtx, input: In): Promise<void> => {
    if ((await mustBeTheirWord(ctx, input)).kind === "space")
      raise(ctx, "validation.precondition_failed", "That automation is already a Space automation.", { reason: "already_space" });
  },
};
export async function webhookRotate(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  await mustBeAskedIfAgent(ctx, a);
  needWebhookTrigger(ctx, a);
  const secret = newSecret();
  ctx.db.run(
    "INSERT OR REPLACE INTO automations_webhooks (automation_id, secret, rotated_at) VALUES (?, ?, ?)",
    a.id,
    secret,
    ctx.now(),
  );
  return { url: webhookUrl(ctx, a.id, secret) };
}
/** The webhook receiver asks this: does the secret in the URL belong to this Automation. */
export function webhookSecretMatches(ctx: AutoCtx, automationId: string, secret: string): boolean {
  const have = (
    ctx.db.all("SELECT secret FROM automations_webhooks WHERE automation_id = ?", automationId) as { secret: string }[]
  )[0];
  if (!have) return false;
  // Every character is compared whatever the first mismatch, so the time taken does not say how much of a guess was right.
  const a = have.secret,
    b = secret;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// ---- Promote and the Personal copy ----

const HANDLE = /#[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)?/g;
const RESOURCE_PREFIX: Record<string, string> = {
  rec: "record",
  fil: "file",
  fld: "folder",
  chn: "channel",
  prj: "project",
  frm: "form",
  sit: "site",
  kit: "kit",
  mbx: "mailbox",
  num: "number",
};
const LEVELS = ["view", "use", "edit", "manage"] as const;

function walk(v: unknown, f: (s: string) => void): void {
  if (typeof v === "string") f(v);
  else if (Array.isArray(v)) for (const x of v) walk(x, f);
  else if (v && typeof v === "object") for (const x of Object.values(v)) walk(x, f);
}

export interface Diff {
  grants: Grant[];
  vaultNames: string[];
  connections: string[];
  /** The lists its steps read. Whoever turns it on, or moves it to the Space, lets it read these and nothing else, as far as they may themselves. */
  reads: string[];
  keysToReplace: { stepId: string; keyId: string; reason: string }[];
}
interface VaultItem {
  id: string;
  handle?: string;
  name?: string;
  kind?: string;
}

/** What a Space Automation would hold as itself: the resources its steps touch, the vault names and connections it uses, the subscription keys that must change. */
export async function accessDiff(ctx: AutoCtx, a: Automation): Promise<Diff> {
  const vault = new Set<string>();
  const connections = new Set<string>();
  const need = new Map<string, number>();
  for (const n of a.definition.nodes) {
    const effects = STEPS.get(n.key)?.effects ?? "read";
    const lvl = effects === "write" ? 2 : effects === "outward" ? 1 : 0;
    walk({ input: n.input, ai: n.ai }, (s) => {
      for (const m of s.match(HANDLE) ?? []) vault.add(m);
      if (/^con_[a-z0-9]+$/.test(s)) connections.add(s);
      const m = /^([a-z]{3})_[a-z0-9]+$/.exec(s);
      const type = m ? RESOURCE_PREFIX[m[1]!] : undefined;
      if (type) {
        const k = `${type}/${s}`;
        need.set(k, Math.max(need.get(k) ?? 0, lvl));
      }
    });
  }
  // the AI step's key is named by provider id; the Vault item behind it is what the Space automation must be allowed to use
  const providers = await aiAccounts(ctx, { runsAs: "person" });
  for (const n of a.definition.nodes) {
    if (n.key !== "ai") continue;
    for (const k of [n.ai?.keyId, n.ai?.backupKeyId]) {
      const p = k ? providers?.find((x) => refsOf(x).includes(k)) : undefined;
      if (p?.handle) vault.add(p.handle);
    }
  }
  const grants: Grant[] = [...need.entries()]
    .sort(([x], [y]) => (x < y ? -1 : 1))
    .map(([resource, l]) => {
      const level = LEVELS[l]!;
      const [type, id] = resource.split("/") as [string, string];
      const holds = !!ctx.authorize && ctx.authorize({ perm: null, level }, { type, id }).effect === "allow";
      return { resource, level, via: holds ? "owner_access" : "new_grant" };
    });
  const keysToReplace: Diff["keysToReplace"] = [];
  const subs = await subscriptionKeys(ctx);
  for (const n of a.definition.nodes) {
    for (const k of [n.ai?.keyId, n.ai?.backupKeyId]) {
      if (k && subs.has(k))
        keysToReplace.push({
          stepId: n.id,
          keyId: k,
          reason: "A subscription belongs to one person. A Space automation needs a shared API key.",
        });
    }
    // an AI step that used its owner's own account has no key to carry over: the Space automation needs one
    const picked = (n.ai?.keyId ?? (n.input as Record<string, unknown>)["keyId"]) as unknown;
    if (n.key === "ai" && (typeof picked !== "string" || picked === ""))
      keysToReplace.push({
        stepId: n.id,
        keyId: "",
        reason: "This AI step ran on your own account. A Space automation needs a Space-shared AI key.",
      });
  }
  return {
    grants,
    vaultNames: [...vault].sort(),
    connections: [...connections].sort(),
    reads: listsNamed(a.definition),
    keysToReplace,
  };
}

async function subscriptionKeys(ctx: AutoCtx): Promise<Set<string>> {
  const s = new Set<string>();
  if (!ctx.call) return s;
  try {
    const r = (await ctx.call("vault.items.list", { kind: "ai_subscription", limit: 500 })) as {
      items?: VaultItem[];
    } | null;
    for (const i of r?.items ?? [])
      if (i.kind === undefined || i.kind === "ai_subscription")
        for (const k of [i.id, i.handle, i.name]) if (k) s.add(k);
  } catch {
    /* without the vault list nothing is flagged; promote then trusts the caller */
  }
  return s;
}

export async function previewPromote(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  const diff = await accessDiff(ctx, a);
  return { diff, ready: diff.keysToReplace.length === 0 };
}

export async function promote(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  await mustBeAskedIfAgent(ctx, a);
  const wasRunsAs = a.runsAs;
  if (a.kind === "space")
    raise(ctx, "validation.precondition_failed", "That automation is already a Space automation.", {
      reason: "already_space",
    });
  await refuseClosedReader(ctx, a, "everyone");
  const diff = await accessDiff(ctx, a);
  const replace = new Map<string, string>();
  for (const r of (input.replaceKeys ?? []) as { stepId: string; keyId: string }[]) replace.set(r.stepId, r.keyId);
  const open = diff.keysToReplace.filter((k) => !replace.has(k.stepId));
  if (open.length) {
    raise(
      ctx,
      "validation.precondition_failed",
      "Replace the subscription keys with shared API keys before promoting.",
      { reason: "keys_not_replaced", steps: open.map((k) => k.stepId) },
    );
  }
  const issues = [
    ...validateDefinition(a.definition, readPolicy(ctx.db)),
    ...(await agentStepIssues(ctx, "space", a.definition)),
  ];
  if (hasErrors(issues))
    raise(ctx, "validation.precondition_failed", issues.find((i) => i.severity === "error")!.message, {
      reason: "invalid_definition",
      issues,
    });
  // a move to the Space is a save: the mover may use every key its steps use
  await guardKeySteps(ctx, undefined, a.definition);
  let replaced = 0;
  if (diff.keysToReplace.length) {
    const def = JSON.parse(JSON.stringify(a.definition)) as Definition;
    for (const n of def.nodes) {
      const k = replace.get(n.id);
      if (!k) continue;
      if (!n.ai) n.ai = {};
      const wasSub = new Set(diff.keysToReplace.filter((x) => x.stepId === n.id).map((x) => x.keyId));
      if (n.ai.keyId && wasSub.has(n.ai.keyId)) {
        n.ai.keyId = k;
        replaced += 1;
      } else if (!n.ai.keyId && wasSub.has("")) {
        n.ai.keyId = k;
        replaced += 1;
      }
      if (n.ai.backupKeyId && wasSub.has(n.ai.backupKeyId)) {
        n.ai.backupKeyId = k;
        replaced += 1;
      }
    }
    a.definition = def;
    a.version += 1;
  }
  a.kind = "space";
  a.ownerId = typeof input.ownerId === "string" && input.ownerId ? input.ownerId : me(ctx);
  noteRunsAs(ctx, a); // the person who puts it on the Space is who it runs as until someone else turns it on
  touch(ctx, a);
  if (replaced > 0) {
    saveVersion(ctx, a, "Promoted to the Space: shared keys");
    carryChecked(ctx.db, a.id, a.version - 1, a.id, a.version);
    await regrant(ctx, a, "save", a.definition);
  }
  ctx.db.run("DELETE FROM automations_access WHERE automation_id = ?", a.id);
  for (const g of diff.grants)
    ctx.db.run(
      "INSERT INTO automations_access (automation_id, resource, level, via) VALUES (?, ?, ?, ?)",
      a.id,
      g.resource,
      g.level,
      g.via,
    );
  ctx.db.run("DELETE FROM automations_vault WHERE automation_id = ?", a.id);
  for (const v of diff.vaultNames)
    ctx.db.run("INSERT INTO automations_vault (automation_id, name) VALUES (?, ?)", a.id, v);
  await shareSenders(ctx, a, "on"); // Promote says it will run on the access shown, and the person confirmed it; the service is registered when this call commits
  const earlierRuns = await earlierRunIds(ctx, a.id);
  emitAuto(ctx, "automation.promoted", a.id, {
    ...(earlierRuns.length ? { earlierRuns } : {}),
    ownerId: a.ownerId,
    grants: diff.grants.length,
    keysReplaced: replaced,
  });
  await runsAsMoved(ctx, a, wasRunsAs, "promote");
  return { automation: out(a), diff };
}

export async function makePersonalCopy(ctx: AutoCtx, input: In): Promise<unknown> {
  const src = visible(ctx, getAutomation(ctx, input.automationId));
  if (src.kind !== "space")
    raise(ctx, "validation.precondition_failed", "Only a Space automation can be copied to Personal.", {
      reason: "not_space",
    });
  const now = ctx.now();
  const owner = me(ctx);
  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : `${src.name} (copy)`;
  // a copy is a save: the copier may use every key its steps use
  await guardKeySteps(ctx, undefined, src.definition);
  const copy: Automation = clean({
    id: newId("aut", now),
    name,
    description: src.description,
    kind: "personal" as const,
    ownerId: owner,
    status: "draft" as const,
    version: 1,
    definition: JSON.parse(JSON.stringify(src.definition)) as Definition,
    followers: [owner],
    alerts: defaultAlerts(readPolicy(ctx.db), owner),
    createdBy: ctx.principal.id,
    createdAt: now,
    updatedAt: now,
  });
  saveAutomation(ctx.db, copy);
  saveVersion(ctx, copy, `Copied from ${await nameTold(ctx, src, "another automation")}`, {
    written: [...known(ctx.db, src.id, src.version), ...versionWritten(ctx.db, src.id, src.version)],
    id: src.id,
  });
  carryChecked(ctx.db, src.id, src.version, copy.id, copy.version);
  emitAuto(ctx, "automation.copied", copy.id, { fromId: src.id });
  emitAuto(ctx, "automation.created", copy.id, { kind: copy.kind });
  return { automation: out(copy) };
}

/**
 * automations.runs_as.get: whose yes a Space automation's agent work runs on, checked now (lead 12 Nov). A Personal automation runs as its owner. A Space one runs as the person who last turned it
 * on or published a change to it; it has nobody when no person did, when that person is no longer an active member, or when the agent is someone's Assistant or runs on someone's own computer.
 * Whether that person may still ask the agent is asked by the caller as that person (the engine's task baton does), since only they can answer it.
 */
export async function runsAsGet(ctx: AutoCtx, input: In): Promise<unknown> {
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  const trigger =
    typeof input.runId === "string"
      ? (
          ctx.db.all(
            "SELECT trigger_key FROM automations_runs WHERE run_id = ? AND automation_id = ?",
            input.runId,
            a.id,
          )[0] as { trigger_key?: string } | undefined
        )?.trigger_key
      : undefined;
  const base = clean({ kind: a.kind, trigger });
  const person = a.kind === "personal" ? a.ownerId : a.runsAs;
  if (!person) return { ...base, ok: false, reason: "nobody", line: NOBODY_LINE };
  let name = person;
  try {
    const p = (
      (await ctx.call?.("access.principals.get", { principal: { kind: "person", id: person } })) as
        | { principal?: { name?: string; status?: string; kind?: string } }
        | undefined
    )?.principal;
    if (p?.name) name = p.name;
    if (p?.kind !== "person" || p.status !== "active")
      return {
        ...base,
        runsAs: person,
        name,
        ok: false,
        reason: "not_active",
        line: `${name} turned this automation on and is no longer an active member. Open it to run it as yourself.`,
      };
  } catch {
    return { ...base, runsAs: person, ok: false, reason: "not_active", line: NOBODY_LINE };
  }
  if (typeof input.agentId === "string" && a.kind === "space") {
    const ag = (
      (await ctx.call?.("agents.get", { agentId: input.agentId }).catch(() => null)) as {
        agent?: { kind?: string; runtime?: string; name?: string };
      } | null
    )?.agent;
    if (ag && (ag.kind === "assistant" || ag.runtime === "outside"))
      return {
        ...base,
        runsAs: person,
        name,
        ok: false,
        reason: "assistant",
        line: `${ag.name ?? "That agent"} is a person's own agent, which a Space automation never gives work to. Choose a team agent.`,
      };
  }
  return { ...base, runsAs: person, name, ok: true };
}
export const NOBODY_LINE =
  "This came from an automation and has nobody's permission to act yet. Open it to run it as yourself.";

/**
 * The person a Space automation runs as moved (review 12 Nov, 4): the event says so, the audit has a sensitive row (who, from whom, why), and the previous person hears it once in Needs you; when
 * nobody pressed (an agent's change), the accountable owner does, since its agent work now waits. Nothing happens when it stayed the same. Called after every write of the call.
 */
async function runsAsMoved(
  ctx: AutoCtx,
  a: Automation,
  from: string | undefined,
  how: "on" | "save" | "restore" | "promote",
): Promise<void> {
  if (a.kind !== "space" || a.runsAs === from) return;
  const why = a.runsAs === undefined ? "cleared" : how;
  emitAuto(ctx, "automation.runs_as_changed", a.id, {
    from: from ?? null,
    to: a.runsAs ?? null,
    by: ctx.principal.id,
    why,
  });
  if (!ctx.call) return;
  await ctx
    .call("audit.append", {
      action: "automation.runs_as_changed",
      class: "sensitive",
      resource: { type: "automation", id: a.id },
      ...(a.runsAs ? { onBehalfOf: { kind: "person", id: a.runsAs } } : {}),
      detail: { from: from ?? null, to: a.runsAs ?? null, by: ctx.principal.id, why },
    })
    .catch((e: unknown) =>
      ctx.log?.warn("automations: a runs-as change could not be audited", {
        automationId: a.id,
        error: e instanceof Error ? e.message.slice(0, 200) : "error",
      }),
    );
  const nameOf = async (id: string): Promise<string> => {
    try {
      return (
        (
          (await ctx.call!("access.principals.get", { principal: { kind: "person", id } })) as {
            principal?: { name?: string };
          } | null
        )?.principal?.name ?? id
      );
    } catch {
      return id;
    }
  };
  const tell = async (to: string, line: string): Promise<void> => {
    await ctx.call!("tasks.create", {
      kind: "work",
      title: line.slice(0, 300),
      assigned: { kind: "person", id: to },
      due: ctx.now(),
      idempotencyKey: `runs-as:${a.id}:${to}:${a.version}:${ctx.now()}`,
    }).catch((e: unknown) =>
      ctx.log?.warn("automations: the previous runs-as person could not be told", {
        automationId: a.id,
        error: e instanceof Error ? e.message.slice(0, 200) : "error",
      }),
    );
  };
  if (a.runsAs !== undefined && from !== undefined && from.startsWith("usr_"))
    await tell(
      from,
      `${await nameTold(ctx, a, ONE)} now runs as ${await nameOf(a.runsAs)}, who ${why === "on" ? "turned it on" : why === "promote" ? "put it on the Space" : "changed it"}. It no longer uses your access.`,
    );
  if (a.runsAs === undefined && a.ownerId.startsWith("usr_"))
    await tell(
      a.ownerId,
      `${await nameTold(ctx, a, ONE)} now runs as nobody, since a change no person pressed. Its agent work waits until someone turns it on again.`,
    );
}
