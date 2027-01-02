// Labels for sensitive data, on the Permissions page: give one thing a label, or scan a record type for sensitive values and label the fields found.
import { esc as E } from "./esc.ts";
import { refused } from "./refused.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Item { id: string; name: string }
interface Found { field: string; kind: string; matches: number; suggestedLabel: string; seal: boolean }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const passing = (cap: string) => ({ cap, input: (i: unknown) => obj(i) });

export const mapsDataLabels: Maps = {
  get: { "dlab.labels": passing("access.labels.list"), "dlab.types": passing("schema.describe"), "dlab.items": passing("access.lists") },
  act: { "dlab.set": { cap: "access.labels.set" }, "dlab.type": { cap: "schema.set_label" }, "dlab.scan": { cap: "schema.sensitivity.scan" } },
};

const KINDS: ReadonlyArray<[string, string]> = [
  ["record_type", "Record type"], ["record", "Record"], ["project", "Project"], ["folder", "Folder"], ["file", "File"], ["space", "Space"],
  ["channel", "Channel"], ["thread", "Thread"], ["inbox", "Inbox"], ["mailbox", "Mailbox"], ["vault_folder", "Vault folder"], ["vault_item", "Vault item"],
  ["agent", "Agent"], ["connector", "Connector"], ["connection", "Connection"], ["site", "Site"], ["form", "Form"], ["kit", "Kit"],
  ["computer", "Computer"], ["task", "Task"], ["run", "Run"], ["number", "Phone number"], ["domain", "Domain"], ["calendar", "Calendar"],
];
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

function make(c: Part): Own {
  const { ask, act, redraw, L, pw, btn } = c;
  let admin = false, busy = false, note = "";
  let mode: "" | "set" | "scan" = "", kind = "", item: Item | null = null;
  let labels: string[] = [], types: Item[] = [], items: Item[] | null = null, found: Found[] | null = null;

  async function load(): Promise<void> {
    const soft = (q: string) => ask(q, {}).catch(() => null);
    const me = await soft("settings.whoami");
    admin = ((me?.permissions ?? []) as string[]).includes("schema.manage");
    if (!admin) { redraw(); return; }
    const [l, t] = await Promise.all([soft("dlab.labels"), soft("dlab.types")]);
    labels = ((l?.labels ?? []) as Array<{ label: string }>).map((x) => x.label);
    types = ((t?.types ?? []) as Array<{ key: string; title: string }>).map((x) => ({ id: x.key, name: x.title }));
    redraw();
  }

  async function pickKind(k: string): Promise<void> {
    kind = k; item = null; note = ""; items = k === "record_type" ? types : null;
    redraw();
    if (k === "record_type") return;
    try {
      const got = await ask("dlab.items", { type: k, limit: 100 });
      if (kind !== k) return;
      items = ((got.rows ?? []) as Array<{ id: string; title: string }>).map((r) => ({ id: r.id, name: r.title }));
    } catch (e) { note = E(refused("These could not be read.", e)); items = []; }
    redraw();
  }

  async function run(what: string, fn: () => Promise<string>): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { note = await fn(); } catch (e) { note = E(refused(what, e)); }
    busy = false; redraw();
  }

  const setLabel = (label: string) => run("The label was not set.", async () => {
    const it = item;
    if (!it) return "";
    if (kind === "record_type") await act("dlab.type", { type: it.id, label });
    else await act("dlab.set", { resource: { type: kind, id: it.id }, label });
    mode = ""; item = null;
    return `${E(it.name)} is now labelled ${E(label)}.`;
  });

  const scan = (type: string) => run("The scan did not run.", async () => {
    item = types.find((t) => t.id === type) ?? null; found = null;
    found = (((await act("dlab.scan", { type })) as unknown as { suggestions?: Found[] }).suggestions) ?? [];
    return "";
  });

  const apply = (field: string) => run("The label was not set.", async () => {
    const f = found?.find((x) => x.field === field);
    if (!f || !item) return "";
    await act("dlab.type", { type: item.id, field, label: f.suggestedLabel });
    found = (found ?? []).filter((x) => x !== f);
    return `${E(field)} is now labelled ${E(f.suggestedLabel)}.`;
  });

  const words = (list: Item[], press: string): string => list.map((x) => pw(E(x.name), press, `data-id="${E(x.id)}"`, "q")).join(" ");

  function setting(): string {
    let out = L(`What kind of thing? ${words(KINDS.map(([id, name]) => ({ id, name })), "dlab-kind")}`);
    if (!kind) return out;
    if (items === null) return out + L("Reading.", "g");
    if (!items.length) return out + L("Nothing of this kind yet.", "g");
    out += L(`Which one? ${words(items, "dlab-item")}`);
    if (item) out += L(`Label ${E(item.name)} as ${words(labels.map((l) => ({ id: l, name: cap(l) })), "dlab-label")}`);
    return out;
  }

  function scanning(): string {
    if (!types.length) return L("No record types yet.", "g");
    let out = L(`Scan which record type? ${words(types, "dlab-run")}`);
    if (found === null || !item) return out;
    if (!found.length) return out + L(`Nothing sensitive was found in ${E(item.name)}.`, "g");
    for (const f of found) out += L(`${E(f.field)}: ${Number(f.matches)} values look like ${E(f.kind.replace("_", " "))}. ${pw(`Label ${E(f.suggestedLabel)}${f.seal ? " and seal" : ""}`, "dlab-apply", `data-id="${E(f.field)}"`, "q")}`);
    return out;
  }

  return {
    load,
    html() {
      if (!admin || !labels.length) return "";
      let out = `<p class="vs-sub">Sensitive data</p>` + L("A label says how careful Vyre is with something.", "g") +
        L(`${btn("Give something a label", "dlab-open", `data-id="set"`)} ${btn("Scan for sensitive data", "dlab-open", `data-id="scan"`)}`);
      if (mode === "set") out += setting();
      else if (mode === "scan") out += scanning();
      return out + (busy ? L("Working.", "g") : "") + (note ? L(note) : "");
    },
    press(name, id) {
      if (name === "open") { mode = id === mode ? "" : (id as "set" | "scan"); kind = ""; item = null; found = null; note = ""; redraw(); }
      else if (name === "kind") void pickKind(id);
      else if (name === "item") { item = items?.find((x) => x.id === id) ?? null; redraw(); }
      else if (name === "label") void setLabel(id);
      else if (name === "run") void scan(id);
      else if (name === "apply") void apply(id);
    },
    input() {},
  };
}

export const partDataLabels: OwnDef = { page: "permissions", prefix: "dlab", make };
