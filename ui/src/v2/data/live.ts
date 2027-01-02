// The data surface on real capabilities, as the shared live provider reads them: each name of queries.ts mapped to one capability (schema.*, records.*, mounts.*).
// A name with no map (data.today, data.held, data.edits and the actions below) is answered empty by the provider and listed in GAPS.md; the surface never shows the sample for it.
import { whoName } from "../../../../lib/who.ts";
import { DataError } from "../provider/types.ts";
import type { LiveMaps } from "../provider/types.ts";
import { signMaps } from "../sign/calls.ts";
import { colOf, lockedOf, type FieldDef } from "./field-cols.ts";
import { CHANGED, MADE } from "./row-values.ts";
import type { Cell, ListItem, MountRow, Row, Source, SourceIn, TableDef } from "./queries.ts";

interface TypeDetail {
  key: string;
  title: string;
  plural: string;
  titleField: string;
  syncedFrom?: string;
  /** the table's own privacy label; a column with none of its own has this one */
  label?: string;
  fields: FieldDef[];
}
interface TypeSummary {
  key: string;
  plural: string;
  syncedFrom?: string;
  system?: boolean;
  rowCount: number;
}
interface RecordRow {
  id: string;
  fields: Record<string, Cell>;
  createdAt?: number;
  updatedAt?: number;
}
interface MountIn {
  name: string;
  provider: string;
  ref?: string;
  state: string;
  readOnly: boolean;
}
interface ValueSource {
  kind: "agent" | "person" | "form" | "automation" | "sync" | "import";
  actor: string;
  at: number;
}

const stateWords: Record<string, string> = { idle: "Current", syncing: "Reading it now", paused: "Paused", failing: "Not answering", device_offline: "The computer is off" };

function defOf(raw: unknown, input: unknown): TableDef | null {
  const d = (raw as { types: TypeDetail[] }).types[0];
  if (!d) return null;
  const id = (input as { id: string }).id;
  // the first eight, and every column a person added here
  const cols = d.fields.filter((f, i) => i < 8 || f.key.startsWith("added_")).map((f, i) => colOf({ ...f, ...(!f.label && d.label ? { label: d.label } : {}) }, f.key === d.titleField || i === 0));
  const lead = cols.find((c) => c.k === d.titleField) ?? cols[0];
  if (!lead) return null;
  return {
    id,
    name: d.plural,
    where: d.syncedFrom ?? "this Space",
    src: d.title,
    note: d.syncedFrom ?? "Vyre",
    rows: 0, // the row count comes with data.table.rows
    users: [],
    fresh: d.syncedFrom ? "" : "Current",
    saved: "Saved",
    own: d.syncedFrom ? 0 : 1,
    cols: [lead, ...cols.filter((c) => c !== lead)],
    locked: lockedOf(d.fields),
    order: d.fields.map((f) => f.key),
    sort: [lead.k, 1],
    tot: ["count", (cols.find((c) => c.num) ?? lead).k],
    noun: d.plural.toLowerCase(),
    one: d.title.toLowerCase(),
    hint: "Say what to show, like “Stage is Replied”.",
    demo: { f: [], g: "" },
    newPh: `New ${d.title.toLowerCase()}`,
  };
}

const HOW: Record<ValueSource["kind"], { kind: Source["kind"]; words: string; outside?: boolean }> = {
  person: { kind: "typed", words: "Typed" },
  agent: { kind: "moved", words: "Written by an agent" },
  automation: { kind: "moved", words: "Moved by an automation" },
  sync: { kind: "read", words: "Read from the source" },
  import: { kind: "read", words: "Brought in by an import" },
  form: { kind: "outside", words: "Sent in through a form", outside: true },
};

function sourceOf(raw: unknown, input: unknown): Source {
  const s = input as SourceIn;
  const v = (raw as { source: ValueSource }).source;
  const how = HOW[v.kind];
  return {
    kind: how.kind,
    lines: [`${how.words}, by ${whoName(v.actor)}.`],
    ...(how.outside ? { outside: true } : {}),
    history: { kind: "ledger", id: `hist-${s.table}-${String(s.row["id"] ?? "")}-${s.key}` },
  };
}

const part = (cap: string, key: string, input: (i: Record<string, unknown>) => Record<string, unknown>) => ({
  cap,
  input: (i: unknown) => input(i as Record<string, unknown>),
  out: (raw: unknown) => (raw as Record<string, unknown>)[key],
});
const onRecord = (i: Record<string, unknown>): Record<string, unknown> => ({ type: i["type"], recordId: i["recordId"] });

