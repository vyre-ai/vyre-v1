// The sites runner: a small server that alone holds the Docker socket and answers vyred over a private Unix socket with a token. It speaks the Docker Engine API, so vyred's runner
// (modules/sites/handlers/runner.ts) talks to it as it would to Docker, but every request goes through policy.ts first and anything it does not name is refused with 403.
// Requests on a container are checked against the container's own labels, read from Docker at the time, so a name or id of a container that is not a site's is refused whatever it says.
import fs from "node:fs";
import http from "node:http";
import {
  bare,
  buildQuery,
  containerBody,
  execBody,
  judge,
  networkBody,
  networkOf,
  SITE_ID,
  siteAllows,
  computerAllows,
} from "./policy.ts";
import {
  COMPUTER_ID,
  HELPER_NAME_RE,
  computerBody,
  computerNet,
  computerNetworkBody,
  computerOf,
  helperBody,
  SBMIG_NAME_RE,
  isSbrowserName,
  sbmigrationAllows,
  sbmigrationBody,
  isSbrowserNet,
  sbrowserAllows,
  sbrowserBody,
  sbrowserNetworkBody,
  sbrowserOf,
} from "./computers-policy.ts";
import { CONV_NAME, converterAllows, converterBody, converterOf } from "./converter-policy.ts";
import {
  WS_AGENT,
  WS_INIT_NAME,
  WS_NET,
  WS_SHARED_NET,
  workspaceAllows,
  workspaceBody,
  workspaceHelperOf,
  workspaceInitBody,
  workspaceNetworkBody,
  workspaceOf,
  workspaceVolumeBody,
} from "./workspaces-policy.ts";
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import { safeUrl } from "../safe-url.ts";

export interface RunnerOptions {
  dockerSocket: string;
  listen: string;
  token: string;
  log?: (line: string) => void;
}

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer"]);

function refuse(res: http.ServerResponse, status: number, message: string): void {
  const body = JSON.stringify({ message });
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req: http.IncomingMessage, max: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > max) return null;
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

