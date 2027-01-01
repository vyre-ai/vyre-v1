// A site is a route (owner, 2 Nov): a name, an address, where it runs, and who may reach it. Vyre does not build or run sites. An agent builds and runs anything on a computer it already has, and Vyre gives it an
// address pointing at a port, or at a folder in Files, which needs no server at all. Site code never runs in vyred, and the Docker socket is never involved.
//   public    /p/<slug>, and any custom domain. Going public is an outward act: sites.promote, Gate act site_promote. A custom domain is public, so only a public site has one, and its route exists only while the site is live.
//   password  not in this version: /p/ strips Authorization and cookies, and Caddy has no password to ask for yet, so it is refused rather than left open.
//   space     /a/<id>: anyone signed in to this Space.
//   private   /a/<id>: the owner, and whoever it is shared with through the same grants as Files and the Vault.
// An artifact is a private site made by a model (sites.artifact_publish), kept in the Artifacts folder so it follows Files rules.
// The older build pipeline (deploy.ts, builders.ts, promote.ts) stays dormant and deferred: nothing here calls it.
// @reads ../migrations/0001_sites_core.sql
// @reads ../migrations/0003_routes.sql

import { ARCHIVED_LINE, ARCHIVED_REASON } from "../../../lib/archived-line.ts";
import { ONLY_ITS_OWNER_OPENS } from "../../../lib/site-live-words.ts";
import { awaitOpened, noteOpened, isViewing, noteViewing } from "../../../lib/chat-viewing.ts";
import type { Beside } from "../../../lib/chat-viewing.ts";
import { addVersion, historyOf, writerModel } from "./artifact-history.ts";
import type { PageVersion } from "./artifact-history.ts";
import { onePage } from "./artifact-inline.ts";
import { isServiceSlug, parseService, slugOfName } from "../../../lib/service-host.ts";
import { vyreErrorOf } from "../../../packages/contracts/src/errors.ts";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { touchActivity } from "../projections.ts";
import {
  fail,
  flag,
  hexOf,
  isNull,
  many,
  mustSite,
  nid,
  num,
  one,
  optBool,
  optInt,
  optStr,
  rec,
  reqStr,
  str,
} from "./deploy.ts";
import {
  cleanLimits,
  cleanSource,
  mayAimSource,
  deployedLogs,
  deployNeed,
  depRow,
  limitsOf,
  parseJson,
  siteHostOf,
  sourceOf,
  stopDeployed,
} from "./release.ts";
import { dockerRunner } from "./runner.ts";
import type { Runner, RunnerLink } from "./runner.ts";

type Row = Record<string, unknown>;
export type Access = "public" | "password" | "space" | "private";
const ACCESS: readonly string[] = ["public", "password", "space", "private"];
const KINDS: readonly string[] = ["site", "app", "api", "worker", "artifact"];
const NAME_MAX = 80;
/** The Space's own gateway and the Caddy admin, and ssh. A site never points at these. */
const RESERVED_PORTS = new Set([22, 2019, 8420]);
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const RESERVED_SLUGS = new Set(["forms", "u", "share", "a", "p", "api", "admin", "assets", "v1"]);
/** An artifact's one-time code: good for one use and a minute. */
export const EXCHANGE_MS = 60 * 1000;
/** The cookie session a code starts on the artifact host: access is asked again on every request, so a person removed from the share is out at once. */
export const ARTIFACT_SESSION_MS = 12 * 60 * 60 * 1000;
const PAGE_DEFAULT = 100;
const PAGE_MAX = 500;
const FILES_MAX = 200;

/** Where a site runs: a port on a computer, a folder in Files, or (a site Vyre deployed) a port on its own container. */
export interface RouteTarget {
  computerId?: string;
  port?: number;
  folderId?: string;
  container?: string;
  /** a service on this server, host:port, approved by an admin (lib/service-host.ts) */
  service?: string;
}
export interface LocalFile {
  path: string;
  base64: string;
  mime: string;
}

/** What the host gives this module (host/src/seams/sites-host.ts). Without it nothing is served, and the calls say so. */
export interface SitesHost {
  /** the address people outside reach this Space at, and whether it is a phone address (name.vyre.run) */
  origin(): { origin: string; relay: boolean } | null;
  /** The host artifacts are served from, apart from the app's own origin (a.<address> or <name>-a.vyre.run), or null where none is set up or the server has not found it answering: an artifact then cannot open, and says so (there is no keyed address on the app's origin any more). Asked at each open, so a host that starts answering is found without a restart. */
  artifactHost?(): string | null | Promise<string | null>;
  /** The host a service site is opened on (its own origin, apart from the app and from the artifact host), or null where none is set up. */
  serviceHost?(slug: string): string | null | Promise<string | null>;
  /** Register the short name `<the Space's name>-<slug>` for this Space where it has a phone name ("taken" when that label is a claimed name or another Space's); without it every slug is the Space's own. */
  serviceSlugClaim?(slug: string): Promise<"claimed" | "taken" | "invalid" | "unavailable">;
  /** Give a short name back. */
  serviceSlugRelease?(slug: string): Promise<void>;
  /** Is this host and port on the list an admin approved for services on this server? Without it nothing is approved. */
  serviceAllowed?(host: string, port: number): boolean;
  /** does this target answer now? (any HTTP answer on the path counts) */
  probe(target: RouteTarget, path?: string): Promise<{ answering: boolean; detail?: string }>;
  /** the last lines of a site's log on its computer */
  logs?(target: RouteTarget, slug: string, lines: number): Promise<string[]>;
  /** a file or folder on the machine this daemon runs on; null where that machine is a server, whose disk is not the agent's */
  readLocal?(path: string): Promise<LocalFile[] | null>;
  /** Where an artifact's files are kept: the Artifacts folder under Files, written by the server, because publishing must not depend on an agent's own grants in Files. */
  artifacts?: {
    folder(siteId: string, title: string): Promise<string>;
    put(folderId: string, name: string, base64: string, mime: string): Promise<void>;
  };
  /** The sites runner of this server (host/src/sites-runner), which alone holds the Docker socket and builds and runs deployed sites; absent where there is none. Tests may pass a runner. */
  runnerLink?: RunnerLink;
  runner?: Runner;
  /** a value the Vault filled for a deploy (kind container_env), taken once */
  take?(ref: string): string | undefined;
  /** a call the host makes as itself (svc_host), for what a site's own action needs and the caller's hold would only stop: the Vault folder, item and shares of a webhook secret. The caller and the person it works for are named in the audit line. */
  asHost?(cap: string, input: unknown): Promise<unknown>;
  /** true when this daemon runs in a container: a path on its disk is not an agent's */
  contained?: boolean;
  /** where a source is fetched and built from */
  tmp?: string;
  /** sites get <slug>.<this> as their own address (a wildcard DNS name pointing at this server), or null */
  sitesDomain?(): string | null;
  /** a custom domain of a site that has its certificate, so the site's own address is it */
  domainOf?(siteId: string): string | null;
  /** put the site's own address in front of this server's gateway (Caddy), or take it away */
  hostRoute?(siteId: string, up: boolean): Promise<void>;
}

let host: SitesHost | null = null;
let runnerOf: Runner | null = null;
export function configureRoutes(h: SitesHost | null): void {
  host = h;
  runnerOf = h?.runner ?? (h?.runnerLink ? dockerRunner(h.runnerLink) : null);
}
export const routesHost = (): SitesHost | null => host;
/** The runner deployed sites build and run on, or null where this server has no Docker it may use. */
export const siteRunner = (): Runner | null => runnerOf;
/** The address of a deployed site's container on its network, for the host to send a visitor's request to. */
export async function containerAddress(containerId: string): Promise<string | null> {
  return runnerOf ? runnerOf.address(containerId) : null;
}

/** Where a custom domain's traffic has to land, and what the machine there can say about it. The host builds this from the machine that runs the site. */
export interface DomainEdge {
  /** the machine's public names: a host name for a CNAME, an address for an apex. Null when it has no public address. */
  public(target: RouteTarget): Promise<{ hostname?: string; ip?: string } | null>;
  /** does the domain point at it? */
  dnsOk(domain: string, to: { hostname?: string; ip?: string }): Promise<boolean>;
  setRoute(target: RouteTarget, domain: string, port: number): Promise<void>;
  removeRoute(target: RouteTarget, domain: string): Promise<void>;
  certIssued(target: RouteTarget, domain: string): Promise<boolean>;
}
let edge: DomainEdge | null = null;
export function configureDomainEdge(e: DomainEdge | null): void {
  edge = e;
}
export const domainEdge = (): DomainEdge | null => edge;

