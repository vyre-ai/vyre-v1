// What can start an automation: the boxes each way of starting has, what is written into them, and the sentence a person reads. Pure. The new screens use it, and so does the old builder until it goes.
import { HAPPENINGS, HAPPENING_EVENTS, happeningOf, narrowBy } from "./happenings.ts";
import { isRawId } from "./id-shapes.ts";
import { cronSummary, deviceTimeZone, parseCron, cronInWords, validTimeZone } from "./schedule-draft.ts";

export const NOT_SET_UP = "Not set up";

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A value that counts as filled in: text with something in it, a number or flag, a list or object with something in it. A `{{ }}` template counts; it is filled when the run starts. */
export function present(v: unknown): boolean {
  if (v === undefined || v === null) return false;
  if (typeof v === "string") return v.trim() !== "";
  if (Array.isArray(v)) return v.length > 0;
  if (isRec(v)) return Object.keys(v).length > 0;
  return true;
}

// ---------------------------------------------------------------- triggers

export type TriggerFieldKind = "text" | "choice" | "list" | "json" | "pick";
export type Pick = "types" | "forms" | "journeys";
export interface TriggerField {
  name: string;
  label: string;
  kind: TriggerFieldKind;
  /** The key holds it: `filter` narrows which events start a run, `config` is the trigger's own setting. */
  in: "filter" | "config";
  required?: boolean;
  options?: readonly string[];
  /** What a person reads for an option; without it the option itself. */
  names?: Readonly<Record<string, string>>;
  /** A pick is chosen from a list the app can read; when the list cannot be read it is a text box. */
  from?: Pick;
  placeholder?: string;
  help?: string;
}
/** What a person reads for one option of a choice. */
export function optionWords(field: TriggerField, option: string): string {
  const said = field.names?.[option];
  return said === undefined ? option : said;
}
export interface TriggerSpec {
  fields: readonly TriggerField[];
  note?: string;
}

const NAME: TriggerField = {
  name: "label",
  label: "Name",
  kind: "text",
  in: "config",
  placeholder: "Shown on the card and the tab",
  help: "Optional. Tell triggers of one kind apart.",
};
const f = (name: string, label: string, extra: Partial<TriggerField> = {}): TriggerField => ({
  name,
  label,
  kind: "text",
  in: "filter",
  ...extra,
});

const NEWS: Record<string, string> = Object.fromEntries(HAPPENING_EVENTS.map((e) => [e, HAPPENINGS[e]!.words]));

/** Every trigger in the catalog has an entry; the test fails when one is added without. The fields are the keys the trigger consumer matches (modules/automations/handlers/triggers.ts). */
export const TRIGGER_SPECS: Record<string, TriggerSpec> = {
  record_change: {
    fields: [
      f("type", "Record type", { kind: "pick", from: "types", required: true, placeholder: "contact" }),
      f("op", "When it is", {
        kind: "choice",
        options: ["created", "updated", "deleted"],
        help: "Leave empty for any change.",
      }),
      f("fields", "Only when these fields change", { kind: "list", placeholder: "One field name per line" }),
      f("where", "Only when values match", {
        kind: "json",
        placeholder: '{"status":"new"}',
        help: "Optional. Field values the record must have.",
      }),
    ],
  },
  happening: {
    fields: [
      f("event", "What happens", { kind: "choice", options: HAPPENING_EVENTS, names: NEWS, required: true }),
      f("where", "Only when values match", { kind: "json", help: "Optional. Values the news must have." }),
    ],
    note: "Starts only for things you can open yourself. It never starts from its own work.",
  },
  schedule: { fields: [] },
  webhook: { fields: [], note: "Starts when something sends a request to this address, once the Automation is on." },
  form_submit: { fields: [f("formId", "Form", { kind: "pick", from: "forms", help: "Leave empty for any form." })] },
  email_received: {
    fields: [
      f("mailboxId", "Mailbox", { placeholder: "mbx_...", help: "Leave empty for any mailbox." }),
      f("from", "From", { placeholder: "name@example.com", help: "Leave empty for anyone." }),
    ],
  },
  chat_message: { fields: [f("threadId", "Chat", { placeholder: "thr_...", help: "Leave empty for any chat." })] },
  spreadsheet_row: {
    fields: [
      f("fileId", "Spreadsheet", { required: true, placeholder: "fil_..." }),
      f("sheet", "Sheet", { help: "Leave empty for any sheet." }),
      f("op", "When a row is", { kind: "choice", options: ["added", "changed"], help: "Leave empty for either." }),
      f("columns", "Only when these columns change", { kind: "list", placeholder: "One column per line" }),
    ],
  },
  ci_check: {
    fields: [
      f("repo", "Repository", { placeholder: "owner/name" }),
      f("branch", "Branch"),
      f("conclusion", "Result", {
        kind: "choice",
        options: ["success", "failure", "cancelled", "neutral"],
        help: "Leave empty for any result.",
      }),
    ],
  },
  meeting_transcript_ready: { fields: [f("source", "Meeting source", { help: "Leave empty for any source." })] },
  journey_stage_entered: {
    fields: [
      f("journeyId", "Journey", { kind: "pick", from: "journeys", help: "Leave empty for any Journey." }),
      f("stage", "Stage", { help: "Leave empty for any stage." }),
    ],
  },
  journey_stage_left: {
    fields: [
      f("journeyId", "Journey", { kind: "pick", from: "journeys", help: "Leave empty for any Journey." }),
      f("stage", "Stage", { help: "Leave empty for any stage." }),
    ],
  },
  button: {
    fields: [
      f("type", "Record type", {
        kind: "pick",
        from: "types",
        in: "config",
        help: "The kind of record that has the button. It needs a Button field.",
      }),
    ],
    note: "Starts when someone presses its button on a record. Give it a name so people know what it does.",
  },
  manual: { fields: [], note: "Starts when you press Run now at the top of the page." },
};

