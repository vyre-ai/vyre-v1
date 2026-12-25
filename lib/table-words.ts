// What a held change of a table says on its card: "add the table Leads with Name, Email and Phone". A table or column that is there already is called what people see today, never what the agent calls it.
// Every delete and every change of who can see something is named, and comes first; only the harmless rest is counted.
import { readable } from "./hold-fold.ts";

type Row = Record<string, unknown>;
/** The tables that are there now, by key: what people call them, what they call their columns, and the choices a column has (key and title). */
export type TableNames = Record<string, { name: string; columns: Record<string, string>; choices?: Record<string, Record<string, string>> }>;
/** What a change of kind empties, by `table.column` as the call names them: how many of how many values do not fit the new kind. */
export type Emptied = Record<string, { lost: number; of: number }>;
const rec = (v: unknown): Row => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
/** Settings that change nothing about who can see or change something. Any other one is said, so a new setting is said until it is listed here. */
const HARMLESS: ReadonlySet<string> = new Set([
  "key", "type", "title", "plural", "icon", "fields", "titleField", "summaryField", "statusField", "group", "card", "to", "inverse", "inverseTitle",
  "required", "unique", "default", "validate", "merge", "options",
]);
const SHOWN = 3;
/** The most changes one question may hold that a person has to weigh. */
export const MOST_WEIGHTY = 4;
const COLUMNS = 8;

const opsOf = (input: unknown): Row[] => {
  const ops = rec(input)["ops"];
  return Array.isArray(ops) ? ops.map(rec) : [];
};
const setsAccess = (op: string, def: Row): boolean => {
  if (op === "field.mergeable") return true;
  const fresh = op === "type.create";
  const one = (d: Row): boolean =>
    Object.keys(d).some((k) => !HARMLESS.has(k) && k !== "retention" && !(fresh && k === "label" && d[k] === "internal")) || rec(d["options"])["mergeable"] !== undefined;
  return one(def) || (Array.isArray(def["fields"]) && def["fields"].some((f) => one(rec(f))));
};
const keepsFor = (def: Row): boolean => "retention" in def;
const takes = (op: string): boolean => /\.(drop|retype|rename)$/.test(op);
const weighty = (o: Row): boolean => takes(String(o["op"])) || setsAccess(String(o["op"]), rec(o["def"])) || keepsFor(rec(o["def"]));

/** How many changes in one call a person has to weigh: a delete, a rename, another kind, or who can see it and how long it is kept. */
export const weightyChanges = (input: unknown): number => opsOf(input).filter(weighty).length;

/** How a table looks on the screen. It takes nothing away and shows nothing to anybody, so the list on the card leaves it out. */
const LOOKS: ReadonlySet<string> = new Set(["key", "title", "plural", "fields", "icon", "titleField", "summaryField", "statusField", "group", "card", "to", "inverse"]);
/** The four levels of who can see a table or column: who that is by their role, and which AI services may read it. */
const LEVELS: ReadonlyMap<unknown, { who: string; ai: string }> = new Map([
  ["public", { who: "let everyone see it, guests too", ai: "any AI service may read it" }],
  ["internal", { who: "let members see it but not guests", ai: "any AI service may read it" }],
  ["confidential", { who: "let only admins and builders see it", ai: "only approved AI services may read it" }],
  ["restricted", { who: "let only admins see it", ai: "no AI service may read it" }],
]);
const SETTING: Record<string, string> = { label: "privacy", inverseTitle: "its name on the other table", lockAfter: "locked after", validate: "rule" };
/** The kinds of column whose key is not a word, as the tables screen says them. */
const KINDS: ReadonlyMap<string, string> = new Map([["longtext", "long text"], ["datetime", "date and time"], ["multichoice", "multi choice"], ["autonumber", "auto number"], ["relation", "link"]]);
const kind = (v: unknown): string => KINDS.get(String(v)) ?? String(v).replace(/_/g, " ");
const choicesIn = (options: unknown): Row[] => {
  const list = rec(options)["choices"] ?? rec(options)["stages"];
  return Array.isArray(list) ? list.map((c) => (typeof c === "string" ? { key: c, title: c } : rec(c))) : [];
};
/** The choices of one column as it stands, for TableNames. */
export const choiceNames = (options: unknown): Record<string, string> => Object.fromEntries(choicesIn(options).map((c) => [String(c["key"]), String(c["title"] ?? c["key"])]));
/** What schema.describe answers, as TableNames. */
export const tableNames = (described: unknown): TableNames => {
  const types = rec(described)["types"];
  return Object.fromEntries(
    (Array.isArray(types) ? types.map(rec) : []).map((t) => {
      const fields = Array.isArray(t["fields"]) ? t["fields"].map(rec) : [];
      return [
        String(t["key"]),
        {
          name: String(t["plural"] ?? t["key"]),
          columns: Object.fromEntries(fields.map((f) => [String(f["key"]), String(f["title"] ?? f["key"])])),
          choices: Object.fromEntries(fields.map((f) => [String(f["key"]), choiceNames(f["options"])])),
        },
      ];
    }),
  );
};
/** One setting in words, to its last letter. */
function setting(key: string, value: unknown): string[] {
  if (key === "options" && value !== null && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => setting(k, v));
  if (key === "choices" || key === "stages") return [`choices: ${choicesIn({ choices: value }).map((c) => String(c["title"] ?? c["key"])).join(", ")}`];
  if (key === "type") return [kind(value)];
  const level = key === "label" ? LEVELS.get(value) : undefined;
  if (level) return [level.ai];
  const name = SETTING[key] ?? key.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  if (value === true) return [name];
  if (value === false) return [`not ${name}`];
  return [`${name}: ${readable(value, "none").replace(/\n/g, ", ")}`];
}
const settings = (def: Row): string[] => Object.entries(def).flatMap(([k, v]) => (LOOKS.has(k) ? [] : setting(k, v)));