// ---- shapes

export function urlOf(r: Row): string | undefined {
  // a deployed site is served at an address of its own when there is one: root paths, cookies and sign-in work there as on Railway
  if (!isNull(r.source)) {
    const h = siteHostOf(r);
    if (h) return `https://${h}`;
  }
  const o = host?.origin();
  if (!o) return undefined;
  if (str(r.access) === "public") return isNull(r.slug) ? undefined : `${o.origin}/p/${str(r.slug)}`;
  if (str(r.access) === "password") return undefined;
  return `${o.origin}/a/${str(r.id)}`;
}

function siteOut(ctx: Ctx, r: Row): Record<string, unknown> {
  const domain = many(ctx, "SELECT * FROM sites_domain WHERE site_id = ?", r.id).filter(
    (d) => str(d.certificate) === "issued",
  )[0];
  const url = domain ? `https://${str(domain.domain)}` : urlOf(r);
  return {
    siteId: str(r.id),
    name: str(r.name),
    kind: str(r.kind),
    owner: str(r.owner),
    state: flag(r.live) ? "ready" : "stopped",
    ...(isNull(r.slug) ? {} : { slug: str(r.slug) }),
    ...(url ? { url } : {}),
    ...(isNull(r.computer_id) ? {} : { computerId: str(r.computer_id) }),
    ...(isNull(r.port) ? {} : { port: num(r.port) }),
    ...(isNull(r.target_folder) ? {} : { folderId: str(r.target_folder) }),
    ...(isNull(r.service) ? {} : { service: str(r.service) }),
    ...(isNull(r.service_slug) ? {} : { serviceSlug: str(r.service_slug) }),
    access: str(r.access) as Access,
    live: flag(r.live),
    blocked: flag(r.blocked),
    updatedAt: num(r.updated_at),
    ...deployedOut(ctx, r),
  };
}

/** What a site Vyre deploys adds to its row: its source (no token, only the Vault key's name), its last deploy, its CPU and memory, its Postgres or Redis. */
function deployedOut(ctx: Ctx, r: Row): Record<string, unknown> {
  const source = sourceOf(r);
  if (!source) return {};
  const last = one(
    ctx,
    "SELECT * FROM sites_deployment WHERE site_id = ? AND env = ? ORDER BY at DESC",
    r.id,
    "production",
  );
  const addons = many(ctx, "SELECT * FROM sites_addon WHERE site_id = ?", r.id).map((a) => ({
    kind: str(a.kind),
    state: str(a.state),
    envName: str(a.env_name),
    ...(isNull(a.detail) ? {} : { detail: str(a.detail) }),
  }));
  // building shows while a deploy runs, even with an older build still serving
  const lastOut = last ? depRow(last, isNull(r.current_deployment) ? null : str(r.current_deployment)) : null;
  const state =
    (lastOut && lastOut.state === "building") || lastOut?.state === "queued"
      ? "building"
      : flag(r.live)
        ? "ready"
        : lastOut?.state === "failed" && isNull(r.container_id)
          ? "failed"
          : "stopped";
  return {
    deployed: true,
    source,
    limits: limitsOf(r),
    addons,
    autoDeploy: flag(r.auto_deploy),
    passwordSet: !isNull(r.password_hash),
    state,
    ...(lastOut ? { lastDeploy: lastOut } : {}),
  };
}

export const targetOfRow = (r: Row): RouteTarget => ({
  ...(isNull(r.computer_id) ? {} : { computerId: str(r.computer_id) }),
  ...(isNull(r.port) ? {} : { port: num(r.port) }),
  ...(isNull(r.target_folder) ? {} : { folderId: str(r.target_folder) }),
  ...(isNull(r.container_id) ? {} : { container: str(r.container_id) }),
  ...(isNull(r.service) ? {} : { service: str(r.service) }),
});

// ---- input

function cleanName(ctx: Ctx, raw: string): string {
  const n = raw.trim();
  if (n.length === 0 || n.length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(n))
    fail(ctx, "validation.bad_input", "A name is 1 to 80 characters without control characters.", { field: "name" });
  return n;
}

function slugOf(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s === "" ? "site" : s;
}

function cleanSlug(ctx: Ctx, raw: string): string {
  const s = raw.trim().toLowerCase();
  if (!SLUG.test(s) || RESERVED_SLUGS.has(s))
    fail(ctx, "validation.bad_input", "The address name uses lowercase letters, digits and dashes.", { field: "slug" });
  return s;
}

function freeSlug(ctx: Ctx, wanted: string, own: string | null): string {
  const base = RESERVED_SLUGS.has(wanted) ? `${wanted}-site` : wanted;
  for (let n = 1; n < 200; n++) {
    const s = n === 1 ? base : `${base}-${n}`;
    const taken = one(ctx, "SELECT id FROM sites_site WHERE slug = ? AND deleted_at IS NULL", s);
    if (!taken || taken.id === own) return s;
  }
  return `${base}-${hexOf(own ?? nid(ctx, "sit")).slice(-6)}`;
}

function cleanPort(ctx: Ctx, port: number | undefined): number | undefined {
  if (port === undefined) return undefined;
  if (port < 1 || port > 65535 || RESERVED_PORTS.has(port))
    fail(ctx, "validation.bad_input", "That port cannot be served. Use the port your app listens on.", {
      field: "port",
    });
  return port;
}

function accessOf(ctx: Ctx, raw: string | undefined, fallback: Access, deployed = false): Access {
  if (raw === undefined) return fallback;
  if (!ACCESS.includes(raw))
    fail(ctx, "validation.bad_input", "Access is public, space, private or password.", { field: "access" });
  // a password is asked at a site's own address, which only a site Vyre deploys has: a route to a computer has no page to ask it on, and must never be open while it says it is not
  if (raw === "password" && !deployed)
    fail(
      ctx,
      "validation.precondition_failed",
      "A password needs a site Vyre deploys at its own address. Use space or private.",
      { field: "access" },
    );
  return raw as Access;
}

/** Serving reads as the server, so what a site points at is checked against the caller here: nobody puts up a computer or a folder they could not use themselves. */
async function mustComputer(ctx: Ctx, computerId: string | undefined): Promise<void> {
  if (computerId === undefined) return;
  await ctx.call("computers.get", { computerId });
  if (ctx.authorize({ perm: null, level: "use" }, { type: "computer", id: computerId }).effect !== "allow")
    fail(ctx, "permission.no_grant", "You cannot use that computer.", { computerId });
}

function mustFolder(ctx: Ctx, folderId: string | undefined): void {
  if (folderId === undefined) return;
  if (ctx.authorize({ perm: null, level: "view" }, { type: "folder", id: folderId }).effect !== "allow")
    fail(ctx, "permission.no_grant", "You cannot read that folder.", { folderId });
}

/**
 * A service on this server, as host:port. It is on a list an admin approved, checked here when the site is made or changed and again by the host at every request, and the site is for the Space or
 * private: a service of this server is never put on the open internet by a site.
 */
function cleanService(ctx: Ctx, raw: string): string {
  const s = parseService(raw);
  if (!s)
    fail(ctx, "validation.bad_input", "A service is a host and a port, like host.docker.internal:4460.", {
      field: "service",
    });
  if (host?.serviceAllowed?.(s.host, s.port) !== true)
    fail(
      ctx,
      "validation.precondition_failed",
      `${s.host}:${s.port} is not an approved service on this server. An admin approves it first (Console, Settings, Services).`,
      { field: "service" },
    );
  return `${s.host}:${s.port}`;
}

/**
 * The short name of a service site: the one asked for, else the site's own name made into one. It is unique among the Space's sites, and registered for the Space where it has a phone name, which says no
 * (in plain words) when `<name>-<slug>` is already the name of a Space.
 */