/** The one key, when the page asks for what comes after it. */
const pick = (i: unknown, key: string): Record<string, unknown> => {
  const v = (i as Record<string, unknown>)[key];
  return v === undefined ? {} : { [key]: v };
};

/** What a row page reads, one part to a capability, each asked as the person looking. */
const rowMaps: LiveMaps["get"] = {
  "data.row.record": part("records.get", "record", onRecord),
  "data.row.type": {
    cap: "schema.describe",
    input: (i) => ({ type: (i as { id: string }).id }),
    out: (raw) => (raw as { types: unknown[] }).types[0] ?? null,
  },
  "data.row.people": part("members.list", "people", () => ({ limit: 500 })),
  "data.row.agents": {
    cap: "agents.list",
    input: () => ({}),
    out: (raw) => (raw as { agents: { agentId: string; name: string }[] }).agents.map((a) => ({ id: a.agentId, name: a.name })),
  },
  "data.row.activity": { cap: "records.activity", input: (i) => ({ ...onRecord(i as Record<string, unknown>), limit: 200, ...pick(i, "before") }), out: (raw) => raw },
  "data.row.source": part("records.value_source", "source", (i) => ({ ...onRecord(i), field: i["field"] })),
  "data.row.threads": { cap: "threads.list", input: (i) => ({ recordId: (i as Record<string, unknown>)["recordId"], limit: 100, ...pick(i, "cursor") }), out: (raw) => raw },
  "data.row.tasks": { cap: "tasks.list", input: (i) => ({ scope: "record", recordId: (i as Record<string, unknown>)["recordId"], states: ["todo", "doing", "in_review", "awaiting_approval"], limit: 100, ...pick(i, "cursor") }), out: (raw) => raw },
  "data.row.comments": part("records.comments.list", "comments", (i) => ({ ...onRecord(i), includeResolved: true })),
  "data.row.mail": { cap: "inbox.thread", input: (i) => ({ contactId: (i as Record<string, unknown>)["recordId"], limit: 100, ...pick(i, "cursor") }), out: (raw) => raw },
  "data.row.sent": { cap: "mail.delivery.trail", input: (i) => i as Record<string, unknown>, out: (raw) => raw },
  // looks for the folder and never makes one: opening a page changes nothing
  "data.row.folder": { cap: "projects.files_folder", input: (i) => ({ ...onRecord(i as Record<string, unknown>), create: false }), out: (raw) => ({ id: (raw as { folderId: string | null }).folderId }) },
  "data.row.files": {
    cap: "files.list",
    input: (i) => ({ folder: (i as { folder: string }).folder, sort: "updated", dir: "desc", limit: 200 }),
    out: (raw) => {
      const page = raw as { files: { fileId: string; name: string }[]; next?: string | null };
      return { files: page.files.map((f) => ({ id: f.fileId, name: f.name })), more: Boolean(page.next) };
    },
  },
  "data.row.db": { cap: "mounts.database_rows", input: (i) => i as Record<string, unknown>, out: (raw) => raw },
};

/** A built-in table with no rows is left out: agents, for one, are not kept as records, so theirs would always read 0. */
export const listedTable = (t: { system?: boolean; rowCount: number }): boolean => !(t.system && t.rowCount === 0);