const sameToken = (a: string, b: string): boolean => {
  if (a.length !== b.length || b.length === 0) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

export function createSitesRunner(o: RunnerOptions): {
  server: http.Server;
  close(): Promise<void>;
  listening: Promise<void>;
} {
  const execs = new Set<string>();
  const say = o.log ?? (() => undefined);

  /** One request to Docker; the answer streams back to `res`, or is collected when `collect` is set. */
  function docker(
    method: string,
    path: string,
    body: Buffer | http.IncomingMessage | null,
    headers: http.OutgoingHttpHeaders,
    res: http.ServerResponse | null,
  ): Promise<{ status: number; body: Buffer }> {
    return new Promise((resolve, reject) => {
      const up = http.request({ socketPath: o.dockerSocket, method, path, headers }, (r) => {
        if (res) {
          const out: http.OutgoingHttpHeaders = {};
          for (const [k, v] of Object.entries(r.headers)) if (!HOP.has(k) && v !== undefined) out[k] = v;
          res.writeHead(r.statusCode ?? 502, out);
          r.pipe(res);
          // the caller went away before the answer ended (a build that was canceled): the call to the engine is closed too, which stops the build there
          res.on("close", () => {
            if (!r.complete) up.destroy();
          });
          r.on("end", () => resolve({ status: r.statusCode ?? 0, body: Buffer.alloc(0) }));
          r.on("error", reject);
          return;
        }
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => resolve({ status: r.statusCode ?? 0, body: Buffer.concat(chunks) }));
        r.on("error", reject);
      });
      up.on("error", reject);
      if (body instanceof http.IncomingMessage) body.pipe(up);
      else up.end(body ?? undefined);
    });
  }

  /** A workspace's network is named for its agent: vyre-wsnet- and the first 16 hex of the agent id's sha-256 (modules/terminal/workspace.ts workspaceNetworkName). */
  // a workspace is made on the shared workspaces' network, or (as before 12 Nov) on its own, or on none at all (the Space limits the internet)
  const wsNetOk = (agent: string, net: string): boolean =>
    net === "none" || net === WS_SHARED_NET || (WS_NET.test(net) && net === `vyre-wsnet-${sha256Hex(agent).slice(0, 16)}`);

  /** The ingress joining a workspace's own network that has no road out: the internet door. */
  async function isDoorJoin(body: unknown, network: string): Promise<boolean> {
    const who = (body as { Container?: unknown } | null)?.Container;
    if (typeof who !== "string" || (await labelsOf(who))?.["vyre.ingress"] !== "1") return false;
    const r = await docker("GET", `/networks/${network}`, null, {}, null);
    if (r.status !== 200) return false;
    try {
      return (JSON.parse(r.body.toString("utf8")) as { Internal?: unknown }).Internal === true;
    } catch {
      return false;
    }
  }

  async function labelsOf(id: string): Promise<Record<string, string> | null> {
    const r = await docker("GET", `/containers/${encodeURIComponent(id)}/json`, null, {}, null);
    if (r.status !== 200) return null;
    try {
      return (
        (JSON.parse(r.body.toString("utf8")) as { Config?: { Labels?: Record<string, string> } }).Config?.Labels ?? {}
      );
    } catch {
      return null;
    }
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const auth = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1] ?? "";
    if (!sameToken(auth, o.token)) {
      refuse(res, 401, "the sites runner needs its token");
      return;
    }
    const url = safeUrl(req.url, "http://runner");
    const method = (req.method ?? "GET").toUpperCase();
    const v = judge({ method, path: url.pathname, query: url.searchParams });
    const label = `${method} ${bare(url.pathname)}`;
    if (!v.ok) {
      say(`refused ${label}: ${v.why}`);
      refuse(res, v.status, `Refused by the sites runner: ${v.why}.`);
      return;
    }
    const fwdHeaders: http.OutgoingHttpHeaders = {
      ...(req.headers["content-type"] ? { "content-type": req.headers["content-type"] } : {}),
    };
    if (v.kind === "plain") {
      await docker(
        method,
        `${url.pathname}${url.search}`,
        method === "GET" || method === "HEAD" || method === "DELETE"
          ? null
          : ((await readBody(req, 1024 * 1024)) ?? Buffer.alloc(0)),
        fwdHeaders,
        res,
      );
      return;
    }
    if (v.kind === "network-subnets") {
      const r = await docker("GET", url.pathname, null, {}, null);
      let out: Array<{ IPAM: { Config: Array<{ Subnet: string }> } }> = [];
      try {
        out = (JSON.parse(r.body.toString("utf8")) as Array<{ IPAM?: { Config?: Array<{ Subnet?: string }> } }>).map(
          (n) => ({
            IPAM: {
              Config: (n.IPAM?.Config ?? [])
                .filter((c) => typeof c.Subnet === "string")
                .map((c) => ({ Subnet: c.Subnet as string })),
            },
          }),
        );
      } catch {
        /* not JSON: an empty list */
      }
      const b = Buffer.from(JSON.stringify(out));
      res.writeHead(r.status, { "content-type": "application/json", "content-length": b.length });
      res.end(b);
      return;
    }
    if (v.kind === "build") {
      const b = buildQuery(url.searchParams);
      if ("why" in b) {
        say(`refused ${label}: ${b.why}`);
        refuse(res, 403, `Refused by the sites runner: ${b.why}.`);
        return;
      }
      await docker(
        "POST",
        `${url.pathname}?${b.query.toString()}`,
        req,
        {
          ...fwdHeaders,
          ...(req.headers["content-length"]
            ? { "content-length": req.headers["content-length"] }
            : { "transfer-encoding": "chunked" }),
        },
        res,
      );
      return;
    }
    if (v.kind === "body") {
      const raw = await readBody(req, 1024 * 1024);
      let parsed: unknown;
      try {
        parsed = JSON.parse((raw ?? Buffer.alloc(0)).toString("utf8"));
      } catch {
        refuse(res, 400, "the container config is not JSON");
        return;
      }
      const nm = v.path as string;
      const c = HELPER_NAME_RE.test(nm)
        ? helperBody(nm, parsed)
        : SBMIG_NAME_RE.test(nm)
          ? sbmigrationBody(nm, parsed)
          : isSbrowserName(nm)
            ? sbrowserBody(nm, parsed)
            : CONV_NAME.test(nm)
              ? converterBody(nm, parsed)
              : WS_INIT_NAME.test(nm)
                ? workspaceInitBody(nm, parsed)
                : nm.startsWith("vyre-ws-")
                  ? workspaceBody(nm, parsed, wsNetOk)
                  : nm.startsWith("vyre-comp-")
                    ? computerBody(nm, parsed)
                    : containerBody(nm, parsed);
      if ("why" in c) {
        say(`refused create ${v.path}: ${c.why}`);
        refuse(res, 403, `Refused by the sites runner: ${c.why}.`);
        return;
      }
      const body = Buffer.from(JSON.stringify(c.body));
      await docker(
        "POST",
        `${url.pathname}${url.search}`,
        body,
        { "content-type": "application/json", "content-length": body.length },
        res,
      );
      return;
    }
    if (v.kind === "container") {
      const labels = await labelsOf(v.id);
      if (labels === null) {
        refuse(res, 404, "No such container");
        return;
      }
      const isSite = SITE_ID.test(labels["vyre.site"] ?? "");
      const comp = computerOf(labels);
      const ws = workspaceOf(labels);
      const wsHelper = workspaceHelperOf(labels);
      const sbr = sbrowserOf(labels);
      const mig = SBMIG_NAME_RE.test(`vyre-sbmig-${labels["vyre.sbrowser-migrate"] ?? ""}`);
      const conv = converterOf(labels);
      if (!isSite && !comp && !ws && !wsHelper && !sbr && !mig && !conv) {
        say(`refused ${label}: not a site, computer, workspace, Space browser or converter container`);
        refuse(
          res,
          403,
          "Refused by the sites runner: that container is not a site's, an agent computer's, an agent workspace's, the Space browser's or a converter's.",
        );
        return;
      }
      const allowed = isSite
        ? siteAllows(v.action, method, url.searchParams)
        : conv
          ? converterAllows(v.action, method, url.searchParams)
          : mig
            ? sbmigrationAllows(v.action)
            : sbr
              ? sbrowserAllows(v.action, method, url.searchParams)
              : ws || wsHelper
                ? workspaceAllows(v.action, wsHelper !== null, method, url.searchParams)
                : computerAllows(v.action, method, url.searchParams, labels["vyre.helper"] === "home-rm");
      if (!allowed) {
        say(`refused ${label}: ${v.action} not allowed here`);
        refuse(
          res,
          403,
          `Refused by the sites runner: that is not something ${isSite ? "a site" : conv ? "a converter" : sbr ? "the Space browser" : ws || wsHelper ? "an agent workspace" : "an agent computer"} container may be asked.`,
        );
        return;
      }
      if (v.action === "exec") {
        const raw = await readBody(req, 64 * 1024);
        let parsed: unknown;
        try {
          parsed = JSON.parse((raw ?? Buffer.alloc(0)).toString("utf8"));
        } catch {
          refuse(res, 400, "the exec config is not JSON");
          return;
        }
        const e = execBody(parsed);
        if ("why" in e) {
          say(`refused exec: ${e.why}`);
          refuse(res, 403, `Refused by the sites runner: ${e.why}.`);
          return;
        }
        const body = Buffer.from(JSON.stringify(e.body));
        const r = await docker(
          "POST",
          `${url.pathname}${url.search}`,
          body,
          { "content-type": "application/json", "content-length": body.length },
          null,
        );
        try {
          const id = (JSON.parse(r.body.toString("utf8")) as { Id?: string }).Id;
          if (id) execs.add(id);
        } catch {
          /* Docker said no: passed on as is */
        }
        res.writeHead(r.status, { "content-type": "application/json", "content-length": r.body.length });
        res.end(r.body);
        return;
      }
      const body = method === "PUT" ? req : method === "POST" ? await readBody(req, 1024 * 1024) : null;
      await docker(
        method,
        `${url.pathname}${url.search}`,
        body,
        {
          ...fwdHeaders,
          ...(method === "PUT" && req.headers["content-length"]
            ? { "content-length": req.headers["content-length"] }
            : method === "PUT"
              ? { "transfer-encoding": "chunked" }
              : {}),
        },
        res,
      );
      return;
    }
    if (v.kind === "volume-create") {
      const raw = await readBody(req, 16 * 1024);
      let parsed: unknown;
      try {
        parsed = JSON.parse((raw ?? Buffer.alloc(0)).toString("utf8"));
      } catch {
        refuse(res, 400, "the volume config is not JSON");
        return;
      }
      const vol = workspaceVolumeBody(parsed);
      if ("why" in vol) {
        say(`refused volume: ${vol.why}`);
        refuse(res, 403, `Refused by the sites runner: ${vol.why}.`);
        return;
      }
      const data = Buffer.from(JSON.stringify(vol.body));
      await docker(
        "POST",
        `${url.pathname}`,
        data,
        { "content-type": "application/json", "content-length": data.length },
        res,
      );
      return;
    }
    if (v.kind === "network-disconnect") {
      const raw = await readBody(req, 64 * 1024);
      let parsed: { Container?: unknown } = {};
      try {
        parsed = JSON.parse((raw ?? Buffer.alloc(0)).toString("utf8") || "{}") as { Container?: unknown };
      } catch {
        parsed = {};
      }
      const who = parsed?.Container;
      const labels = typeof who === "string" ? await labelsOf(who) : null;
      if (!labels || labels["vyre.ingress"] !== "1") {
        say(`refused leaving ${v.network}`);
        refuse(res, 403, "Refused by the sites runner: only the ingress leaves a site's network.");
        return;
      }
      // never while it serves (fifth look V4): no container of a site may be on the network when the ingress leaves it
      const inspected = await docker("GET", `/networks/${v.network}`, null, {}, null);
      let members: string[] = [];
      try {
        members = Object.keys(
          (JSON.parse(inspected.body.toString("utf8")) as { Containers?: Record<string, unknown> }).Containers ?? {},
        );
      } catch {
        members = [];
      }
      if (inspected.status !== 200) {
        refuse(res, 403, "Refused by the sites runner: the site's network could not be read.");
        return;
      }
      for (const id of members) {
        const l = await labelsOf(id);
        if (l === null || l["vyre.ingress"] !== "1") {
          say(`refused leaving ${v.network}: in use`);
          refuse(res, 403, "Refused by the sites runner: a site's container is on that network, so the ingress stays.");
          return;
        }
      }
      const data = Buffer.from(JSON.stringify({ Container: who, Force: false }));
      await docker(
        "POST",
        url.pathname,
        data,
        { "content-type": "application/json", "content-length": data.length },
        res,
      );
      return;
    }
    if (v.kind === "network-create" || v.kind === "network-connect") {
      const raw = await readBody(req, 64 * 1024);
      let parsed: unknown;
      try {
        parsed = JSON.parse((raw ?? Buffer.alloc(0)).toString("utf8"));
      } catch {
        refuse(res, 400, "the network config is not JSON");
        return;
      }
      let body: Record<string, unknown>;
      if (v.kind === "network-create") {
        const wantsComputer =
          typeof parsed === "object" &&
          parsed !== null &&
          COMPUTER_ID.test(
            String(((parsed as { Labels?: Record<string, unknown> }).Labels ?? {})["vyre.computer"] ?? ""),
          );
        const wantsSbrowser =
          typeof parsed === "object" &&
          parsed !== null &&
          ((parsed as { Labels?: Record<string, unknown> }).Labels ?? {})["vyre.sbrowser"] === "1";
        const wantsWorkspace =
          typeof parsed === "object" &&
          parsed !== null &&
          (WS_AGENT.test(
            String(((parsed as { Labels?: Record<string, unknown> }).Labels ?? {})["vyre.workspace"] ?? ""),
          ) ||
            (parsed as { Name?: unknown }).Name === WS_SHARED_NET);
        const n = wantsSbrowser
          ? sbrowserNetworkBody(parsed)
          : wantsWorkspace
            ? workspaceNetworkBody(parsed)
            : wantsComputer
              ? computerNetworkBody(parsed)
              : networkBody(parsed);
        if ("why" in n) {
          say(`refused network: ${n.why}`);
          refuse(res, 403, `Refused by the sites runner: ${n.why}.`);
          return;
        }
        body = n.body;
      } else {
        // nothing joins a workspace's network but its own container, at create: no route into a workspace from vyred or Caddy. The one exception: a workspace's own network with no road out (the Space has an
        // "Internet address") is joined by the ingress, which is then its only way out
        if (v.network === WS_SHARED_NET || (WS_NET.test(v.network) && !(await isDoorJoin(parsed, v.network)))) {
          say(`refused joining ${v.network}`);
          refuse(res, 403, "Refused by the sites runner: nothing joins an agent workspace's network.");
          return;
        }
        // only the site's own containers and the ingress (vyred and Caddy, labelled vyre.ingress) join a site's network
        const who = (parsed as { Container?: unknown })?.Container;
        const labels = typeof who === "string" ? await labelsOf(who) : null;
        const comp = labels === null ? null : computerOf(labels);
        const own =
          labels !== null &&
          ((SITE_ID.test(labels["vyre.site"] ?? "") && networkOf(labels["vyre.site"] as string) === v.network) ||
            (comp !== null && labels["vyre.helper"] === undefined && computerNet(comp) === v.network) ||
            (sbrowserOf(labels) && isSbrowserNet(v.network)));
        if (!labels || !(own || labels["vyre.ingress"] === "1")) {
          say(`refused joining ${v.network}`);
          refuse(res, 403, "Refused by the sites runner: only a network's own containers and the ingress join it.");
          return;
        }
        const aliases = (parsed as { EndpointConfig?: { Aliases?: unknown } })?.EndpointConfig?.Aliases;
        body = {
          Container: who,
          ...(Array.isArray(aliases) && aliases.every((a) => typeof a === "string")
            ? { EndpointConfig: { Aliases: aliases } }
            : {}),
        };
      }
      const data = Buffer.from(JSON.stringify(body));
      await docker(
        "POST",
        `${url.pathname}`,
        data,
        { "content-type": "application/json", "content-length": data.length },
        res,
      );
      return;
    }
    if (v.kind === "exec-start" || v.kind === "exec-inspect") {
      if (!execs.has(v.id)) {
        refuse(res, 403, "Refused by the sites runner: that exec was not made here.");
        return;
      }
      const body = v.kind === "exec-start" ? Buffer.from(JSON.stringify({ Detach: false, Tty: false })) : null;
      await docker(
        method,
        `${url.pathname}`,
        body,
        body ? { "content-type": "application/json", "content-length": body.length } : {},
        res,
      );
      if (v.kind === "exec-inspect") execs.delete(v.id);
      return;
    }
    refuse(res, 403, "Refused by the sites runner.");
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (!res.headersSent)
        refuse(res, 502, `Docker did not answer: ${e instanceof Error ? e.message.slice(0, 200) : "unknown"}`);
      else res.destroy();
    });
  });
  try {
    fs.rmSync(o.listen, { force: true });
  } catch {
    /* nothing there */
  }
  const listening = new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(o.listen, () => {
      fs.chmodSync(o.listen, 0o666);
      say(`listening on ${o.listen}`);
      resolve();
    });
  });
  return {
    server,
    listening,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