async function claimSlug(ctx: Ctx, wanted: string | undefined, name: string, own: string | null): Promise<string> {
  const slug = wanted === undefined ? slugOfName(name) : wanted.trim().toLowerCase();
  if (!isServiceSlug(slug))
    fail(
      ctx,
      "validation.bad_input",
      "A short name is 2 to 20 lowercase letters, digits and single hyphens, like docs or doc-studio. Give one for this service.",
      { field: "serviceSlug" },
    );
  const taken = one(ctx, "SELECT id FROM sites_site WHERE service_slug = ? AND deleted_at IS NULL", slug);
  if (taken && taken.id !== own)
    fail(ctx, "validation.duplicate", `Another site of this Space already uses the short name ${slug}. Pick another.`, {
      field: "serviceSlug",
    });
  if (own !== null && one(ctx, "SELECT service_slug FROM sites_site WHERE id = ?", own)?.service_slug === slug)
    return slug;
  const said = await host?.serviceSlugClaim?.(slug);
  const address = (await host?.serviceHost?.(slug)) ?? slug;
  if (said === "taken")
    fail(
      ctx,
      "validation.duplicate",
      `${address} is already the name of a Space, so this service cannot open there. Pick another short name.`,
      { field: "serviceSlug" },
    );
  if (said === "invalid")
    fail(ctx, "validation.bad_input", `${address} cannot be used as a name. Pick another short name.`, {
      field: "serviceSlug",
    });
  if (said === "unavailable")
    fail(
      ctx,
      "validation.precondition_failed",
      "The short name could not be registered just now (this server is not connected to the relay). Try again in a moment.",
      { field: "serviceSlug" },
    );
  return slug;
}

/** The name the site will have after this update: the one asked for, else the one it has (for a short name made from it). */
function cleanedNameOf(ctx: Ctx, o: Record<string, unknown>, site: Row): string {
  const n = optStr(ctx, o, "name");
  return n === undefined ? str(site.name) : cleanName(ctx, n);
}

function needsTarget(ctx: Ctx, r: Row): void {
  if (!isNull(r.source) && isNull(r.container_id))
    fail(ctx, "validation.precondition_failed", "Deploy it first: nothing is running yet.");
  if (isNull(r.port) && isNull(r.target_folder) && isNull(r.service))
    fail(
      ctx,
      "validation.precondition_failed",
      "Say where it runs first: a port on a computer, a folder in Files, or a service on this server.",
    );
}

// ---- create, read, change

async function sitesCreate(ctx: Ctx, input: unknown): Promise<{ site: unknown }> {
  const o = rec(ctx, input);
  const name = cleanName(ctx, reqStr(ctx, o, "name"));
  const kind = optStr(ctx, o, "kind") ?? "site";
  if (!KINDS.includes(kind)) fail(ctx, "validation.bad_input", "That kind of site is not known.", { field: "kind" });
  const source = o.source !== undefined && o.source !== null && kind !== "artifact" ? cleanSource(ctx, o.source) : null;
  await mayAimSource(ctx, source);
  const limits = o.limits !== undefined && o.limits !== null ? cleanLimits(ctx, o.limits) : null;
  const rawService = optStr(ctx, o, "service");
  if (
    rawService !== undefined &&
    (kind === "artifact" ||
      source !== null ||
      optStr(ctx, o, "computerId") !== undefined ||
      optInt(ctx, o, "port") !== undefined ||
      optStr(ctx, o, "folderId") !== undefined)
  )
    fail(ctx, "validation.bad_input", "A service is the whole target: no computer, port, folder or source with it.", {
      field: "service",
    });
  const service = rawService === undefined ? null : cleanService(ctx, rawService);
  const rawSlug0 = optStr(ctx, o, "serviceSlug");
  if (rawSlug0 !== undefined && service === null)
    fail(ctx, "validation.bad_input", "A short name belongs to a service site: give the service too.", {
      field: "serviceSlug",
    });
  // a site Vyre deploys is for the Space until someone says otherwise: an internal dashboard is the common case, and public is an outward act
  const access = accessOf(
    ctx,
    optStr(ctx, o, "access"),
    kind === "artifact" ? "private" : source || service ? "space" : "public",
    source !== null,
  );
  if (service !== null && access !== "space" && access !== "private")
    fail(ctx, "validation.bad_input", "A service of this server is for the Space or private, never public.", {
      field: "access",
    });
  const serviceSlug = service === null ? null : await claimSlug(ctx, rawSlug0, name, null);
  const computerId = optStr(ctx, o, "computerId");
  const port = cleanPort(ctx, optInt(ctx, o, "port"));
  await mustComputer(ctx, computerId);
  mustFolder(ctx, optStr(ctx, o, "folderId"));
  const rawSlug = optStr(ctx, o, "slug");
  const slug =
    kind === "artifact" ? null : freeSlug(ctx, rawSlug === undefined ? slugOf(name) : cleanSlug(ctx, rawSlug), null);
  const id = nid(ctx, "sit");
  const now = ctx.now();
  ctx.db.run(
    "INSERT INTO sites_site (id, name, kind, owner, repo_url, repo_folder_id, template_kit, state, settings, staging_secret, service_principal, created_at, updated_at, deleted_at, slug, computer_id, port, target_folder, access, live, blocked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    name,
    kind,
    ctx.actingFor ?? ctx.principal.id,
    optStr(ctx, o, "repoUrl") ?? null,
    null,
    optStr(ctx, o, "templateKit") ?? null,
    "stopped",
    "{}",
    null,
    `svc_site_${hexOf(id)}`,
    now,
    now,
    null,
    slug,
    source ? null : (computerId ?? null),
    source ? null : (port ?? null),
    source ? null : (optStr(ctx, o, "folderId") ?? null),
    access,
    0,
    0,
  );
  if (source)
    ctx.db.run(
      "UPDATE sites_site SET source = ?, limits = ?, auto_deploy = ? WHERE id = ?",
      JSON.stringify(source),
      limits ? JSON.stringify(limits) : null,
      source.repo ? 1 : 0,
      id,
    );
  if (service !== null)
    ctx.db.run("UPDATE sites_site SET service = ?, service_slug = ? WHERE id = ?", service, serviceSlug, id);
  touchActivity(ctx.db, id, "site.created", now);
  ctx.emit("site.created", `site/${id}`, { siteId: id, name, ...(access === "private" ? { private: true } : {}) });
  return { site: siteOut(ctx, mustSite(ctx, id)) };
}

/** What an artifact adds to its row when read: the picture taken at publish, the chat that made it (with its title, read now), and the people it is shared with (the Access sheet's own list, direct shares only). */
async function artifactExtras(ctx: Ctx, r: Row): Promise<Record<string, unknown>> {
  if (r.kind !== "artifact") return {};
  let kept: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(isNull(r.settings) ? "{}" : str(r.settings));
    if (v !== null && typeof v === "object") kept = v as Record<string, unknown>;
  } catch {
    /* an old row with no settings */
  }
  const out: Record<string, unknown> = {};
  if (typeof kept["thumb"] === "string") out["thumb"] = kept["thumb"];
  if (typeof kept["chatId"] === "string") {
    out["chatId"] = kept["chatId"];
    try {
      const t = (await ctx.call("threads.get", { threadId: kept["chatId"] })) as { thread?: { title?: unknown } };
      if (typeof t.thread?.title === "string" && t.thread.title !== "") out["chatTitle"] = t.thread.title;
    } catch {
      /* the chat is gone or not readable by this person: the card shows no source */
    }
  }
  try {
    const sh = (await ctx.call("access.shares_of", { resource: { type: "site", id: str(r.id) } })) as {
      shares?: { through?: string; grant?: { subject?: { kind?: string; id?: string } } }[];
    };
    const people = new Set<string>();
    const audience = new Set<string>();
    for (const x of sh.shares ?? []) {
      const sub = x.grant?.subject;
      if (!sub || typeof sub.id !== "string" || x.through === "owner") continue;
      if (sub.kind === "link") audience.add("link");
      else if (sub.kind === "group" && sub.id === "grp_everyone") audience.add("space");
      else if (sub.kind === "person" && sub.id !== str(r.owner)) people.add(sub.id); // direct or inherited from a folder
    }
    if (people.size > 0) out["sharedWith"] = [...people];
    if (audience.size > 0) out["sharedAudience"] = [...audience];
  } catch {
    /* a person who cannot read the shares sees none */
  }
  return out;
}

async function sitesGet(ctx: Ctx, input: unknown): Promise<{ site: unknown }> {
  const r = mustSite(ctx, reqStr(ctx, rec(ctx, input), "siteId"));
  return { site: { ...siteOut(ctx, r), ...(await artifactExtras(ctx, r)) } };
}