export interface TriggerLike {
  key: string;
  config?: Record<string, unknown> | undefined;
  filter?: unknown;
}

export function specOf(key: string): TriggerSpec {
  return TRIGGER_SPECS[key] ?? { fields: [] };
}

/** Every field a trigger form shows, the Name first. A schedule's own picker covers when it runs. */
export function fieldsOfTrigger(key: string): TriggerField[] {
  return [NAME, ...specOf(key).fields];
}

/** The fields for this trigger as it stands. "Something happens" can be narrowed only by what the chosen news has, so its example and its help come from that news. */
export function fieldsFor(t: TriggerLike): TriggerField[] {
  const all = fieldsOfTrigger(t.key);
  if (t.key !== "happening") return all;
  const by = narrowBy(happeningOf(t.filter)?.event ?? "");
  return all.flatMap((x) => {
    if (x.name !== "where") return [x];
    if (by.length > 0)
      return [
        {
          ...x,
          placeholder: JSON.stringify({ [by[0]!.part]: by[0]!.example }),
          help: `Optional. You can use: ${by.map((b) => b.part).join(", ")}.`,
        },
      ];
    return present(triggerValue(t, x)) ? [x] : [];
  });
}

export function triggerValue(t: TriggerLike, field: TriggerField): unknown {
  if (field.in === "config") return t.config?.[field.name];
  return isRec(t.filter) ? t.filter[field.name] : undefined;
}

export function triggerText(field: TriggerField, v: unknown): string {
  if (v === undefined || v === null) return "";
  if (field.kind === "list") return Array.isArray(v) ? v.map(String).join("\n") : String(v);
  if (field.kind === "json") return typeof v === "string" ? v : JSON.stringify(v, null, 2);
  return typeof v === "string" ? v : String(v);
}

/** Write one field of a trigger. Empty removes it, and an empty filter is removed with it so "any event" stays a trigger with no filter. */
export function writeTriggerField<T extends TriggerLike>(
  t: T,
  field: TriggerField,
  text: string,
): T | { problem: string } {
  let value: unknown;
  const s = text.trim();
  if (field.kind === "list") {
    const parts = s
      .split(/[\n,]/)
      .map((x) => x.trim())
      .filter((x) => x !== "");
    value = parts.length > 0 ? parts : undefined;
  } else if (field.kind === "json") {
    if (s === "") value = undefined;
    else {
      try {
        value = JSON.parse(s) as unknown;
      } catch {
        return { problem: "That is not valid JSON." };
      }
      if (!isRec(value)) return { problem: 'Write it as an object, such as {"status":"new"}.' };
    }
  } else value = s === "" ? undefined : s;
  if (field.in === "config") {
    const config = { ...(t.config ?? {}) };
    if (value === undefined) delete config[field.name];
    else config[field.name] = value;
    const next = { ...t } as T;
    if (Object.keys(config).length === 0) delete (next as TriggerLike).config;
    else (next as TriggerLike).config = config;
    return next;
  }
  const filter: Record<string, unknown> = isRec(t.filter) ? { ...t.filter } : {};
  if (value === undefined) delete filter[field.name];
  else filter[field.name] = value;
  if (t.key === "happening" && field.name === "event" && isRec(filter["where"])) {
    // other news has other parts: a value it does not have would stop every save
    const has = happeningOf(filter)?.is.carries ?? [];
    const kept = Object.entries(filter["where"]).filter(([k]) => has.includes(k));
    if (kept.length > 0) filter["where"] = Object.fromEntries(kept);
    else delete filter["where"];
  }
  const next = { ...t } as T;
  if (Object.keys(filter).length === 0) delete (next as TriggerLike).filter;
  else (next as TriggerLike).filter = filter;
  return next;
}

export function triggerMissing(t: TriggerLike): string[] {
  if (t.key === "schedule") {
    const cron = t.config?.["cron"];
    return typeof cron === "string" && parseCron(cron) ? [] : ["cron"];
  }
  return specOf(t.key)
    .fields.filter((x) => x.required && !present(triggerValue(t, x)))
    .map((x) => x.name);
}

export interface RefNames {
  type?(key: string): string;
  form?(id: string): string;
  journey?(id: string): string;
}

