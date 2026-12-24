// What the question about an import says: how many it adds and changes, from which file, and a few of the rows. Read from the import itself, never from what the asker wrote.
import { visibleText } from "../../../lib/visible-text.ts";
import type { HoldNames } from "../../../lib/hold-words.ts";
import type { GateCtx } from "../projections.ts";

interface Planned {
  previewToken: string;
  file?: string;
  adds: number;
  changes: number;
  leftOut: number;
  hidden: number;
  runAutomations: boolean;
  sample: string[];
  newFields: string[];
}

/** Words from the file or the asker, in quotes, so none of them reads as a sentence of the question. */
const quoted = (s: string, max: number): string => `"${visibleText(s.replace(/\s+/g, " "), max).replace(/["\u201c\u201d]/g, "'")}"`;

export async function importWords(ctx: GateCtx, input: unknown): Promise<Pick<HoldNames, "import"> & { note?: string }> {
  const i = (input ?? {}) as { importId?: unknown; previewToken?: unknown; runAutomations?: unknown };
  try {
    const r = (await ctx.call?.("import.get", { importId: i.importId })) as { import?: { type?: string; planned?: Planned } } | null;
    const p = r?.import?.planned;
    // a yes is bound to the previewToken it holds, so the words are only ever those of that preview
    if (!p || p.previewToken !== i.previewToken) return {};
    const t = (await ctx.call?.("schema.types.get", { type: r!.import!.type })) as { type?: { title?: string; plural?: string } } | null;
    const word = (v: string | undefined, or: string): string => (v ? visibleText(v, 40).toLowerCase() : or);
    const rows = p.sample.map((s) => quoted(s, 2000));
    const rest = p.adds + p.changes - rows.length;
    const starts = typeof i.runAutomations === "boolean" ? i.runAutomations : p.runAutomations;
    const n = (k: number): string => k.toLocaleString("en-US");
    const out = p.leftOut
      ? `${n(p.leftOut)} ${p.leftOut === 1 ? "row is" : "rows are"} left out because ${p.leftOut === 1 ? "it" : "they"} can not be saved${p.hidden ? `, ${n(p.hidden)} with hidden parts` : ""}.`
      : "";
    const note = [
      rows.length ? `First rows: ${rows.join("; ")}${rest > 0 ? `, and ${rest.toLocaleString("en-US")} more` : ""}.` : "",
      out,
      starts ? "Automations will start for these rows." : "",
      p.newFields.length ? `It also adds these fields: ${p.newFields.slice(0, 10).map((f) => quoted(f, 60)).join(", ")}${p.newFields.length > 10 ? `, and ${p.newFields.length - 10} more` : ""}.` : "",
      "Nothing is written before you allow it.",
    ].filter(Boolean).join(" ");
    return {
      import: {
        adds: p.adds,
        changes: p.changes,
        one: word(t?.type?.title, "record"),
        many: word(t?.type?.plural, "records"),
        starts,
        ...(p.file ? { file: /\s/.test(p.file) ? quoted(p.file, 80) : visibleText(p.file, 80) } : {}),
      },
      note,
    };
  } catch {
    return {}; // the card keeps the plain words: it still asks
  }
}
