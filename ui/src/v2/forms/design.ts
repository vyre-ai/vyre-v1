// How a published form looks and behaves: colours, what it says, and which questions show when. Saved with forms.update and forms.design_set.
import { esc } from "../esc.ts";
import { pickHtml } from "../pick.ts";
import { heldTask } from "./model.ts";
import type { FormOne, Question } from "./queries.ts";
import { WAITING } from "./share.ts";
import type { Note } from "./views.ts";

type Rec = Record<string, unknown>;
type Action = "show" | "hide" | "require";
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

interface Draft {
  theme: Rec;
  consent: string;
  captcha: boolean;
  thanks: string;
  rules: Rec[];
}

const OPS: [string, string][] = [["eq", "is"], ["ne", "is not"], ["contains", "contains"], ["empty", "is empty"], ["not_empty", "has an answer"], ["gt", "is more than"], ["lt", "is less than"]];
const ACTIONS: [Action, string][] = [["show", "show"], ["hide", "hide"], ["require", "require"]];
const NO_VALUE = new Set(["empty", "not_empty"]);
const COLOURS: [string, string, string][] = [["accent", "Button colour", "#5B5BD6"], ["background", "Background colour", "#ffffff"], ["text", "Text colour", "#1a1a1c"]];
const CHOICES: [string, string, [string, string][]][] = [
  ["font", "Font", [["", "The device's own"], ["Inter, sans-serif", "Inter"], ["Arial, sans-serif", "Arial"], ["Georgia, serif", "Georgia"]]],
  ["radius", "Corners", [["", "Usual"], ["0px", "Square"], ["4px", "Slightly round"], ["10px", "Round"], ["16px", "Very round"]]],
  ["maxWidth", "Width", [["", "Usual"], ["480px", "Narrow"], ["640px", "Medium"], ["760px", "Wide"]]],
];

const draftOf = (one: FormOne): Draft => {
  const logic = one.logic as Rec | null | undefined;
  return {
    theme: { ...(one.theme ?? {}) },
    consent: one.settings?.consentText ?? "",
    captcha: one.settings?.captcha === true,
    thanks: one.settings?.thankYou?.text ?? "",
    rules: isRec(logic) && Array.isArray(logic["rules"]) ? (logic["rules"] as unknown[]).filter(isRec).map((r) => ({ ...r })) : [],
  };
};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const actionOf = (r: Rec): Action => (Array.isArray(r["show"]) && r["show"].length ? "show" : Array.isArray(r["hide"]) && r["hide"].length ? "hide" : "require");
const targetOf = (r: Rec): string => String((r[actionOf(r)] as unknown[] | undefined)?.[0] ?? "");
/** One question, one test: what these boxes can change. Anything else is kept as it is. */
const simple = (r: Rec): boolean => isRec(r["when"]) && typeof r["when"]["field"] === "string" && !("all" in r["when"]) && !("any" in r["when"]) && !("not" in r["when"]) && OPS.some(([k]) => k === (r["when"] as Rec)["op"]);

const select = (key: string, label: string, value: string, options: readonly (readonly [string, string])[]): string => {
  const list = options.some(([k]) => k === value) ? options : [...options, [value, value] as const];
  return pickHtml({ key: `d:${key}`, label, value, options: list, attrs: `data-a="d:${esc(key)}"` });
};
const text = (key: string, label: string, value: string, hint = ""): string =>
  `<label class="fm-l" for="fm-${key}">${label}</label><input class="fm-in" id="fm-${key}" data-in="d:${key}" data-a="d:${key}" autocomplete="off" placeholder="${esc(hint)}" value="${esc(value)}">`;
/** The hex box with a square of that colour beside it; pressing the square chooses. Empty shows the usual colour. */
const colour = (key: string, label: string, value: string, usual: string): string =>
  `<label class="fm-l" for="fm-${key}">${label}</label><span class="fm-colour"><input type="color" data-in="d:${key}" data-a="c:${key}" data-usual="${usual}" aria-label="Choose ${label.toLowerCase()}" value="${esc(/^#[0-9a-f]{6}$/i.test(value) ? value : usual)}"><input class="fm-in" id="fm-${key}" data-in="d:${key}" data-a="d:${key}" autocomplete="off" placeholder="${usual}" value="${esc(value)}"></span>`;