async function sitesList(ctx: Ctx, input: unknown): Promise<{ sites: unknown[]; next?: string; total: number }> {
  const o = rec(ctx, input);
  const limit = Math.min(optInt(ctx, o, "limit") ?? PAGE_DEFAULT, PAGE_MAX);
  const cursor = optStr(ctx, o, "cursor");
  const offset = cursor !== undefined && /^[0-9]{1,9}$/.test(cursor) ? Number(cursor) : 0;
  const kind = optStr(ctx, o, "kind");
  const section = optStr(ctx, o, "section");
  const me = ctx.actingFor ?? ctx.principal.id;
  let rows = many(ctx, "SELECT * FROM sites_site WHERE deleted_at IS NULL");
  if (kind === "artifact") rows = rows.filter((r) => r.kind === "artifact");
  else if (kind === "site") rows = rows.filter((r) => r.kind !== "artifact");
  if (section === "personal") rows = rows.filter((r) => r.owner === me);
  if (section === "shared") rows = rows.filter((r) => r.owner !== me);
  rows = rows.filter(
    (r) => ctx.authorize({ perm: null, level: "view" }, { type: "site", id: str(r.id) }).effect === "allow",
  );
  rows.sort((a, b) => num(b.updated_at) - num(a.updated_at) || str(a.id).localeCompare(str(b.id)));
  const page = rows.slice(offset, offset + limit);
  const out: { sites: unknown[]; next?: string; total: number } = {
    sites: await Promise.all(page.map(async (r) => ({ ...siteOut(ctx, r), ...(await artifactExtras(ctx, r)) }))),
    total: rows.length,
  };
  if (offset + limit < rows.length) out.next = String(offset + limit);
  return out;
}

/** A caller that read the site at updatedAt N is refused when it has changed since (F50): its change is not written over someone else's. Without expectedUpdatedAt nothing is checked. */
function unchangedSince(ctx: Ctx, site: Row, o: Record<string, unknown>): void {
  const expected = optInt(ctx, o, "expectedUpdatedAt");
  if (expected !== undefined && expected !== num(site.updated_at))
    fail(
      ctx,
      "validation.version_conflict",
      "This changed after it was read, so this change was not saved. Read it again and redo the change.",
    );
}

async function sitesUpdate(ctx: Ctx, input: unknown): Promise<{ site: unknown }> {
  const o = rec(ctx, input);
  const site = mustSite(ctx, reqStr(ctx, o, "siteId"));
  unchangedSince(ctx, site, o);
  const name = optStr(ctx, o, "name");
  if (
    o.settings !== null &&
    typeof o.settings === "object" &&
    !Array.isArray(o.settings) &&
    Object.hasOwn(o.settings, "serverFolder")
  )
    fail(ctx, "validation.bad_input", "serverFolder is kept by the server and cannot be set.", {
      field: "settings.serverFolder",
    });
  const deployed = !isNull(site.source) || (o.source !== undefined && o.source !== null);
  // who may reach a site is the owner's to say, or whoever manages it (F56 R1, 14 Nov 2026): not a member who may only edit, and not an agent, whose Edit never reaches this (no Gate-held path for an agent exists)
  if (optStr(ctx, o, "access") !== undefined && o.access !== site.access) {
    if (
      ctx.principal.kind !== "person" ||
      ctx.authorize({ perm: null, level: "manage" }, { type: "site", id: str(site.id) }).effect !== "allow"
    )
      fail(
        ctx,
        "permission.no_grant",
        ONLY_ITS_OWNER_OPENS,
        { field: "access" },
      );
  }
  const access = accessOf(ctx, optStr(ctx, o, "access"), str(site.access) as Access, deployed);
  // every refusal comes before the first write (ruling 90): the checks, then the source, limits and auto-deploy, then the rest
  const given = o.source !== undefined && o.source !== null ? cleanSource(ctx, o.source) : null;
  await mayAimSource(ctx, given);
  const source = given ? JSON.stringify(given) : null;
  const limits = o.limits !== undefined && o.limits !== null ? JSON.stringify(cleanLimits(ctx, o.limits)) : null;
  const auto = optBool(ctx, o, "autoDeploy");
  if (access === "password" && isNull(site.password_hash))
    fail(ctx, "validation.precondition_failed", "Set the password first, then switch access to password.", {
      field: "access",
    });
  const port = cleanPort(ctx, optInt(ctx, o, "port"));
  const computerId = optStr(ctx, o, "computerId");
  await mustComputer(ctx, computerId);
  const folderId = optStr(ctx, o, "folderId");
  mustFolder(ctx, folderId);
  // a service is the whole target: setting one replaces any other, and setting another target takes the service away
  const rawService = optStr(ctx, o, "service");
  const otherTarget = computerId !== undefined || port !== undefined || folderId !== undefined;
  if (rawService !== undefined && (otherTarget || deployed || site.kind === "artifact"))
    fail(ctx, "validation.bad_input", "A service is the whole target: no computer, port, folder or source with it.", {
      field: "service",
    });
  const service = rawService === undefined ? undefined : cleanService(ctx, rawService);
  const rawSlug = optStr(ctx, o, "serviceSlug");
  if (rawSlug !== undefined && service === undefined && isNull(site.service))
    fail(ctx, "validation.bad_input", "A short name belongs to a service site: give the service too.", {
      field: "serviceSlug",
    });
  const oldSlug = isNull(site.service_slug) ? null : str(site.service_slug);
  const keepsService = service !== undefined || (!otherTarget && !isNull(site.service));
  const newSlug = !keepsService
    ? null
    : service !== undefined || rawSlug !== undefined
      ? await claimSlug(ctx, rawSlug ?? oldSlug ?? undefined, cleanedNameOf(ctx, o, site), str(site.id))
      : oldSlug;
  const serviceAfter = service ?? (otherTarget ? null : isNull(site.service) ? null : str(site.service));
  if (serviceAfter !== null && access !== "space" && access !== "private")
    fail(ctx, "validation.bad_input", "A service of this server is for the Space or private, never public.", {
      field: "access",
    });
  const cleanedName = name === undefined ? site.name : cleanName(ctx, name);
  unchangedSince(ctx, mustSite(ctx, str(site.id)), o); // the awaits above let another change land: check again in the same step as the first write
  if (source !== null)
    // another source is another branch on another host: what was found out about the old one is no longer known
    ctx.db.run("UPDATE sites_site SET source = ?, protection = NULL WHERE id = ?", source, site.id);
  if (limits !== null) ctx.db.run("UPDATE sites_site SET limits = ? WHERE id = ?", limits, site.id);
  if (auto !== undefined) ctx.db.run("UPDATE sites_site SET auto_deploy = ? WHERE id = ?", auto ? 1 : 0, site.id);
  // becoming public is an outward act: it comes down here and goes back up through sites.promote and the Gate
  const live = flag(site.live) && !(access === "public" && site.access !== "public");
  // and a site that stops being public takes its custom domains down with it
  if (site.access === "public" && access !== "public") await routeDomains(ctx, site, false);
  ctx.db.run(
    "UPDATE sites_site SET name = ?, access = ?, port = ?, computer_id = ?, target_folder = ?, live = ?, updated_at = ? WHERE id = ?",
    cleanedName,
    access,
    port ?? site.port ?? null,
    computerId ?? site.computer_id ?? null,
    folderId ?? site.target_folder ?? null,
    live ? 1 : 0,
    ctx.now(),
    site.id,
  );
  if (service !== undefined)
    ctx.db.run(
      "UPDATE sites_site SET service = ?, service_slug = ?, computer_id = NULL, port = NULL, target_folder = NULL WHERE id = ?",
      service,
      newSlug,
      site.id,
    );
  else if (otherTarget && !isNull(site.service))
    ctx.db.run("UPDATE sites_site SET service = NULL, service_slug = NULL WHERE id = ?", site.id);
  else if (newSlug !== oldSlug) ctx.db.run("UPDATE sites_site SET service_slug = ? WHERE id = ?", newSlug, site.id);
  // the short name given up is given back to the relay (a site that changed its slug, lost its service, or was moved to another target)
  if (oldSlug !== null && oldSlug !== newSlug) await host?.serviceSlugRelease?.(oldSlug).catch(() => undefined);
  // who may reach a site is a decision the kernel makes too (F48, 14 Nov 2026): the change is an event, so the site's registration follows it
  if (access !== site.access) ctx.emit("site.access_changed", `site/${site.id}`, { siteId: str(site.id), access });
  return { site: siteOut(ctx, mustSite(ctx, str(site.id))) };
}

