// The bundle a report sends, built from what the rings hold (spec 5). Secrets are never captured; Restricted and sealed values are redacted by label.
// What the person previews in the sheet is this same object, so the preview cannot differ from what is sent.
import type { CapMap } from "../../../../../generated/types.ts";
import type { CapturedError, Snapshot } from "./ring.ts";
import { codeOnly, contextOnly } from "../../../../../lib/report-words.ts";

export type Bundle = CapMap["reports.submit"]["in"]["bundle"];
export type SubmitIn = CapMap["reports.submit"]["in"];
export type ReportContext = Bundle["context"];

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g,
  /\b(?:sk|pk|rk|xox[abprs]|ghp|gho|ghu|ghs|glpat|AKIA|AIza)[-_A-Za-z0-9]{12,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g,
  /\b(?:password|passwd|secret|token|api[_-]?key|authorization)\s*[:=]\s*\S+/gi,
  /\b[A-Fa-f0-9]{40,}\b/g,
];

export interface Scrubbed {
  text: string;
  removed: number;
}

/** Removes anything that looks like a credential from free text. Counted so the sheet can say how much was left out. */
export function scrubText(input: string): Scrubbed {
  let removed = 0;
  let text = input;
  for (const re of SECRET_PATTERNS) {
    text = text.replace(re, () => {
      removed += 1;
      return "[removed]";
    });
  }
  return { text, removed };
}

export interface Capture {
  context: ReportContext;
  snapshot: Snapshot;
  versions: Bundle["versions"];
  note?: string;
  screenshotFileId?: string;
  clientLogFileId?: string;
}

export interface Built {
  bundle: Bundle;
  redactions: number;
}

/** Builds the bundle. `traceIds` is at most the last 20. An error goes as its code and time only: its sentence can name a file or a person. */
export function buildBundle(c: Capture): Built {
  let redactions = 0;
  const errors = c.snapshot.errors.slice(-50).map(codeAndTime);
  const note = c.note?.trim() ? scrubText(c.note.trim().slice(0, 500)) : null;
  if (note) redactions += note.removed;
  const bundle: Bundle = {
    context: contextOnly(c.context),
    traceIds: c.snapshot.traceIds.slice(-20),
    events: c.snapshot.events
      .slice(-50)
      .map((e) => ({ type: codeOnly(e.type, "event"), at: e.at, ...(e.traceId ? { traceId: e.traceId } : {}) })),
    versions: { ...c.versions },
    ...(c.screenshotFileId ? { screenshotFileId: c.screenshotFileId } : {}),
    ...(errors.length ? { errors } : {}),
    ...(c.clientLogFileId ? { clientLogFileId: c.clientLogFileId } : {}),
    ...(note && note.text ? { note: note.text } : {}),
  };
  return { bundle, redactions };
}

const codeAndTime = (e: CapturedError): NonNullable<Bundle["errors"]>[number] => ({
  code: codeOnly(e.code, "error"),
  message: "",
  at: e.at,
  ...(e.traceId ? { traceId: e.traceId } : {}),
});
