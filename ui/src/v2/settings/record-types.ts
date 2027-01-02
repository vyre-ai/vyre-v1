// Record types, on the General page: make one, or delete one after seeing what goes with it (schema.diff, then schema.apply of exactly that).
import { esc as E } from "./esc.ts";
import { refused } from "./refused.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Type { key: string; title: string }
interface Item { itemKey: string; summary: string; destructive: boolean; affectedRows?: number }
interface Diff { previewToken: string; items: Item[]; problems: Array<{ message: string }> }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const passing = (cap: string) => ({ cap, input: (i: unknown) => obj(i) });

export const mapsRecordTypes: Maps = {
  get: { "rtype.list": passing("schema.describe") },
  act: { "rtype.diff": { cap: "schema.diff" }, "rtype.apply": { cap: "schema.apply" } },
};

const keyOf = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "");

function make(c: Part): Own {
  const { ask, act, redraw, L, pw, btn, inp } = c;
  let admin = false, busy = false, note = "", name = "";
  let types: Type[] | null = null;
  let going: { type: Type; ops: unknown[]; diff: Diff } | null = null;

  async function load(): Promise<void> {
    const me = await ask("settings.whoami", {}).catch(() => null);
    admin = ((me?.permissions ?? []) as string[]).includes("schema.manage");
    if (!admin) { redraw(); return; }
    await read();
  }

  async function read(): Promise<void> {
    const got = await ask("rtype.list", {}).catch(() => null);
    // Types that come with Vyre or from elsewhere are not a person to delete.
    types = got ? ((got.types ?? []) as Array<Type & { system?: boolean; syncedFrom?: unknown; template?: unknown }>).filter((t) => !t.system && !t.syncedFrom && !t.template) : null;
    redraw();
  }

  async function run(what: string, fn: () => Promise<string>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { note = await fn(); } catch (e) { note = E(refused(what, e)); }
    busy = false; redraw();
  }

  const diffOf = async (ops: unknown[]): Promise<Diff> => (await act("rtype.diff", { ops })) as unknown as Diff;
  const applyIt = (ops: unknown[], diff: Diff) =>
    act("rtype.apply", { ops, previewToken: diff.previewToken, confirm: diff.items.filter((i) => i.destructive).map((i) => i.itemKey), idempotencyKey: c.nonce() });

  const create = () => run("The record type was not created.", async () => {
    const title = name.trim(), key = keyOf(title);
    if (!key) return "Write a name with letters in it first.";
    const ops = [{ op: "type.create", type: key, def: { title, plural: /s$/i.test(title) ? title : `${title}s`, icon: "table", label: "internal", titleField: "name", fields: [{ key: "name", type: "text", title: "Name", required: true }] } }];
    const diff = await diffOf(ops);
    if (diff.problems.length) return `The record type was not created. ${E(diff.problems[0]!.message)}`;
    await applyIt(ops, diff);
    name = "";
    await read();
    return `${E(title)} is ready.`;
  });

  const check = (key: string) => run("That could not be checked.", async () => {
    const type = types?.find((t) => t.key === key);
    going = null;
    if (!type) return "";
    const ops = [{ op: "type.drop", type: type.key }];
    const diff = await diffOf(ops);
    if (diff.problems.length) return `${E(type.title)} can not be deleted. ${E(diff.problems[0]!.message)}`;
    going = { type, ops, diff };
    return "";
  });

  const drop = () => run("The record type was not deleted.", async () => {
    const g = going;
    if (!g) return "";
    going = null;
    await applyIt(g.ops, g.diff);
    await read();
    return `${E(g.type.title)} was deleted.`;
  });

  function question(): string {
    if (!going) return "";
    const rows = going.diff.items.map((i) => L(`${E(i.summary)}${i.affectedRows === undefined ? "" : ` (${Number(i.affectedRows)} records)`}`, "g")).join("");
    return L(`Delete ${E(going.type.title)}?`) + rows + L(`${btn("Delete", "rtype-drop", "", "pri")} ${pw("Cancel", "rtype-no", "", "q")}`);
  }

  return {
    load,
    html() {
      if (!admin || types === null) return "";
      const list = types.map((t) => L(`${E(t.title)}. ${pw("Delete", "rtype-ask", `data-id="${E(t.key)}"`, "q")}`)).join("");
      return `<p class="vs-sub">Record types</p>` + (list || L("No record types of your own yet.", "g")) + question() +
        L(`${inp("rtype-name", "New record type name", name)} ${btn("Create", "rtype-create")}`) + (busy ? L("Working.", "g") : "") + (note ? L(note) : "");
    },
    press(n, id) {
      if (n === "create") void create();
      else if (n === "ask") void check(id);
      else if (n === "drop") void drop();
      else if (n === "no") { going = null; redraw(); }
    },
    input(key, value) { if (key === "name") name = value; },
  };
}

export const partRecordTypes: OwnDef = { page: "general", prefix: "rtype", make };