async function sitesDelete(ctx: Ctx, input: unknown): Promise<{ deleted: boolean }> {
  const site = mustSite(ctx, reqStr(ctx, rec(ctx, input), "siteId"));
  const now = ctx.now();
  // an artifact's pages are files in a folder: deleting the artifact takes the folder, and so every page in it, out of reach and out of search for everyone, the person it was shared with included (F62). It goes to the
  // owner's Trash like any deleted folder. It is done first, so a failure leaves the artifact as it was rather than half deleted.
  if (site.kind === "artifact" && !isNull(site.target_folder)) {
    await ctx.call("files.folder.delete", { folderId: str(site.target_folder) });
    // and what it was shared with goes too: a file in Trash still reads for whoever reaches it, and its pages are reached through the artifact, so the artifact's shares end with it
    await ctx.call("access.unshare", { resource: { type: "site", id: str(site.id) } });
  }
  await routeDomains(ctx, site, false);
  await host?.hostRoute?.(str(site.id), false).catch(() => undefined);
  if (!isNull(site.service_slug)) await host?.serviceSlugRelease?.(str(site.service_slug)).catch(() => undefined);
  await stopDeployed(ctx, site, true);
  ctx.db.run("DELETE FROM sites_domain WHERE site_id = ?", site.id);
  ctx.db.run("DELETE FROM sites_ticket WHERE site_id = ?", site.id);
  ctx.db.run(
    "UPDATE sites_site SET state = ?, live = ?, slug = ?, deleted_at = ?, updated_at = ? WHERE id = ?",
    "stopped",
    0,
    null,
    now,
    now,
    site.id,
  );
  return { deleted: true };
}

// ---- going live

function goLive(ctx: Ctx, site: Row): { site: unknown } {
  const id = str(site.id);
  needsTarget(ctx, site);
  if (flag(site.blocked))
    fail(ctx, "validation.precondition_failed", "This site was taken down by an admin of this server.");
  const now = ctx.now();
  ctx.db.run("UPDATE sites_site SET live = ?, state = ?, updated_at = ? WHERE id = ?", 1, "ready", now, id);
  touchActivity(ctx.db, id, "site.published", now);
  const fresh = mustSite(ctx, id);
  const url = urlOf(fresh);
  ctx.emit("site.published", `site/${id}`, {
    siteId: id,
    ...(url ? { url } : {}),
    access: str(fresh.access) as Access,
  });
  return { site: siteOut(ctx, fresh) };
}

