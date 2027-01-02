// What Check access reads and does. A name is kept only when the server gave this viewer one: an id never stands in for it.
import { thingName } from "../../../../lib/thing-name.ts";
import type { LiveCall, LiveMap } from "../provider/types.ts";
import { principalNames } from "./principal-names.ts";
import type { Maps } from "./own-parts.ts";

export interface Named { id: string; name: string }
export interface Person extends Named { kind: string; active: boolean; roles: string[] }
export interface Exception { id: string; who: string; group: boolean; perms: string[]; own: string[]; area: string; effect: string; until: number; why: string; by: string; at: number }
export interface Review { id: string; open: boolean; openedAt: number; items: number; decided: number }
/** One grant under review. `who` or `thing` is "" when this viewer was given no name for it. */
export interface ReviewLine { id: string; who: string; kind: string; thing: string; level: string; decision: string; lastUsedAt: number; endsAt: number }

type Raw = Record<string, any>; // standard-ok: answers are read field by field and escaped where they are drawn
const obj = (x: unknown): Raw => (x && typeof x === "object" ? (x as Raw) : {});
const list = (x: unknown): Raw[] => (Array.isArray(x) ? x.map(obj) : []);
const ID_LIKE = /^(usr|agt|act|svc|grp|rol|fld|fil|prj|lnk)_[A-Za-z0-9]+$/;

/** The name, or "" when what came is only the id. */
const named = (name: unknown, id: unknown): string => (typeof name === "string" && name !== id && !ID_LIKE.test(name) ? name.trim() : "");

export const kindWord = (type: string): string => (type === "thread" ? "chat" : type === "vault_item" ? "Vault item" : type.replace(/_/g, " "));

/** Every page of a list. */
async function pages(call: LiveCall, cap: string, input: Raw, first: unknown, field: string): Promise<Raw[]> {
  let page = obj(first);
  const all = list(page[field]);
  for (let n = 0; page["next"] && n < 20; n++) {
    page = obj(await call(cap, { ...input, cursor: page["next"] }));
    all.push(...list(page[field]));
  }
  return all;
}

const people: LiveMap = {
  cap: "access.principals.list",
  input: () => ({ limit: 500 }),
  out: async (a, _i, _also, call): Promise<Person[] | null> => {
    if (!Array.isArray(obj(a)["principals"]) || !call) return null;
    const all = await pages(call, "access.principals.list", { limit: 500 }, a, "principals");
    return all.filter((p) => p["status"] !== "removed" && named(p["name"], p["id"])).map((p) => ({ id: String(p["id"]), name: named(p["name"], p["id"]), kind: String(p["kind"]), active: p["status"] === "active", roles: Array.isArray(p["roles"]) ? p["roles"].map(String) : [] }));
  },
};

const groups: LiveMap = {
  cap: "access.groups.list",
  input: () => ({ limit: 500 }),
  out: async (a): Promise<Named[] | null> => (Array.isArray(obj(a)["groups"]) ? list(obj(a)["groups"]).filter((g) => g["id"] !== "grp_everyone" && named(g["name"], g["id"])).map((g) => ({ id: String(g["id"]), name: named(g["name"], g["id"]) })) : null),
};

const things: LiveMap = {
  cap: "access.lists",
  input: (i) => ({ type: obj(i)["type"], limit: 200 }),
  out: async (a): Promise<Named[] | null> => (Array.isArray(obj(a)["rows"]) ? list(obj(a)["rows"]).filter((r) => named(r["title"], r["id"])).map((r) => ({ id: String(r["id"]), name: named(r["title"], r["id"]) })) : null),
};

const exceptions: LiveMap = {
  cap: "access.exceptions.list",
  input: () => ({}),
  out: async (a): Promise<Exception[] | null> => (Array.isArray(obj(a)["exceptions"]) ? list(obj(a)["exceptions"]).map((e) => {
    const s = obj(e["subject"]), by = obj(e["by"]);
    return { id: String(e["exceptionId"]), who: named(s["name"], s["id"]), group: s["kind"] === "group", perms: list_(e["perms"]), own: list_(e["own"]), area: String(e["area"] ?? ""), effect: String(e["effect"]), until: Number(e["until"] ?? 0), why: String(e["why"] ?? ""), by: named(by["name"], by["id"]), at: Number(e["at"] ?? 0) };
  }) : null),
};
const list_ = (x: unknown): string[] => (Array.isArray(x) ? x.map(String) : []);