export const maps: LiveMaps = {
  get: {
    ...rowMaps,
    ...signMaps.get,
    "data.list": {
      cap: "schema.types.list",
      input: () => ({ section: "space" }),
      out: (raw): ListItem[] =>
        // Only a synced table says where it lives: "here" on every line says nothing.
        (raw as { types: TypeSummary[] }).types
          .filter(listedTable)
          .map((t) => ({
            id: t.key,
            name: t.plural,
            where: t.syncedFrom ?? "",
            rows: t.rowCount.toLocaleString("en-US"),
            users: [],
            st: "",
          })),
    },
    "data.type-changes": {
      cap: "schema.changes.list",
      input: (i) => ({ type: (i as { id: string }).id, limit: 5 }),
      out: (raw) => (raw as { changes: { summary: string; at: number }[] }).changes.map((c) => ({ text: c.summary, at: c.at })),
    },
    "data.column-trash": {
      cap: "schema.trash.list",
      input: () => ({}),
      // every table's removed columns come back; the page keeps those of the table it is on
      out: (raw) =>
        (raw as { items: { type: string; field?: string; title?: string; rows: number }[] }).items
          .filter((x) => x.field)
          .map((x) => ({ id: x.type, k: x.field!, t: x.title ?? x.field!, rows: x.rows })),
    },
    "data.table.def": { cap: "schema.describe", input: (i) => ({ type: (i as { id: string }).id }), out: defOf },
    "data.table.rows": {
      cap: "records.query",
      input: (i) => ({ type: (i as { id: string }).id, limit: 500 }),
      out: (raw) => {
        const page = raw as { rows: RecordRow[]; total?: number };
        const rows: Row[] = page.rows.map((r) => ({ ...r.fields, id: r.id, [MADE]: r.createdAt, [CHANGED]: r.updatedAt }));
        return { rows, total: page.total ?? rows.length };
      },
    },
    "data.mounts": {
      cap: "mounts.list",
      input: () => ({}),
      out: (raw): MountRow[] =>
        (raw as { mounts: MountIn[] }).mounts.map((m) => ({
          name: m.name,
          what: [m.provider, m.ref].filter(Boolean).join(", "),
          st: (stateWords[m.state] ?? m.state) + (m.readOnly ? ", read only" : ""),
        })),
    },
    // A first answer from the record's own value source: who or what wrote it. Where an app read it from, a formula and outside text beyond a form are gaps.
    "data.source": {
      cap: "records.value_source",
      input: (i) => {
        const s = i as SourceIn;
        return { type: s.table, recordId: String(s.row["id"] ?? ""), field: s.key };
      },
      out: sourceOf,
    },
  },
  act: {
    ...signMaps.act,
    "data.row.write": { cap: "records.comments.add", input: (i) => i as Record<string, unknown>, out: () => ({ ok: true }) },
    "data.edit-cells": {
      cap: "records.update_many",
      input: (i) => {
        const a = i as { id: string; cells: Array<{ rowId?: string; key: string; value: Cell }> };
        // a row the server never took has no id: its words would go nowhere, so it is said
        if (a.cells.some((c) => !c.rowId)) throw new DataError("A new row could not be added.");
        const byRow = new Map<string, Record<string, Cell>>();
        for (const c of a.cells) byRow.set(c.rowId!, { ...(byRow.get(c.rowId!) ?? {}), [c.key]: c.value });
        return { type: a.id, items: [...byRow].map(([recordId, patch]) => ({ recordId, patch })) };
      },
      // each row has its own answer: a refused one does not make the call fail
      out: (raw) => {
        const all = (raw as { results: Array<{ error?: { code: string; message: string } }> }).results;
        const no = all.filter((r) => r.error);
        const why = no[0]?.error;
        if (why) throw new DataError(`${all.length > 1 ? `${no.length} of ${all.length} rows did not save. ` : ""}${why.message}`, why.code, undefined, { refused: no.length, why: why.message });
        return { ok: true };
      },
    },
    "data.link": {
      cap: "records.relate",
      input: (i) => {
        const a = i as { id: string; rowId?: string; key: string; toId: string; unlink: boolean };
        if (!a.rowId) throw new DataError("A new row could not be added.");
        return { type: a.id, recordId: a.rowId, field: a.key, toId: a.toId, unlink: a.unlink };
      },
      out: () => ({ ok: true }),
    },
    "data.add-row": {
      cap: "records.create",
      input: (i) => {
        const a = i as { id: string; name: string; key?: string };
        return { type: a.id, fields: { [a.key ?? "name"]: a.name } };
      },
      out: (raw) => ({ ok: true, id: (raw as { record: { id: string } }).record.id }),
    },
    "data.export": {
      cap: "records.export",
      input: (i) => {
        const a = i as { id: string; rowIds?: string[] };
        return { type: a.id, format: "csv", ...(a.rowIds ? { recordIds: a.rowIds } : {}) };
      },
      out: (raw) => ({ fileId: (raw as { fileId: string }).fileId }),
    },
    "data.delete-row": { cap: "records.delete", input: (i) => ({ type: (i as { id: string }).id, recordId: (i as { rowId: string }).rowId }), out: () => ({ ok: true }) },
    "data.restore-row": { cap: "records.restore", input: (i) => ({ type: (i as { id: string }).id, recordId: (i as { rowId: string }).rowId }), out: () => ({ ok: true }) },
    "data.column-check": {
      cap: "schema.diff",
      input: (i) => ({ ops: [{ op: "field.drop", type: (i as { id: string }).id, field: (i as { key: string }).key }] }),
      out: (raw) => {
        const d = raw as { previewToken: string; items: Array<{ itemKey: string; destructive: boolean; affectedRows?: number }>; problems: Array<{ message: string }> };
        const gone = d.items.filter((x) => x.destructive);
        return { previewToken: d.previewToken, confirm: gone.map((x) => x.itemKey), rows: Math.max(0, ...gone.map((x) => x.affectedRows ?? 0)), why: d.problems[0]?.message ?? "" };
      },
    },
    "data.column-remove": {
      cap: "schema.apply",
      input: (i) => {
        const a = i as { id: string; key: string; previewToken: string; confirm: string[] };
        return { ops: [{ op: "field.drop", type: a.id, field: a.key }], previewToken: a.previewToken, confirm: a.confirm };
      },
      out: () => ({ ok: true }),
    },
    "data.column-rename": {
      cap: "schema.apply",
      input: (i) => {
        const a = i as { id: string; key: string; title: string };
        return { ops: [{ op: "field.update", type: a.id, field: a.key, def: { title: a.title } }] };
      },
      out: () => ({ ok: true }),
    },
    "data.column-choices": {
      cap: "schema.apply",
      input: (i) => {
        const a = i as { id: string; key: string; options: Record<string, unknown> };
        return { ops: [{ op: "field.update", type: a.id, field: a.key, def: { options: a.options } }] };
      },
      out: () => ({ ok: true }),
    },
    "data.column-label": {
      cap: "schema.set_label",
      input: (i) => {
        const a = i as { id: string; key: string; label: string };
        return { type: a.id, field: a.key, label: a.label };
      },
      out: () => ({ ok: true }),
    },
    "data.column-required": {
      cap: "schema.apply",
      input: (i) => {
        const a = i as { id: string; key: string; required: boolean };
        return { ops: [{ op: "field.update", type: a.id, field: a.key, def: { required: a.required } }] };
      },
      out: () => ({ ok: true }),
    },
    "data.column-mail": {
      cap: "schema.apply",
      input: (i) => {
        const a = i as { id: string; key: string; on: boolean };
        return { ops: [{ op: "field.mergeable", type: a.id, field: a.key, def: { mergeable: a.on } }] };
      },
      out: () => ({ ok: true }),
    },
    "data.column-move": {
      cap: "schema.apply",
      input: (i) => ({ ops: [{ op: "field.reorder", type: (i as { id: string }).id, order: (i as { order: string[] }).order }] }),
      out: () => ({ ok: true }),
    },
    "data.column-kind-check": {
      cap: "schema.diff",
      input: (i) => {
        const a = i as { id: string; key: string; kind: string };
        return { ops: [{ op: "field.retype", type: a.id, field: a.key, toType: a.kind }] };
      },
      out: (raw) => {
        const d = raw as { previewToken: string; items: Array<{ itemKey: string; destructive: boolean; lost?: number }>; problems: Array<{ message: string }> };
        return { previewToken: d.previewToken, confirm: d.items.filter((x) => x.destructive).map((x) => x.itemKey), lost: d.items.reduce((n, x) => n + (x.lost ?? 0), 0), why: d.problems[0]?.message ?? "" };
      },
    },
    "data.column-retype": {
      cap: "schema.apply",
      input: (i) => {
        const a = i as { id: string; key: string; kind: string; previewToken: string; confirm: string[] };
        return { ops: [{ op: "field.retype", type: a.id, field: a.key, toType: a.kind }], previewToken: a.previewToken, confirm: a.confirm };
      },
      out: () => ({ ok: true }),
    },
    "data.column-restore": {
      cap: "schema.restore_field",
      input: (i) => ({ type: (i as { id: string }).id, field: (i as { key: string }).key }),
      out: () => ({ ok: true }),
    },
    "data.add-column": {
      cap: "schema.apply",
      input: (i) => {
        const a = i as { id: string; key: string; name?: string; kind?: string; choices?: unknown[]; currency?: string; to?: string; inverse?: string; inverseTitle?: string };
        // a link is two columns, one on each table
        if (a.kind === "link") return { ops: [{ op: "relation.add", type: a.id, field: a.key, def: { to: a.to, inverse: a.inverse, title: a.name, inverseTitle: a.inverseTitle } }] };
        // a status column keeps its list as stages
        const options = a.choices ? (a.kind === "status" ? { stages: a.choices } : { choices: a.choices }) : a.currency ? { currency: a.currency } : undefined;
        // a column worked out from a sentence has no name, and the server refuses it: there is no capability for it yet (GAPS.md, 6)
        return { ops: [{ op: "field.add", type: a.id, field: a.key, def: { type: a.kind ?? "text", title: a.name, ...(options ? { options } : {}) } }] };
      },
      out: () => ({ ok: true }),
    },
  },
};