/** A site's custom domains follow it: up when it goes live, down when it stops or stops being public. The record stays, so publishing again brings them back. */
async function routeDomains(ctx: Ctx, site: Row, up: boolean): Promise<void> {
  if (!edge || !isNull(site.source)) return;
  const target = targetOfRow(site);
  for (const d of many(ctx, "SELECT * FROM sites_domain WHERE site_id = ?", site.id)) {
    try {
      if (up && target.port !== undefined) await edge.setRoute(target, str(d.domain), target.port);
      else await edge.removeRoute(target, str(d.domain));
    } catch (e) {
      ctx.log.warn("sites: a domain route did not change", {
        domain: str(d.domain),
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
}

/** A computer that serves a site stays awake. One the caller cannot configure keeps its idle time, and the skill says so. */
async function keepAwake(ctx: Ctx, site: Row): Promise<void> {
  if (isNull(site.computer_id)) return;
  try {
    await ctx.call("computers.configure", { computerId: str(site.computer_id), idleSleepMinutes: 0 });
  } catch (e) {
    ctx.log.warn("sites: the computer keeps its idle sleep", { error: e instanceof Error ? e.message : String(e) });
  }
}

async function sitesPromote(ctx: Ctx, input: unknown): Promise<{ site: unknown }> {
  const site = mustSite(ctx, reqStr(ctx, rec(ctx, input), "siteId"));
  if (site.access !== "public")
    fail(
      ctx,
      "validation.precondition_failed",
      "This site is not public. Change its access to public first, or use sites_publish.",
    );
  await keepAwake(ctx, site);
  const out = goLive(ctx, site);
  if (!isNull(site.source)) await host?.hostRoute?.(str(site.id), true).catch(() => undefined);
  else await routeDomains(ctx, site, true);
  return out;
}

async function sitesPublish(ctx: Ctx, input: unknown): Promise<{ site: unknown }> {
  const site = mustSite(ctx, reqStr(ctx, rec(ctx, input), "siteId"));
  if (site.access === "public")
    fail(ctx, "validation.precondition_failed", "Going public is held for approval: use sites_promote.");
  await keepAwake(ctx, site);
  const out = goLive(ctx, site);
  if (!isNull(site.source)) await host?.hostRoute?.(str(site.id), true).catch(() => undefined);
  return out;
}

async function sitesStop(ctx: Ctx, input: unknown): Promise<{ site: unknown }> {
  const site = mustSite(ctx, reqStr(ctx, rec(ctx, input), "siteId"));
  const id = str(site.id);
  const now = ctx.now();
  ctx.db.run("UPDATE sites_site SET live = ?, state = ?, updated_at = ? WHERE id = ?", 0, "stopped", now, id);
  await routeDomains(ctx, site, false);
  touchActivity(ctx.db, id, "site.stopped", now);
  ctx.emit("site.stopped", `site/${id}`, { siteId: id });
  return { site: siteOut(ctx, mustSite(ctx, id)) };
}

async function sitesStatus(
  ctx: Ctx,
  input: unknown,
): Promise<{ answering: boolean; detail?: string; url?: string; live: boolean; blocked: boolean }> {
  const site = mustSite(ctx, reqStr(ctx, rec(ctx, input), "siteId"));
  const url = urlOf(site);
  const base = { live: flag(site.live), blocked: flag(site.blocked), ...(url ? { url } : {}) };
  if (!isNull(site.target_folder)) return { ...base, answering: true };
  if (!isNull(site.source) && isNull(site.container_id))
    return { ...base, answering: false, detail: "It is not deployed yet." };
  if (isNull(site.port)) return { ...base, answering: false, detail: "It has no port yet." };
  if (!host) return { ...base, answering: false, detail: "This server cannot reach computers yet." };
  const p = await host.probe(targetOfRow(site));
  return { ...base, answering: p.answering, ...(p.detail ? { detail: p.detail } : {}) };
}

async function sitesHost(
  ctx: Ctx,
): Promise<{ origin?: string; relay: boolean; computers: boolean; domains: boolean; domainsNeed?: string }> {
  const o = host?.origin() ?? null;
  let computers = false;
  try {
    computers = ((await ctx.call("computers.hosts", {})) as { available?: boolean }).available === true;
  } catch {
    /* no computers module: none */
  }
  // the runner is a separate process: it may be starting, or gone
  const deploy = runnerOf !== null && (await runnerOf.ping());
  const sitesDomain = host?.sitesDomain?.() ?? null;
  const domains = computers || (deploy && !!o && !o.relay);
  const need = deploy
    ? null
    : runnerOf
      ? "The sites runner on this server is not answering. An admin restarts the server (docker compose up -d)."
      : deployNeed();
  return {
    ...(o ? { origin: o.origin } : {}),
    relay: o?.relay === true,
    computers,
    domains,
    ...(domains ? {} : { domainsNeed: "A custom domain needs a server with a public address." }),
    deploy,
    ...(need ? { deployNeed: need } : {}),
    ...(sitesDomain ? { sitesDomain } : {}),
  };
}

async function sitesLogs(ctx: Ctx, input: unknown): Promise<{ lines: string[]; state?: string }> {
  const o = rec(ctx, input);
  const site = mustSite(ctx, reqStr(ctx, o, "siteId"));
  const tail = optInt(ctx, o, "tail") ?? 200;
  if (tail < 1 || tail > 1000)
    fail(ctx, "validation.bad_input", "Tail is between 1 and 1000 lines.", { field: "tail" });
  if (!isNull(site.source)) return deployedLogs(ctx, site, o, tail);
  if (!host?.logs || isNull(site.computer_id)) return { lines: [] };
  try {
    return { lines: await host.logs(targetOfRow(site), str(site.slug) || hexOf(str(site.id)), tail) };
  } catch (e) {
    ctx.log.warn("sites: logs unavailable", { error: e instanceof Error ? e.message : String(e) });
    return { lines: [] };
  }
}

// ---- artifacts

/** The largest thumbnail kept (a data URL, about 120 by 80 pixels). */
const THUMB_MAX = 60_000;

type Published = { artifactId: string; url?: string; updatedAt: number; updated: boolean; opened: boolean; leftOut?: string[] };
/** Pages being republished right now by a caller that named the version it read: the check and the write are separated by awaits (the page's files), so a second such republish of the same page meanwhile is refused (F50). */
const republishing = new Set<string>();

async function artifactPublishGuarded(ctx: Ctx, input: unknown): Promise<Published> {
  const o = rec(ctx, input);
  const named = optStr(ctx, o, "artifactId");
  if (named === undefined || optInt(ctx, o, "expectedUpdatedAt") === undefined) return artifactPublish(ctx, input);
  if (republishing.has(named))
    fail(
      ctx,
      "validation.version_conflict",
      "This page is being changed at this moment, so this change was not saved. Read it again and redo the change.",
    );
  republishing.add(named);
  try {
    return await artifactPublish(ctx, input);
  } finally {
    republishing.delete(named);
  }
}

async function artifactPublish(ctx: Ctx, input: unknown): Promise<Published> {
  const o = rec(ctx, input);
  const title = cleanName(ctx, reqStr(ctx, o, "title"));
  const html = optStr(ctx, o, "html");
  const fileId = optStr(ctx, o, "fileId");
  const folderIn = optStr(ctx, o, "folderId");
  const localPath = optStr(ctx, o, "path");
  const port = cleanPort(ctx, optInt(ctx, o, "port"));
  const thumb = optStr(ctx, o, "thumb");
  const note = optStr(ctx, o, "note");
  if (
    thumb !== undefined &&
    (thumb.length > THUMB_MAX || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(thumb))
  )
    fail(ctx, "validation.bad_input", "A thumbnail is a small png, jpeg or webp data URL.", { field: "thumb" });
  let computerId = optStr(ctx, o, "computerId");
  const given = (
    [
      ["html", html],
      ["fileId", fileId],
      ["folderId", folderIn],
      ["path", localPath],
      ["port", port],
    ] as const
  )
    .filter(([, v]) => v !== undefined)
    .map(([k]) => k);
  if (given.length !== 1)
    fail(
      ctx,
      "validation.bad_input",
      given.length === 0
        ? 'Say what to publish: give exactly one of html, fileId, folderId, path or port, for example {"title":"Q3 plan","html":"<h1>Q3 plan</h1>"}.'
        : `You gave ${given.join(" and ")}. Give exactly one of html, fileId, folderId, path or port.`,
      { field: "html" },
    );
  // a port with no computer named is on the agent's own computer, when it has one
  if (port !== undefined && computerId === undefined && ctx.principal.kind === "agent") {
    try {
      computerId = (
        (await ctx.call("computers.list", {})) as { computers?: { computerId?: string; agentId?: string }[] }
      ).computers?.find((c) => c.agentId === ctx.principal.id)?.computerId;
    } catch {
      /* no computers here: the port is on this machine */
    }
  }
  await mustComputer(ctx, computerId);
  mustFolder(ctx, folderIn);
  const me = ctx.actingFor ?? ctx.principal.id;
  const wanted = optStr(ctx, o, "artifactId");
  let row: Row | undefined =
    wanted !== undefined
      ? mustSite(ctx, wanted)
      : many(ctx, "SELECT * FROM sites_site WHERE kind = ? AND owner = ? AND deleted_at IS NULL", "artifact", me).find(
          (r) => r.name === title,
        );
  if (row && row.kind !== "artifact")
    fail(ctx, "validation.bad_input", "That is a site, not an artifact.", { field: "artifactId" });
  if (
    row &&
    row.owner !== me &&
    ctx.authorize({ perm: null, level: "edit" }, { type: "site", id: str(row.id) }).effect !== "allow"
  )
    fail(ctx, "permission.no_grant", "You can see that artifact but cannot change it.");
  // the page may have been found by its title, which the door did not see
  if (
    row &&
    ctx.authorize({ perm: null, level: "edit", cap: "sites.artifact_publish" }, { type: "site", id: str(row.id) })
      .reason === ARCHIVED_REASON
  )
    fail(ctx, "validation.precondition_failed", ARCHIVED_LINE);
  if (row) unchangedSince(ctx, row, o); // before anything is written to the page
  // a server with no artifact store refuses before the first write, so a refused call leaves nothing behind
  if ((html !== undefined || fileId !== undefined || localPath !== undefined) && !host?.artifacts)
    fail(ctx, "validation.precondition_failed", "This server cannot keep artifacts yet.");
  // what is to be published is read before anything is written, so a file or path that cannot be read leaves no new page behind
  let fromFile: { base64?: string; mime?: string } | undefined;
  let fromPath: LocalFile[] | undefined;
  if (fileId !== undefined) {
    fromFile = (await ctx.call("files.read", { fileId, as: "base64" })) as { base64?: string; mime?: string };
    if (typeof fromFile.base64 !== "string")
      fail(ctx, "validation.precondition_failed", "That file could not be read.");
  } else if (localPath !== undefined) {
    const got = host?.readLocal ? await host.readLocal(localPath) : null;
    if (got === null)
      fail(
        ctx,
        "validation.precondition_failed",
        "That path is not on this machine. Pass html, or save it to Files and pass fileId or folderId.",
        { field: "path" },
      );
    if (got.length === 0 || got.length > FILES_MAX)
      fail(ctx, "validation.too_large", "A published folder holds 1 to 200 files.", { field: "path" });
    fromPath = got;
  }
  const updated = row !== undefined;
  const id = row ? str(row.id) : nid(ctx, "sit");
  const now = ctx.now();
  if (!row) {
    ctx.db.run(
      "INSERT INTO sites_site (id, name, kind, owner, repo_url, repo_folder_id, template_kit, state, settings, staging_secret, service_principal, created_at, updated_at, deleted_at, slug, computer_id, port, target_folder, access, live, blocked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      title,
      "artifact",
      me,
      null,
      null,
      null,
      "stopped",
      "{}",
      null,
      `svc_site_${hexOf(id)}`,
      now,
      now,
      null,
      null,
      null,
      null,
      null,
      "private",
      0,
      0,
    );
    ctx.emit("site.created", `site/${id}`, { siteId: id, name: title, private: true });
    row = mustSite(ctx, id);
  }
  let folderId: string | null = folderIn ?? null;
  let leftOut: string[] = [];
  // set when the server itself makes the artifact's folder: only such a folder may be moved under the artifact in the access tree (never one a caller named)
  let madeFolder = false;
  if (html !== undefined || fileId !== undefined || localPath !== undefined) {
    const store = host?.artifacts as NonNullable<NonNullable<typeof host>["artifacts"]>; // a server with none was refused above, before anything was written
    madeFolder = isNull(row.target_folder);
    folderId = madeFolder ? await store.folder(id, title) : str(row.target_folder);
    const put = (name: string, base64: string, mime: string): Promise<void> =>
      store.put(folderId as string, name, base64, mime);
    if (html !== undefined) await put("index.html", Buffer.from(html, "utf8").toString("base64"), "text/html");
    else if (fromFile !== undefined) await put("index.html", fromFile.base64 as string, fromFile.mime ?? "text/html");
    else if (fromPath !== undefined) {
      if (fromPath.length === 1)
        await put("index.html", (fromPath[0] as LocalFile).base64, (fromPath[0] as LocalFile).mime);
      else {
        for (const f of fromPath) await put(f.path.replaceAll("/", "__"), f.base64, f.mime);
        const whole = onePage(fromPath); // written last, so what is served is the folded page
        if (whole !== null) {
          await put("index.html", Buffer.from(whole.page, "utf8").toString("base64"), "text/html");
          leftOut = whole.leftOut;
        }
      }
    }
  }
  ctx.db.run(
    "UPDATE sites_site SET port = ?, computer_id = ?, target_folder = ?, live = ?, state = ?, updated_at = ? WHERE id = ?",
    port ?? null,
    port === undefined ? null : (computerId ?? null),
    port === undefined ? folderId : null,
    1,
    "ready",
    now,
    id,
  );
  const model = await writerModel(ctx); // read before the settings, so nothing runs between reading them and writing them
  // the picture and the chat that made it are kept with the artifact; the first chat stays its source
  let kept: Record<string, unknown> = {};
  try {
    const at = mustSite(ctx, id);
    const v: unknown = JSON.parse(isNull(at.settings) ? "{}" : str(at.settings));
    if (v !== null && typeof v === "object") kept = v as Record<string, unknown>;
  } catch {
    /* an old row */
  }
  addVersion(kept, { by: ctx.principal.id, at: now, model, note });
  if (thumb !== undefined) {
    kept["thumb"] = thumb;
    kept["thumbAt"] = now;
  }
  if (ctx.thread && kept["chatId"] === undefined) kept["chatId"] = ctx.thread;
  if (madeFolder && folderId !== null) kept["serverFolder"] = folderId;
  if (fileId !== undefined) kept["fromFile"] = fileId; // a page made from a project's file belongs to that project
  ctx.db.run("UPDATE sites_site SET settings = ? WHERE id = ?", JSON.stringify(kept), id);
  touchActivity(ctx.db, id, "site.published", now);
  const fresh = mustSite(ctx, id);
  const url = urlOf(fresh);
  ctx.emit("site.published", `site/${id}`, { siteId: id, ...(url ? { url } : {}), access: "private" });
  // The asker's app opens it in a tab only when it said this chat is open for them (sites.chat_viewing); the card in the chat is posted either way. `opened` is true only when the card went out
  // marked for them, so the app that has the chat open opens the tab. Anything less and the agent says it is published and the card has Open.
  const asker = askerOf(ctx);
  const openFor = asker !== null && ctx.thread && isViewing(asker, ctx.thread, ctx.now()) ? asker : undefined;
  const screen = openFor === undefined ? null : awaitOpened(openFor, id);
  let shown = false;
  try {
    // "Opened" is only true when the screen itself says it opened the page.
    if ((await announce(ctx, id, title, openFor)) && screen) shown = await screen.done();
  } finally {
    screen?.cancel();
  }
  return {
    artifactId: id,
    ...(url ? { url } : {}),
    updatedAt: num(fresh.updated_at),
    updated,
    opened: shown,
    ...(leftOut.length > 0 ? { leftOut } : {}),
  };
}

/** A card in the chat the work was asked in. Nothing to say it in is not a failure of the publish. */
async function announce(ctx: Ctx, id: string, title: string, openFor?: string): Promise<boolean> {
  if (!ctx.thread) return false;
  try {
    await ctx.call("chat.post", {
      threadId: ctx.thread,
      body: "",
      mentions: [],
      blocks: [{ type: "artifact", v: 1, data: { artifactId: id, title, ...(openFor ? { openFor } : {}) } }],
      idempotencyKey: `artifact:${id}:${ctx.now()}`,
    });
    return true;
  } catch (e) {
    const shaped = vyreErrorOf(e);
    if (shaped === undefined) throw e;
    ctx.log.warn("sites: the artifact card was not posted", { code: shaped.code });
    return false;
  }
}

/** The person whose turn this publish is in, when an agent is publishing for them in a chat. Nobody asked when a person publishes it themselves. */
function askerOf(ctx: Ctx): string | null {
  return ctx.principal.kind === "agent" && ctx.actingFor && ctx.thread ? ctx.actingFor : null;
}

/** The app says this chat is open for the caller. Presence only, kept in memory a minute and a quarter. */
function chatViewing(ctx: Ctx, input: unknown): { ok: boolean } {
  const inp = rec(ctx, input);
  const threadId = reqStr(ctx, inp, "threadId");
  if (ctx.principal.kind === "person") {
    noteViewing(ctx.principal.id, threadId, ctx.now(), Array.isArray(inp["beside"]) ? (inp["beside"] as Beside[]).slice(0, 12) : undefined);
    if (typeof inp["opened"] === "string") noteOpened(ctx.principal.id, inp["opened"]);
  }
  return { ok: true };
}

const hashHex = async (text: string): Promise<string> =>
  Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");

/** Keeps the picture a person's browser took when it opened the artifact: only when there is none, or the artifact changed since the last one. Anyone who can open it may send it. */
async function artifactThumbSet(ctx: Ctx, input: unknown): Promise<{ set: boolean }> {
  const o = rec(ctx, input);
  const row = mustSite(ctx, reqStr(ctx, o, "artifactId"));
  if (row.kind !== "artifact")
    fail(ctx, "validation.bad_input", "That is a site, not an artifact.", { field: "artifactId" });
  const thumb = reqStr(ctx, o, "thumb");
  if (thumb.length > THUMB_MAX || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(thumb))
    fail(ctx, "validation.bad_input", "A thumbnail is a small png, jpeg or webp data URL.", { field: "thumb" });
  let kept: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(isNull(row.settings) ? "{}" : str(row.settings));
    if (v !== null && typeof v === "object") kept = v as Record<string, unknown>;
  } catch {
    /* an old row */
  }
  const at = typeof kept["thumbAt"] === "number" ? kept["thumbAt"] : 0;
  if (typeof kept["thumb"] === "string" && at >= num(row.updated_at)) return { set: false };
  kept["thumb"] = thumb;
  kept["thumbAt"] = ctx.now();
  // not touch: a picture is not a change to the artifact
  ctx.db.run("UPDATE sites_site SET settings = ? WHERE id = ?", JSON.stringify(kept), str(row.id));
  return { set: true };
}

async function artifactOpen(
  ctx: Ctx,
  input: unknown,
): Promise<{ path: string; url?: string; expiresAt: number; checked?: boolean; title: string; updatedAt: number; versions: PageVersion[] }> {
  const id = reqStr(ctx, rec(ctx, input), "artifactId");
  const site = mustSite(ctx, id);
  if (!flag(site.live)) fail(ctx, "validation.precondition_failed", "It is stopped. Publish it again to open it.");
  // only a person signed in opens one: an agent shows the person the card, and the person's own session opens it
  if (ctx.principal.kind !== "person")
    fail(ctx, "permission.no_grant", "Only a person can open an artifact. Give them the link.");
  const now = ctx.now();
  ctx.db.run("DELETE FROM sites_ticket WHERE expires_at < ?", now);
  const token = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  // the address is a one-time code for the artifact host (a minute, one use, traded for a cookie there); there is no address with a token in it
  const isService = !isNull(site.service);
  const ah = isService
    ? isNull(site.service_slug)
      ? null
      : ((await host?.serviceHost?.(str(site.service_slug))) ?? null)
    : ((await host?.artifactHost?.()) ?? null);
  if (!ah)
    fail(
      ctx,
      "validation.precondition_failed",
      isService
        ? "This service cannot open yet: this server has no address for services (it needs a phone address, name.vyre.run). An owner can see what to do in Console, Health."
        : "This page cannot open yet: this server's address for artifact pages is not answering. An owner can see what to do in Console, Health.",
    );
  const expiresAt = now + EXCHANGE_MS;
  ctx.db.run(
    "INSERT INTO sites_ticket (token_hash, site_id, principal, expires_at) VALUES (?, ?, ?, ?)",
    await hashHex(`x:${token}`),
    id,
    ctx.principal.id,
    expiresAt,
  );
  return {
    path: `/x/${token}`,
    url: `${/(^|\.)localhost(:\d+)?$/.test(ah as string) ? "http" : "https"}://${ah}/x/${token}`,
    expiresAt,
    // this server checked its own artifact host before giving the address (an older server says nothing here): the app then checks the address answers for it too, and only then
    checked: true,
    title: str(site.name),
    updatedAt: num(site.updated_at),
    versions: await historyOf(ctx, settingsOf(site)),
  };
}

function settingsOf(site: Row): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(isNull(site.settings) ? "{}" : str(site.settings));
    return v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {}; // an old row: no versions to show
  }
}

// ---- what the gateway asks

export interface ServedRoute {
  siteId: string;
  slug: string;
  access: Access;
  live: boolean;
  blocked: boolean;
  target: RouteTarget;
}
const served = (r: Row): ServedRoute => ({
  siteId: str(r.id),
  slug: str(r.slug),
  access: str(r.access) as Access,
  live: flag(r.live),
  blocked: flag(r.blocked),
  target: targetOfRow(r),
});

/** The route behind /p/<slug>. Host call, not a capability: a visitor has no session. */
export function routeBySlug(ctx: Pick<Ctx, "db">, slug: string): ServedRoute | null {
  const r = (ctx.db.all("SELECT * FROM sites_site WHERE slug = ? AND deleted_at IS NULL", slug) as Row[])[0];
  return r ? served(r) : null;
}

/** A site Vyre deploys, by the address a visitor asked for: <slug>.<sites domain> or one of its custom domains. Host call: a visitor has no session. */
export function routeByHost(
  ctx: Pick<Ctx, "db">,
  hostName: string,
  sitesDomain: string | null,
): (ServedRoute & { owner: string; passwordHash: string | null; name: string }) | null {
  const h = hostName.toLowerCase().replace(/\.$/, "").replace(/:\d+$/, "");
  let r: Row | undefined;
  if (sitesDomain && h.endsWith(`.${sitesDomain}`)) {
    const slug = h.slice(0, -sitesDomain.length - 1);
    if (/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug))
      r = (
        ctx.db.all(
          "SELECT * FROM sites_site WHERE slug = ? AND deleted_at IS NULL AND source IS NOT NULL",
          slug,
        ) as Row[]
      )[0];
  }
  // a preview's own address: the site's row, with the preview's container and port, behind sign-in whatever the site's access is (a preview is never public and has no password)
  if (!r && sitesDomain && h.endsWith(`.${sitesDomain}`)) {
    const p = (
      ctx.db.all(
        "SELECT * FROM sites_deployment WHERE host = ? AND env = 'preview' AND removed_at IS NULL AND container_id IS NOT NULL",
        h,
      ) as Row[]
    )[0];
    const site = p
      ? (ctx.db.all("SELECT * FROM sites_site WHERE id = ? AND deleted_at IS NULL", p.site_id) as Row[])[0]
      : undefined;
    if (p && site) {
      const access = str(site.access) === "public" || str(site.access) === "password" ? "space" : str(site.access);
      const row = { ...site, access, live: 1, container_id: p.container_id, port: isNull(p.port) ? site.port : p.port };
      return {
        ...served(row),
        owner: str(site.owner),
        passwordHash: null,
        name: `${str(site.name)} (${str(p.branch)})`,
      };
    }
  }
  if (!r) {
    const d = (ctx.db.all("SELECT site_id FROM sites_domain WHERE domain = ?", h) as Row[])[0];
    if (d)
      r = (
        ctx.db.all(
          "SELECT * FROM sites_site WHERE id = ? AND deleted_at IS NULL AND source IS NOT NULL",
          d.site_id,
        ) as Row[]
      )[0];
  }
  return r
    ? {
        ...served(r),
        owner: str(r.owner),
        passwordHash: isNull(r.password_hash) ? null : str(r.password_hash),
        name: str(r.name),
      }
    : null;
}