const reviewRow = (r: Raw): Review => ({ id: String(r["id"]), open: r["state"] === "open", openedAt: Number(r["openedAt"]), items: Number(r["items"] ?? 0), decided: Number(r["decided"] ?? 0) });

const reviews: LiveMap = {
  cap: "access.reviews.list",
  input: () => ({ limit: 50 }),
  out: async (a): Promise<Review[] | null> => (Array.isArray(obj(a)["reviews"]) ? list(obj(a)["reviews"]).map(reviewRow) : null),
};

/** Names for who holds the grants: people and agents, groups, and roles, each read only when a line needs it. */
async function holders(call: LiveCall, subjects: Raw[]): Promise<Map<string, string>> {
  const out = await principalNames(call, subjects.filter((s) => !["group", "role", "link"].includes(s["kind"])).map((s) => String(s["id"]))).catch(() => new Map<string, string>());
  for (const [kind, cap, field] of [["group", "access.groups.list", "groups"], ["role", "access.roles.list", "roles"]] as const) {
    if (!subjects.some((s) => s["kind"] === kind)) continue;
    const got = obj(await call(cap, { limit: 500 }).catch(() => null));
    for (const x of list(got[field])) if (named(x["name"], x["id"])) out.set(String(x["id"]), kind === "role" ? `Everyone with the role ${x["name"]}` : `The group ${x["name"]}`);
  }
  for (const s of subjects) if (s["kind"] === "link") out.set(String(s["id"]), "Anyone with a link");
  return out;
}

const review: LiveMap = {
  cap: "access.reviews.get",
  out: async (a, _i, _also, call): Promise<{ review: Review; lines: ReviewLine[] } | null> => {
    const items = obj(a)["items"];
    if (!Array.isArray(items) || !call) return null;
    const who = await holders(call, list(items).map((i) => obj(obj(i["grant"])["subject"])));
    const asked = new Map<string, Promise<string>>();
    // read as this viewer: a thing they may not open has no name here
    const thing = (r: Raw): Promise<string> => {
      if (r["type"] === "space") return Promise.resolve("the whole company");
      const key = `${r["type"]}:${r["id"]}`;
      let got = asked.get(key);
      if (!got) asked.set(key, got = thingName(call, { type: String(r["type"]), id: String(r["id"]) }).then((n) => named(n, r["id"]), () => ""));
      return got;
    };
    const lines = await Promise.all(list(items).map(async (item): Promise<ReviewLine> => {
      const g = obj(item["grant"]), resource = obj(g["resource"]);
      return { id: String(g["id"]), who: who.get(String(obj(g["subject"])["id"])) ?? "", kind: resource["type"] === "space" ? "" : kindWord(String(resource["type"])), thing: await thing(resource), level: String(g["level"]), decision: String(item["decision"] ?? ""), lastUsedAt: Number(item["lastUsedAt"] ?? 0), endsAt: Number(obj(g["conditions"])["expiresAt"] ?? 0) };
    }));
    return { review: reviewRow(obj(obj(a)["review"])), lines };
  },
};

export const mapsAccessCheckData: Maps = {
  get: { "chk.people": people, "chk.groups": groups, "chk.things": things, "chk.check": { cap: "access.check" }, "chk.exceptions": exceptions, "chk.reviews": reviews, "chk.review": review },
  act: {
    "chk.set": { cap: "access.exceptions.set" },
    "chk.remove": { cap: "access.exceptions.remove" },
    "chk.start": { cap: "access.reviews.start" },
    "chk.decide": { cap: "access.reviews.decide" },
    "chk.close": { cap: "access.reviews.close" },
  },
};
