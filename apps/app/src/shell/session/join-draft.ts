// What a person has typed while joining, kept for this window only so a reload does not start them over.
// Never the password, its second copy, the recovery code or a key: the person types the password again.
import type { FlowState } from "../../join/logic.ts";

interface Tab { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
const tab = (): Tab | undefined => (globalThis as { sessionStorage?: Tab }).sessionStorage;
const keyOf = (invite: string): string => `vyre.join.${invite}`;
const text = (v: unknown): string => (typeof v === "string" ? v : "");

export const forgetDraft = (invite: string): void => void tab()?.removeItem(keyOf(invite));

export function keepDraft(invite: string, s: FlowState): void {
  if (s.stage === "done") return forgetDraft(invite);
  if (s.stage !== "steps" && s.stage !== "run") return;
  const step = s.stage === "run" || s.step > 1 ? 1 : s.step;
  tab()?.setItem(keyOf(invite), JSON.stringify({ step, first: s.first, last: s.last, user: s.user }));
}

/** Where to put the person back: nothing when nothing was kept. */
export function joinDraft(invite: string): Partial<FlowState> {
  let d: unknown;
  try {
    d = JSON.parse(tab()?.getItem(keyOf(invite)) ?? "null");
  } catch {
    forgetDraft(invite);
    return {};
  }
  if (!d || typeof d !== "object") return {};
  const v = d as Record<string, unknown>;
  return { stage: "steps", step: v["step"] === 1 ? 1 : 0, first: text(v["first"]), last: text(v["last"]), user: text(v["user"]) };
}