/** The square and the box show one colour. Neither is redrawn: that would shut the chooser. */
const pair = (box: HTMLInputElement): void => {
  if (!box.parentElement?.classList.contains("fm-colour")) return;
  const other = box.parentElement.querySelector<HTMLInputElement>(box.type === "color" ? ".fm-in" : "[type=color]")!;
  if (box.type === "color") other.value = box.value;
  else if (/^#[0-9a-f]{6}$/i.test(box.value)) other.value = box.value;
  else if (!box.value) other.value = other.dataset["usual"] ?? other.value;
};
const area = (key: string, label: string, value: string): string =>
  `<label class="fm-l" for="fm-${key}">${label}</label><textarea class="fm-in" id="fm-${key}" data-in="d:${key}" data-a="d:${key}" rows="3" maxlength="5000">${esc(value)}</textarea>`;

export function designer(): Designer {
  let from: FormOne | null = null;
  let was: Draft | null = null;
  let now: Draft | null = null;

  const ruleHtml = (r: Rec, i: number, asked: readonly Question[]): string => {
    const remove = `<button class="fm-w" data-a="droprule" data-id="${i}">Remove rule ${i + 1}</button>`;
    if (!simple(r)) return `<li class="fm-rule"><p class="fm-q">Rule ${i + 1} has several conditions. It is kept as it is.</p>${remove}</li>`;
    const when = r["when"] as Rec;
    const opts = asked.map((q) => [q.key, q.title] as const);
    const op = String(when["op"]);
    return (
      `<li class="fm-rule"><span class="fm-q">When</span>${select(`r:${i}:field`, `Rule ${i + 1}: question`, String(when["field"]), opts)}${select(`r:${i}:op`, `Rule ${i + 1}: test`, op, OPS)}` +
      (NO_VALUE.has(op) ? "" : `<input class="fm-in" data-in="d:r:${i}:value" data-a="d:r:${i}:value" aria-label="Rule ${i + 1}: answer" autocomplete="off" value="${esc(String(when["value"] ?? ""))}">`) +
      `<span class="fm-q">then</span>${select(`r:${i}:then`, `Rule ${i + 1}: do`, actionOf(r), ACTIONS)}${select(`r:${i}:target`, `Rule ${i + 1}: which question`, targetOf(r), opts)}${remove}</li>`
    );
  };

  return {
    load(one) {
      from = one;
      was = draftOf(one);
      now = draftOf(one);
    },
    clear() {
      from = was = now = null;
    },
    dirty: () => !same(was, now),
    html(asked) {
      const d = now;
      if (!d) return "";
      const theme = (k: string): string => String(d.theme[k] ?? "");
      const rules = d.rules.length ? `<ul class="fm-rules">${d.rules.map((r, i) => ruleHtml(r, i, asked)).join("")}</ul>` : "";
      return (
        `<h2>Look</h2>${COLOURS.map(([k, label, usual]) => colour(k, label, theme(k), usual)).join("")}` +
        CHOICES.map(([k, label, options]) => `<span class="fm-l">${label}</span>${select(k, label, theme(k), options)}`).join("") +
        text("cover", "Picture at the top (web address)", theme("cover"), "https://") +
        (asked.length > 1 || rules ? `<h2>Rules</h2><p class="fm-q">Show, hide or require a question, depending on an answer.</p>${rules}${asked.length > 1 ? '<button class="fm-w" data-a="addrule">Add a rule</button>' : ""}` : "") +
        `<h2>Sending</h2>${area("consent", "What people agree to when they send", d.consent)}${area("thanks", "What they see after sending", d.thanks)}` +
        `<span class="fm-l">Check that a person is sending</span>${select("captcha", "Check that a person is sending", d.captcha ? "on" : "off", [["on", "Yes"], ["off", "No"]])}`
      );
    },
    input(key, value, box) {
      const d = now;
      if (box) pair(box);
      if (!d) return false;
      if (key === "consent") d.consent = value;
      else if (key === "thanks") d.thanks = value;
      else if (key === "captcha") d.captcha = value === "on";
      else if (key.startsWith("r:")) {
        const [, at, part] = key.split(":");
        const i = Number(at);
        const r = d.rules[i];
        if (!r) return false;
        if (part === "then" || part === "target") {
          const { show: _s, hide: _h, require: _r, ...rest } = r;
          const action = part === "then" ? (value as Action) : actionOf(r);
          const targets = (r[actionOf(r)] as string[] | undefined) ?? [];
          d.rules[i] = { ...rest, [action]: part === "target" ? [value, ...targets.slice(1)] : targets };
        } else d.rules[i] = { ...r, when: { ...(r["when"] as Rec), [part!]: value } };
        return part !== "value";
      } else {
        if (value) d.theme[key] = value;
        else delete d.theme[key];
      }
      return false;
    },
    addRule(asked) {
      if (now && asked.length > 1) now.rules.push({ when: { field: asked[0]!.key, op: "eq", value: "" }, show: [asked.at(-1)!.key] });
    },
    dropRule(i) {
      now?.rules.splice(i, 1);
    },
    async save(formId, act) {
      const a = was, b = now;
      if (!a || !b) return [];
      const said: Note[] = [];
      const send = async (cap: string, input: Rec, what: string): Promise<void> => {
        const task = heldTask(await act(cap, { formId, ...input }));
        if (task) said.push({ text: `${what} ${WAITING}`, task });
      };
      const settings: Rec = { ...(a.consent === b.consent ? {} : { consentText: b.consent }), ...(a.captcha === b.captcha ? {} : { captcha: b.captcha }) };
      if (Object.keys(settings).length) await send("forms.update", settings, "The change to sending");
      const design: Rec = {
        ...(same(a.theme, b.theme) ? {} : { theme: b.theme }),
        ...(same(a.rules, b.rules) ? {} : { logic: { ...(isRec(from?.logic) ? from.logic : {}), rules: b.rules } }),
        ...(a.thanks === b.thanks ? {} : { thankYou: { ...(from?.settings?.thankYou ?? {}), text: b.thanks } }),
      };
      if (Object.keys(design).length) await send("forms.design_set", design, "The change to the design");
      return said;
    },
  };
}

export interface Designer {
  load(one: FormOne): void;
  clear(): void;
  dirty(): boolean;
  /** `asked`: the questions the form asks now, which is what a rule can name */
  html(asked: readonly Question[]): string;
  /** true when the screen must be drawn again (what else is shown depends on it) */
  input(key: string, value: string, box?: HTMLInputElement): boolean;
  addRule(asked: readonly Question[]): void;
  dropRule(at: number): void;
  save(formId: string, act: (cap: string, input: unknown) => Promise<unknown>): Promise<Note[]>;
}