const OPS: Record<string, string> = { created: "is created", updated: "is updated", deleted: "is deleted" };

/** The second line of a trigger: what it does, from what it holds. `ok` is false when something it needs is missing, and the card paints the line amber. */
export function triggerSummary(t: TriggerLike, names: RefNames = {}, zone?: string): { text: string; ok: boolean } {
  const bad = { text: NOT_SET_UP, ok: false };
  if (triggerMissing(t).length > 0) return bad;
  const flt = isRec(t.filter) ? t.filter : {};
  const str = (v: unknown): string => (typeof v === "string" ? v : "");
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
  switch (t.key) {
    case "schedule": {
      const tz =
        typeof t.config?.["timezone"] === "string" && validTimeZone(t.config["timezone"])
          ? t.config["timezone"]
          : (zone ?? deviceTimeZone());
      return { text: cronInWords(String(t.config?.["cron"]), tz) ?? bad.text, ok: true };
    }
    case "manual":
      return { text: "Starts when you press Run now", ok: true };
    case "button":
      return { text: "Starts when someone presses it", ok: true };
    case "webhook":
      return { text: "Starts on a web request", ok: true };
    case "happening": {
      const news = happeningOf(flt)?.is.words;
      const where = isRec(flt["where"]) ? Object.entries(flt["where"]) : [];
      const only = where.map(([k, v]) => `${k} is ${isRawId(String(v)) ? "the one chosen" : String(v)}`).join(" and ");
      return news ? { text: only ? `${news}, only when ${only}` : news, ok: true } : { text: "Choose what has to happen", ok: false };
    }
    case "record_change": {
      const type = str(flt["type"]);
      const label = names.type?.(type) ?? type;
      const op = str(flt["op"]);
      const fields = list(flt["fields"]);
      const where = flt["where"];
      const extra =
        fields.length > 0
          ? `, when ${fields.join(", ")} change${fields.length === 1 ? "s" : ""}`
          : typeof where === "string" && where
            ? `, only when ${where}`
            : isRec(where) && Object.keys(where).length > 0
              ? `, only when ${Object.entries(where)
                  .map(([k, v]) => `${k} is ${String(v)}`)
                  .join(" and ")}`
              : "";
      return { text: `A ${label} ${op ? (OPS[op] ?? "changes") : "changes"}${extra}`, ok: true };
    }
    case "form_submit": {
      const id = str(flt["formId"]);
      return { text: id ? `Form: ${names.form?.(id) ?? id}` : "Any form is submitted", ok: true };
    }
    case "email_received": {
      const from = str(flt["from"]),
        mailbox = str(flt["mailboxId"]);
      return { text: from ? `Email from ${from}` : mailbox ? `Email to ${mailbox}` : "Any email arrives", ok: true };
    }
    case "chat_message":
      return { text: str(flt["threadId"]) ? `A message in ${str(flt["threadId"])}` : "Any chat message", ok: true };
    case "spreadsheet_row": {
      const op = str(flt["op"]);
      return {
        text: `A row is ${op || "added or changed"}${str(flt["sheet"]) ? ` in ${str(flt["sheet"])}` : ""}`,
        ok: true,
      };
    }
    case "ci_check": {
      const bits = [str(flt["repo"]), str(flt["branch"])].filter((x) => x !== "").join(" on ");
      const result = str(flt["conclusion"]);
      return {
        text: `A check${result ? ` ${result === "success" ? "passes" : result === "failure" ? "fails" : `is ${result}`}` : " finishes"}${bits ? ` for ${bits}` : ""}`,
        ok: true,
      };
    }
    case "meeting_transcript_ready":
      return {
        text: str(flt["source"]) ? `A transcript from ${str(flt["source"])}` : "Any transcript is ready",
        ok: true,
      };
    case "journey_stage_entered":
    case "journey_stage_left": {
      const j = str(flt["journeyId"]),
        stage = str(flt["stage"]);
      const verb = t.key === "journey_stage_entered" ? "enters" : "leaves";
      return {
        text: `${j ? `${names.journey?.(j) ?? j}: ` : ""}A record ${verb} ${stage ? stage : "a stage"}`,
        ok: true,
      };
    }
    default:
      return { text: "Starts a run", ok: true };
  }
}

export { cronSummary };

const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
export interface RefPick {
  value: string;
  label: string;
}

/** Record types, forms and Journeys a trigger can be narrowed to, as value and name. */
export function refPicks(kind: "types" | "forms" | "journeys", out: unknown): RefPick[] {
  const key = kind === "types" ? "types" : kind;
  const rows = rec(out) && Array.isArray(out[key]) ? out[key] : [];
  const picks: RefPick[] = [];
  for (const raw of rows) {
    if (!rec(raw)) continue;
    const value = kind === "types" ? text(raw["key"]) : kind === "forms" ? text(raw["formId"]) : text(raw["id"]);
    const label = kind === "types" ? text(raw["title"]) : text(raw["name"]);
    if (value !== "") picks.push({ value, label: label || value });
  }
  return picks;
}
