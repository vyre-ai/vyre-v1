// The App surface on real capabilities: each name of queries.ts and outreach.ts mapped to ONE capability, the way the shared live provider reads it.
// A name with no capability behind it is left out; the provider then answers "not available yet" (see GAPS.md).
// A secret variable's value is never read into the surface: only a variable the server marks plain is shown, and `site.var` writes a plain one only.
import { clockIn, dateIn, deviceZone } from "../../../../lib/zones.ts";
import type { LiveMaps } from "../provider/types.ts";
import type { Lead, OutreachData, Step } from "./outreach.ts";
import { STEPS } from "./outreach.ts";
import type { AppCard, LogLine, Site } from "./queries.ts";

type Rec = Record<string, unknown>;
const rec = (x: unknown): Rec => (x && typeof x === "object" ? (x as Rec) : {});
const list = (x: unknown): Rec[] => (Array.isArray(x) ? x.map(rec) : []);
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const num = (x: unknown): number => (typeof x === "number" ? x : 0);
const at = (ms: number): string => (ms ? `${dateIn(ms, deviceZone())} ${clockIn(ms, deviceZone())}` : "");
const host = (u: string): string => u.replace(/^https?:\/\//, "").replace(/\/$/, "");
const siteId = (i: unknown): string => str(rec(i)["id"]);
const ok = (): { ok: boolean } => ({ ok: true });

const MOVE_TO: Record<string, string> = { emailed: "Emailed", replied: "Replied", interested: "Interested", booked: "Booked", notnow: "Not now" };

export const maps: LiveMaps = {
  get: {
    "apps.list": {
      cap: "sites.list",
      input: () => ({}),
      out: (raw): AppCard[] => list(rec(raw)["sites"]).map((x) => {
        const kind = str(x["kind"]), hosted = kind === "site" || kind === "artifact", addr = host(str(x["productionUrl"]) || str(x["url"]) || str(x["stagingUrl"]));
        return { id: str(x["siteId"]), name: str(x["name"]), by: str(x["owner"]), byName: "", for: addr, used: x["updatedAt"] ? "Updated " + at(num(x["updatedAt"])) : "", pic: kind === "site" ? "site" : kind === "app" ? "board" : "table", ...(hosted ? { host: true } : {}), ...(x["live"] === true ? { live: true } : {}), ...(addr ? { addr } : {}) } satisfies AppCard;
      }),
    },
    "site.get": {
      cap: "sites.get",
      input: (i) => ({ siteId: siteId(i) }),
      out: (raw, i): Site => {
        const s = rec(rec(raw)["site"]), addr = host(str(s["productionUrl"]) || str(s["url"])), id = siteId(i);
        const live = s["live"];
        // one deploy is all one capability tells: the list of deploys, the preview, the variables and the logs line are gaps (GAPS.md)
        return { id, name: str(s["name"]), addr, kind: str(s["kind"]) === "app" ? "app" : "site", by: str(s["owner"]), byName: "", partial: true, ...(typeof live === "boolean" ? { isLive: live } : {}), upDays: 0, since: s["updatedAt"] ? "on " + at(num(s["updatedAt"])) : "", cur: "current", deploys: [{ id: "current", n: 1, w: at(num(s["updatedAt"])), by: "", t: "The version that is live" }], live: null, preview: null, previewAt: "", changes: [], failed: str(s["state"]) === "failed" ? { n: 1, w: at(num(s["updatedAt"])), step: "the build", why: "The build did not finish.", tried: "", kept: "The live version is unchanged." } : null, visits: [], visitsLine: "", logsLine: "Its logs are here.", vars: [], members: [] };
      },
    },
    "site.logs": {
      cap: "sites.logs_read",
      input: (i) => ({ siteId: siteId(i), q: str(rec(i)["q"]), limit: 30 }),
      out: (raw): LogLine[] => list(rec(raw)["lines"]).map((l) => ({ d: at(num(l["at"])), t: "", x: str(l["text"]), ...(l["level"] === "error" ? { error: true } : {}) })),
    },
    "outreach.get": {
      cap: "records.query",
      input: () => ({ type: "leads", limit: 400 }),
      out: (raw, i): OutreachData => {
        const now = num(rec(i)["now"]);
        const leads: Lead[] = list(rec(raw)["rows"]).map((r) => {
          const f = rec(r["fields"]), step = (STEPS as string[]).includes(str(f["step"])) ? (str(f["step"]) as Step) : "Ready";
          const last = num(f["lastTouch"]);
          return { id: str(r["id"]), clinic: str(f["clinic"]) || str(f["name"]), person: str(f["person"]), role: str(f["role"]), city: str(f["city"]), tz: str(f["tz"]), step, touch: last && now ? Math.max(0, Math.round((now - last) / 60000)) : null, email: str(f["email"]) === "Risky" ? "Risky" : str(f["email"]) === "Verified" ? "Verified" : "", seats: num(f["seats"]), sentOn: "", ver: "", found: "" };
        });
        return { partial: true, deals: [], gates: {}, flow: { nodes: [], edges: [], rules: {}, options: {}, values: {} }, calendar: { days: [], sent: {}, huddles: [], today: 0 }, leads, replies: [], numbers: { days: [], dayN: [], total: 0, marks: { bars: [], vers: [], kinds: [] }, versions: [], kinds: [] }, sentToday: 0, nextSend: "", nowLabel: "" };
      },
    },
  },
  act: {
    "site.back": { cap: "sites.rollback", input: (i) => ({ siteId: siteId(i), toDeploymentId: str(rec(i)["deploy"]), idempotencyKey: `${siteId(i)}:back:${str(rec(i)["deploy"])}` }), out: ok },
    "site.promote": { cap: "sites.promote", input: (i) => ({ siteId: siteId(i), idempotencyKey: `${siteId(i)}:promote:${crypto.randomUUID()}` }), out: ok },
    "site.var": { cap: "sites.env_set", input: (i) => ({ siteId: siteId(i), entries: [{ name: str(rec(i)["name"]), value: str(rec(i)["value"]), confirmPlain: true }] }), out: ok },
    "outreach.move": { cap: "records.update", input: (i) => ({ type: "leads", recordId: str(rec(i)["lead"]), patch: { step: MOVE_TO[str(rec(i)["to"])] ?? "Replied" } }), out: ok },
  },
};