/** `clean` writes out characters that could hide or reorder what is read (lib/hold-words.ts, visibleAddress). */
export function tableWords(input: unknown, clean: (s: string) => string, now: TableNames = {}, empties: Emptied = {}): string | null {
  const sorted = saidOf(input, clean, now, false, empties);
  if (sorted.length === 0) return null;
  const heavy = sorted.filter((s) => s.rank < 3).length;
  // only a call no agent in a chat can make gets here: the count is said first
  const first = heavy > MOST_WEIGHTY ? `make ${heavy} changes that delete, rename or open something: ` : "";
  return first + list(sorted.map((s) => s.words), Math.min(MOST_WEIGHTY, Math.max(heavy, SHOWN)));
}

/** The same changes as a list under the question: one row for each, the deletes first, with every column and setting and nothing cut. */
export const tableRows = (input: unknown, clean: (s: string) => string, now: TableNames = {}, empties: Emptied = {}): { label: string; text: string }[] =>
  saidOf(input, clean, now, true, empties).map(({ words }) => {
    const [verb = "", ...rest] = words.split(" ");
    return { label: verb.charAt(0).toUpperCase() + verb.slice(1), text: rest.join(" ") };
  });

const list = (xs: string[], most: number): string => {
  const all = xs.length > most ? [...xs.slice(0, most), `${xs.length - most} more`] : xs;
  return all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
};

/** What a change of kind takes away. A count that is not known is said without a number, never left out. */
const emptied = (n: Emptied[string] | undefined): string[] => {
  if (!n) return ["empty the values that do not fit"];
  if (n.lost === 0) return [];
  const which = n.lost < n.of ? `${n.lost} of its ${n.of} values` : n.of === 1 ? "its only value" : `all ${n.of} values`;
  return [`empty ${which} (${n.lost === 1 ? "it does" : "they do"} not fit)`];
};