/** Every address of the sites Vyre deploys, for the host to write into Caddy. */
export function deployedHosts(
  ctx: Pick<Ctx, "db">,
  sitesDomain: string | null,
  siteId?: string,
): { siteId: string; hosts: string[]; live: boolean; container?: string; port?: number }[] {
  const rows = (ctx.db.all("SELECT * FROM sites_site WHERE deleted_at IS NULL AND source IS NOT NULL") as Row[]).filter(
    (r) => siteId === undefined || r.id === siteId,
  );
  return rows.map((r) => ({
    siteId: str(r.id),
    live: flag(r.live),
    ...(isNull(r.container_id) ? {} : { container: str(r.container_id) }),
    ...(isNull(r.port) ? {} : { port: num(r.port) }),
    hosts: [
      ...(sitesDomain && !isNull(r.slug) ? [`${str(r.slug)}.${sitesDomain}`] : []),
      ...(
        ctx.db.all(
          "SELECT host FROM sites_deployment WHERE site_id = ? AND env = 'preview' AND removed_at IS NULL AND host IS NOT NULL AND container_id IS NOT NULL",
          r.id,
        ) as Row[]
      ).map((d) => str(d.host)),
      ...(ctx.db.all("SELECT domain FROM sites_domain WHERE site_id = ?", r.id) as Row[]).map((d) => str(d.domain)),
    ],
  }));
}

