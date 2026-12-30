// The next step the server names on an error (ticket 736), read one way for every screen: as words at the end of the sentence, and as a button where a press can do it from anywhere.

export interface ServerStep {
  kind: string;
  label: string;
}

/** The two steps a press can do from any screen. Every other step is something the person does, so it stays words. */
export type PressKind = "report" | "open_settings";
export interface StepPress {
  kind: PressKind;
  label: string;
  /** the sentence without the button's own words */
  text: string;
}

const isStep = (v: unknown): v is ServerStep =>
  typeof v === "object" && v !== null && typeof (v as ServerStep).kind === "string" && typeof (v as ServerStep).label === "string" && (v as ServerStep).label.trim() !== "";

/** The steps on an error, or on what caused it. */
export function stepsOf(e: unknown): ServerStep[] {
  for (let x = e, i = 0; typeof x === "object" && x !== null && i < 3; x = (x as { cause?: unknown }).cause, i++) {
    const next = (x as { next?: unknown }).next;
    if (Array.isArray(next)) return next.filter(isStep);
  }
  return [];
}

/** A sentence that already tells the person to do this is not told twice. */
const SAID: Readonly<Record<string, RegExp>> = {
  retry: /\btry\b[^.]*\bagain\b|\bretry\b|\bpress \w+ again\b|\bsend (it )?again\b/i,
  wait: /\bwait\b|try again (later|in)\b/i,
  edit_input: /\b(check|change|choose|pick|enter|fix|reword|use a)\b/i,
  ask_access: /\bask\b[^.]*\b(access|admin|owner)\b/i,
  contact_admin: /\badmin\b/i,
  report: /\breport\b/i,
  open_settings: /\bsettings\b/i,
  reconnect: /\bsign in\b|\breconnect\b/i,
  switch_model: /\bmodel\b/i,
  use_backup_key: /\bbackup key\b/i,
};

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
const ended = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);
const listed = (labels: string[]): string => {
  const [first = "", ...rest] = labels;
  const all = [first, ...rest.map(lower)];
  return all.length < 3 ? all.join(", or ") : `${all.slice(0, -1).join(", ")}, or ${all[all.length - 1]}`;
};
const add = (sentence: string, steps: ServerStep[]): string => (steps.length ? `${ended(sentence)} ${ended(listed(steps.map((s) => s.label.trim())))}` : sentence);

/** What a sentence this piece finished offers a press for: a screen that only holds the line finds its button here. */
const presses = new Map<string, StepPress>();
const KEPT = 50;

/** The server puts one stock step on every error of a family, so some are wrong for the error in hand. These are never added: there may be nothing sent to change, and the reader may be the owner. */
const NEVER: ReadonlySet<string> = new Set(["edit_input", "ask_access", "contact_admin"]);

/** A wrong password or code is put right by typing it again: settings and signing in again do nothing for it. */
const WRONG_SECRET: ReadonlySet<string> = new Set(["auth.invalid_code", "auth.bad_credentials"]);
const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? (e as { cause?: { code?: unknown } } | null)?.cause?.code ?? "");

/** Another model only helps where the AI itself failed, not the line to the server or a connected app. */
const aiFailed = (said: string, e: unknown): boolean => {
  return codeOf(e).startsWith("provider.") && /\b(AI|Claude|Codex)\b/.test(said);
};

const fits = (s: ServerStep, said: string, e: unknown): boolean => !NEVER.has(s.kind) && (s.kind !== "switch_model" || aiFailed(said, e));

/** The sentence with the error's next step after it. */
export function withStep(sentence: string, e: unknown): string {
  const said = sentence.trim();
  if (!said || presses.has(said)) return said;
  const all = stepsOf(e).filter((s) => !(WRONG_SECRET.has(codeOf(e)) && (s.kind === "open_settings" || s.kind === "reconnect")));
  const steps = all.filter((s) => fits(s, said, e) && !said.toLowerCase().includes(s.label.trim().toLowerCase()) && !SAID[s.kind]?.test(said));
  const out = add(said, steps);
  // a sentence that already says it in words still gets the button: the words tell, the button does
  const press = all.find((s): s is ServerStep & { kind: PressKind } => s.kind === "report" || s.kind === "open_settings");
  if (press) {
    presses.set(out, { kind: press.kind, label: press.label, text: add(said, steps.filter((s) => s.kind !== press.kind)) });
    if (presses.size > KEPT) presses.delete(presses.keys().next().value as string);
  }
  return out;
}

export const pressIn = (sentence: string): StepPress | undefined => presses.get(sentence.trim());