/** Each change in words, the weightiest first. `whole` cuts nothing and adds every setting. */
function saidOf(input: unknown, clean: (s: string) => string, now: TableNames, whole: boolean, empties: Emptied): { rank: number; words: string }[] {
  const ops = opsOf(input);
  const name = (v: unknown, or: unknown): string => {
    const s = typeof v === "string" && v.trim() ? v : String(or ?? "").replace(/_/g, " ");
    const c = clean(s.trim());
    return !whole && c.length > 40 ? `${c.slice(0, 37)}...` : c;
  };
  // the names as they stand while the call goes on: a column renamed and then deleted is still the column people know
  const tables = new Map<string, string>(Object.entries(now).map(([k, t]) => [k, t.name]));
  const columns = new Map<string, string>(Object.entries(now).flatMap(([k, t]) => Object.entries(t.columns).map(([c, n]): [string, string] => [`${k}.${c}`, n])));
  const choices = new Map<string, Record<string, string>>(Object.entries(now).flatMap(([k, t]) => Object.entries(t.choices ?? {}).map(([c, n]): [string, Record<string, string>] => [`${k}.${c}`, n])));
  const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
  /** Does another table, or another column of this table (`within` is its key and a dot), have this name? */
  const taken = (names: Map<string, string>, key: string, called: string, within = ""): boolean =>
    [...names].some(([k, n]) => k !== key && k.startsWith(within) && same(n, called));
  /** The name, and behind it the key when the name alone could mean two things. */
  const apart = (names: Map<string, string>, key: string, or: unknown, within = ""): string => {
    const called = names.get(key);
    return `${name(called, or)}${called !== undefined && taken(names, key, called, within) ? ` (${clean(key.slice(within.length))})` : ""}`;
  };
  const said = ops.map((o, at) => {
    const def = rec(o["def"]);
    const op = String(o["op"]);
    const type = String(o["type"]);
    const at2 = `${type}.${String(o["field"] ?? def["key"])}`;
    if (op === "type.create") {
      tables.set(type, name(def["plural"], def["title"] ?? type));
      for (const f of Array.isArray(def["fields"]) ? def["fields"].map(rec) : []) columns.set(`${type}.${String(f["key"])}`, name(f["title"], f["key"]));
    }
    if ((op === "field.add" || op === "relation.add") && !columns.has(at2)) columns.set(at2, name(def["title"], o["field"] ?? def["key"]));
    const table = apart(tables, type, type);
    const field = apart(columns, at2, o["field"], `${type}.`);
    const more: string[] = [];
    const { label, ...others } = def;
    const level = setsAccess(op, { label }) ? LEVELS.get(label) : undefined;
    if (level) more.push(level.who);
    if (setsAccess(op, level ? others : def)) more.push(`${op.startsWith("type.") ? "set" : "change"} who can see or change it, or where it can go`);
    if (keepsFor(def)) more.push("set how long it is kept");
    // a choice taken out leaves the rows that have it without one, and a new word on a choice changes what those rows say
    const had = (op === "field.update" || op === "field.retype") && "options" in def ? Object.entries(choices.get(at2) ?? {}) : [];
    const next = choiceNames(def["options"]);
    const gone = had.filter(([k]) => !(k in next)).map(([k, t]) => name(t, k));
    if (gone.length > 0) more.push(`take ${list(gone, whole ? Infinity : SHOWN)} out of its choices`);
    const reworded = had.filter(([k, t]) => k in next && next[k] !== t).map(([k, t]) => `${name(t, k)} to ${name(next[k], k)}`);
    if (reworded.length > 0) more.push(`rename its choices ${list(reworded, whole ? Infinity : SHOWN)}`);
    if (op === "field.retype" && o["toType"] !== "sealed") more.push(...emptied(Object.hasOwn(empties, at2) ? empties[at2] : undefined));
    const title = (names: Map<string, string>, key: string, to: unknown, what: string, within = ""): void => {
      if (typeof to !== "string" || !to.trim() || name(to, "") === name(names.get(key), key.slice(within.length))) return;
      more.unshift(`rename it to ${name(to, "")}${taken(names, key, to, within) ? `, a name another ${what} has` : ""}`);
    };
    const words = ((): string => {
      if (op === "type.create") return `add ${taken(tables, type, tables.get(type) ?? "") ? "another table called" : "the table"} ${table}`;
      if (op === "type.drop") return `delete the table ${table}`;
      if (op === "field.add") return `add ${field} to ${table}`;
      if (op === "relation.add") return `link ${table} to ${apart(tables, String(def["to"]), def["to"])}`;
      if (op === "relation.drop") return `delete the link ${field} from ${table}`;
      if (op === "field.drop") return `delete ${field} from ${table}`;
      if (op === "field.rename") {
        columns.set(`${type}.${String(o["newKey"])}`, columns.get(at2) ?? field);
        columns.delete(at2);
        choices.set(`${type}.${String(o["newKey"])}`, choices.get(at2) ?? {});
        return `rename ${field} in ${table} to ${name(undefined, o["newKey"])}`;
      }
      if (op === "field.reorder") return `change the order of columns in ${table}`;
      if (o["field"] === undefined) title(tables, type, def["plural"] ?? def["title"], "table");
      else title(columns, at2, def["title"], "column", `${type}.`);
      if (op === "field.retype") return `change the kind of ${field} in ${table}${o["toType"] === "sealed" ? " to sealed, which can not be undone" : ""}`;
      return o["field"] === undefined ? `change the table ${table}` : `change ${field} in ${table}`;
    })();
    // what changes comes before the columns, so a long list of columns never hides it
    const kept = (d: Row, who: string[] = []): string => (whole && settings(d).length > 0 ? ` (${clean([...who, ...settings(d)].join(", "))})` : "");
    const cols = op === "type.create" && Array.isArray(def["fields"]) ? def["fields"].map((f) => name(rec(f)["title"], rec(f)["key"]) + kept(rec(f), LEVELS.has(rec(f)["label"]) ? [LEVELS.get(rec(f)["label"])!.who] : [])) : [];
    const full = `${words}${whole && op === "relation.add" ? ` as ${field}` : ""}${whole && op === "field.retype" ? ` to ${clean(kind(o["toType"]))}` : ""}${more.length > 0 ? `${more.length > 1 ? `, ${more.slice(0, -1).join(", ")}` : ""} and ${more.at(-1)}` : ""}${cols.length > 0 ? `${more.length > 0 ? "," : ""} with ${list(cols, whole ? Infinity : COLUMNS)}` : ""}${kept(def)}`;
    return { at, rank: op === "type.drop" ? 0 : takes(op) ? 1 : weighty(o) || gone.length + reworded.length > 0 ? 2 : 3, words: full };
  });
  return said.sort((a, b) => a.rank - b.rank || a.at - b.at);
}