/** The route behind a custom domain, for the host's Caddy reconcile. */
export function routeById(ctx: Pick<Ctx, "db">, siteId: string): ServedRoute | null {
  const r = (ctx.db.all("SELECT * FROM sites_site WHERE id = ? AND deleted_at IS NULL", siteId) as Row[])[0];
  return r ? served(r) : null;
}

/** The route and who is asking, for /a/<id>/k/<token>/. The caller checks access for that person on every request, so a revoked share ends at once. Null for a token that is not good for this artifact now. */
export async function routeByTicket(
  ctx: Pick<Ctx, "db">,
  siteId: string,
  token: string,
  now: number,
): Promise<{ route: ServedRoute; principal: string; owner: string } | null> {
  if (!/^[0-9a-f]{48}$/.test(token)) return null;
  const t = (ctx.db.all("SELECT * FROM sites_ticket WHERE token_hash = ?", await hashHex(token)) as Row[])[0];
  if (!t || t.site_id !== siteId || num(t.expires_at) <= now) return null;
  const r = (ctx.db.all("SELECT * FROM sites_site WHERE id = ? AND deleted_at IS NULL", siteId) as Row[])[0];
  return r ? { route: served(r), principal: str(t.principal), owner: str(r.owner) } : null;
}

/**
 * Trade an artifact's one-time code for a session: the code is used up (a second use finds nothing), and a session token for the artifact host's cookie is made for the same person. Null for a code that is
 * not good now (used, ended). The artifact it opens is the one the code was made for.
 */
export async function exchangeArtifactCode(
  ctx: Pick<Ctx, "db">,
  code: string,
  now: number,
): Promise<{ siteId: string; token: string; maxAgeSeconds: number } | null> {
  if (!/^[0-9a-f]{48}$/.test(code)) return null;
  const hash = await hashHex(`x:${code}`);
  const t = (ctx.db.all("SELECT * FROM sites_ticket WHERE token_hash = ?", hash) as Row[])[0];
  if (!t) return null;
  ctx.db.run("DELETE FROM sites_ticket WHERE token_hash = ?", hash); // single use, whatever happens next
  if (num(t.expires_at) <= now) return null;
  const session = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  ctx.db.run(
    "INSERT INTO sites_ticket (token_hash, site_id, principal, expires_at) VALUES (?, ?, ?, ?)",
    await hashHex(`s:${session}`),
    str(t.site_id),
    str(t.principal),
    now + ARTIFACT_SESSION_MS,
  );
  return { siteId: str(t.site_id), token: session, maxAgeSeconds: Math.floor(ARTIFACT_SESSION_MS / 1000) };
}

/** The route and who is asking, for a request carrying an artifact host session cookie. The caller checks that person's access on every request. Null for a cookie not good for this artifact now. */
export async function routeByArtifactSession(
  ctx: Pick<Ctx, "db">,
  siteId: string,
  token: string,
  now: number,
): Promise<{ route: ServedRoute; principal: string; owner: string } | null> {
  if (!/^[0-9a-f]{48}$/.test(token)) return null;
  const t = (ctx.db.all("SELECT * FROM sites_ticket WHERE token_hash = ?", await hashHex(`s:${token}`)) as Row[])[0];
  if (!t || t.site_id !== siteId || num(t.expires_at) <= now) return null;
  const r = (ctx.db.all("SELECT * FROM sites_site WHERE id = ? AND deleted_at IS NULL", siteId) as Row[])[0];
  return r ? { route: served(r), principal: str(t.principal), owner: str(r.owner) } : null;
}

export const routeHandlers = {
  "sites.create": (ctx: Ctx, input: unknown) => sitesCreate(ctx, input),
  "sites.get": (ctx: Ctx, input: unknown) => sitesGet(ctx, input),
  "sites.list": (ctx: Ctx, input: unknown) => sitesList(ctx, input),
  "sites.update": (ctx: Ctx, input: unknown) => sitesUpdate(ctx, input),
  "sites.delete": (ctx: Ctx, input: unknown) => sitesDelete(ctx, input),
  "sites.promote": (ctx: Ctx, input: unknown) => sitesPromote(ctx, input),
  "sites.publish": (ctx: Ctx, input: unknown) => sitesPublish(ctx, input),
  "sites.stop": (ctx: Ctx, input: unknown) => sitesStop(ctx, input),
  "sites.status": (ctx: Ctx, input: unknown) => sitesStatus(ctx, input),
  "sites.host": (ctx: Ctx) => sitesHost(ctx),
  "sites.logs": (ctx: Ctx, input: unknown) => sitesLogs(ctx, input),
  "sites.artifact_publish": (ctx: Ctx, input: unknown) => artifactPublishGuarded(ctx, input),
  "sites.artifact_open": (ctx: Ctx, input: unknown) => artifactOpen(ctx, input),
  "sites.artifact_thumb_set": (ctx: Ctx, input: unknown) => artifactThumbSet(ctx, input),
  "sites.chat_viewing": (ctx: Ctx, input: unknown) => chatViewing(ctx, input),
};
