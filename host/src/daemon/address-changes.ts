// Which addresses a change puts on records that are already there. An agent that read a stranger's words must not quietly swap a contact's address: the next mail to that contact would go to the stranger.
import { addressesIn } from "../../../lib/asked.ts";

type Obj = Record<string, unknown>;
type Call = (cap: string, input: unknown) => Promise<unknown>;

const rec = (v: unknown): Obj => (v !== null && typeof v === "object" ? (v as Obj) : {});
const list = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new Error("a list was expected");
  return v;
};
/** A column that is an address: whatever is put there counts, also when it does not look like one. */
const ADDRESS_TYPES = new Set(["email", "phone", "url"]);
/** Long text is read, not mailed to: a note about a stranger may hold their address. */
const PROSE_TYPES = new Set(["longtext", "ai"]);
/** Wider than a well-formed address, so a letter from another alphabet does not hide one. */
const MAIL_LIKE = /[^\s<>(),;:"]{1,200}@[^\s<>(),;:"]{1,200}/gu;

const stringsIn = (v: unknown): string[] =>
  typeof v === "string" || typeof v === "number" ? [String(v)] : v !== null && typeof v === "object" ? Object.values(v).flatMap(stringsIn) : [];
const same = (type: string, s: string): string => (type === "phone" ? s.replace(/[\s().-]/g, "") : s.trim().toLowerCase());
const addressesOf = (type: string, value: unknown): string[] => {
  if (PROSE_TYPES.has(type)) return [];
  const strings = stringsIn(value);
  if (ADDRESS_TYPES.has(type)) return strings.map((s) => same(type, s)).filter((s) => s !== "");
  return strings.flatMap((s) => [...addressesIn(s), ...[...s.matchAll(MAIL_LIKE)].map((m) => m[0].toLowerCase())]);
};

/** The list of further addresses of a contact: one that is not on it yet, or one on it that becomes the main one, which is where the next mail goes. */
async function ofContact(call: Call, i: Obj): Promise<string[]> {
  const saved = list(rec(await call("contacts.address.list", { contactId: i.contactId })).addresses).map(rec);
  const main = (a: Obj | undefined): boolean => a?.primary === true;
  if (i.addressId !== undefined) {
    const one = saved.find((a) => a.id === i.addressId);
    // an address this contact does not hold: the call itself refuses that
    return one === undefined || main(one) ? [] : [same(String(one.kind), String(one.value))];
  }
  const value = same(String(i.kind), String(i.value));
  const one = saved.find((a) => a.kind === i.kind && same(String(a.kind), String(a.value)) === value);
  return one !== undefined && (main(one) || i.primary !== true) ? [] : [value];
}

/** The addresses this call puts on saved records that those records do not have in that column yet. A call or a record that cannot be read throws, and the caller holds. */
export async function newAddresses(call: Call, input: unknown): Promise<string[]> {
  const i = rec(input);
  if (i.contactId !== undefined) return ofContact(call, i);
  const types = new Map(
    list(rec(rec(await call("schema.types.get", { type: i.type })).type).fields).map((f) => [String(rec(f).key), String(rec(f).type)]),
  );
  const typeOf = (key: string): string => types.get(key) ?? "text";
  const carries = (patch: Obj): boolean => Object.entries(patch).some(([key, value]) => addressesOf(typeOf(key), value).length > 0);
  const found = new Set<string>();
  const compare = (patch: Obj, saved: Obj): void => {
    for (const [key, value] of Object.entries(patch)) {
      const had = new Set(addressesOf(typeOf(key), saved[key]));
      for (const a of addressesOf(typeOf(key), value)) if (!had.has(a)) found.add(a);
    }
  };

  if (i.rows === undefined) {
    const items = i.items === undefined ? [i] : list(i.items).map(rec);
    for (const item of items) {
      const patch = rec(item.patch);
      if (!carries(patch)) continue;
      const saved = rec(rec(await call("records.get", { type: i.type, recordId: item.recordId })).record).fields;
      if (saved === null || typeof saved !== "object") throw new Error("the record can not be read");
      compare(patch, rec(saved));
    }
    return [...found];
  }
  // rows are matched by their key columns: one that matches nothing becomes a new record, and that is no change
  if (i.createOnly === true || i.skipExisting === true) return [];
  const match = list(i.match).map(String);
  for (const row of list(i.rows).map(rec)) {
    if (!carries(row)) continue;
    const filter = { and: match.map((field) => ({ field, op: "eq", value: row[field] })) };
    for (const r of list(rec(await call("records.query", { type: i.type, filter, limit: 100 })).rows)) compare(row, rec(rec(r).fields));
  }
  return [...found];
}
