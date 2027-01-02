// One button for the AI: two sliders and the model's name. Its menu is the AI accounts this person can use here, each with its models inside.
import { BRAND_MARKS } from "../brand-marks.ts";
import { companyOf, pickerKey, pickerView } from "../model-picker.ts";
import { recentModels } from "../recent-models.ts";
import { fullBlock, nearlyFull } from "./full.ts";
import { RUNS, runsGroup } from "./runs-on.ts";
import type { Composer } from "./queries.ts";
import { icon } from "./view.ts";
import type { RoomState } from "./view.ts";
import { h } from "./vnode.ts";
import { chosenEffort, effortWord, levelsOf } from "./effort.ts";
import type { VNode } from "./vnode.ts";

export type AiAccount = Composer["accounts"][number];
type Models = Composer["models"];

const MARK_OF: Record<string, keyof typeof BRAND_MARKS> = { anthropic: "claude", claude_code: "claude", claude: "claude", openai: "openai", codex: "openai" };

/** The company's own mark where we have it, else the first letter of the account. */
export function sign(driver: string, name: string): VNode {
  const mark = BRAND_MARKS[MARK_OF[driver] as keyof typeof BRAND_MARKS];
  if (!mark) return h("span", { cls: "ai-sign letter", attrs: { "aria-hidden": "true" } }, name.trim().charAt(0).toUpperCase());
  return h("svg", { svg: true, cls: "ai-sign", attrs: { viewBox: "0 0 24 24", fill: mark[1], "aria-hidden": "true" } }, h("path", { svg: true, attrs: { d: mark[0], "fill-rule": "evenodd" } }));
}

const inUse = (s: RoomState): AiAccount | undefined => s.composer?.accounts.find((a) => a.id === s.account);

export function aiButton(s: RoomState): VNode | null {
  const c = s.composer;
  // with no AI account yet the button stays: the computer is chosen in the same menu
  if (!c || (!c.models.length && !c.accounts.length && (s.guest || s.places?.thread !== s.view?.thread.id || !s.places?.read))) return null;
  const account = inUse(s);
  const model = c.models.find((m) => m.id === s.model);
  const words = model?.name ?? account?.name ?? "Model";
  const pct = nearlyFull(s);
  const full = pct === null ? "" : `${pct}% full`;
  const effort = chosenEffort(s.effort, model);
  const word = effort ? effortWord(effort) : "";
  // an account at its limit says so, and until when, before anything is sent
  const used = s.accountUsed && s.accountUsed.account === s.account ? s.accountUsed : null;
  const limit = used && used.pct >= 100 ? (used.resetsAt ? "Full until " + resetWhen(used.resetsAt, s.now ?? 0) : "Full") : "";
  const lowerLimit = limit ? limit.charAt(0).toLowerCase() + limit.slice(1) : "";
  const label = ["Model: " + words, account ? account.name + " " + account.sub : "", word ? word + " effort" : "", lowerLimit, full ? "this chat is " + full : ""].filter(Boolean).join(", ");
  return h(
    "button",
    { cls: "ai-btn" + (s.pop === "ai" ? " on" : ""), act: "pop", data: { kind: "ai" }, attrs: { type: "button", "aria-label": label, title: label, "aria-haspopup": "menu", "aria-expanded": String(s.pop === "ai") } },
    icon("tune"),
    h("span", { cls: "ai-name" }, words),
    word ? h("span", { cls: "ai-effort" }, word) : null,
    limit ? h("span", { cls: "ai-full" }, limit) : null,
    full ? h("span", { cls: "ai-full" }, full) : null,
  );
}

export const resetWhen = (at: number, now: number): string =>
  new Date(at).toLocaleString("en-US", { ...(at - now > 20 * 3_600_000 ? { weekday: "short" as const } : {}), hour: "numeric", minute: "2-digit" });

/** What the account says about itself: how much of its limit is used, or why it cannot run. */
export function accountWords(s: RoomState, a: AiAccount): string {
  if (a.code === "expired") return "Signed out";
  if (a.code === "failed") return "Not working";
  const used = s.ai?.used[a.id] ?? (s.accountUsed && s.accountUsed.account === a.id ? s.accountUsed : undefined);
  if (used && used.pct >= 100) return used.resetsAt ? "Full until " + resetWhen(used.resetsAt, s.now ?? 0) : "Full";
  if (a.why) return a.why;
  if (!used) return "";
  return `${Math.round(used.pct)}% used`;
}

const modelsOf = (s: RoomState, id: string): Models | "failed" | undefined => (id === s.account && s.composer?.models.length ? s.composer.models : s.ai?.lists[id]);

/** How hard the chosen model should think in this chat, offered only where the model knows levels the engine runs. */
function effortBlock(s: RoomState, a: AiAccount): VNode | null {
  if (a.id !== s.account) return null;
  const model = s.composer?.models.find((m) => m.id === s.model);
  const levels = levelsOf(model);
  if (!levels.length) return null;
  const current = chosenEffort(s.effort, model);
  return h(
    "div",
    { cls: "v2-model-picker ai-effort", attrs: { role: "group", "aria-label": "How hard it should think" } },
    h("p", { cls: "mp-head" }, "How hard it should think"),
    levels.map((e) =>
      h("button", { cls: "opt", act: "choose-effort", data: { effort: e }, attrs: { type: "button", role: "menuitemradio", "aria-checked": String(e === current) } }, effortWord(e), e === current ? icon("check") : null),
    ),
  );
}

function inside(s: RoomState, a: AiAccount): VNode {
  const models = modelsOf(s, a.id);
  if (models === "failed") return h("div", { cls: "ai-models" }, h("p", { cls: "ai-note", attrs: { role: "status" } }, "Could not read the models."), h("button", { cls: "opt", act: "ai-again", data: { id: a.id }, attrs: { type: "button", role: "menuitem" } }, "Try again"));
  if (!models) return h("div", { cls: "ai-models" }, h("p", { cls: "ai-note", attrs: { role: "status" } }, "Looking\u2026"));
  if (!models.length) return h("div", { cls: "ai-models" }, h("p", { cls: "ai-note" }, "This account has no models here."));
  const current = a.id === s.account ? s.model : "";
  const list = pickerView(
    { models, current, recent: recentModels(), find: s.picker?.find ?? "", all: s.picker?.all ?? false },
    { findId: "rm-find", menu: true, pick: (id) => ({ act: "choose", data: { kind: "ai", id, account: a.id } }), all: { act: "allmodels" }, allWord: "More" },
  );
  return h("div", { cls: "ai-models" }, list, effortBlock(s, a));
}

function row(s: RoomState, a: AiAccount, open: boolean, only: boolean): VNode {
  const words = accountWords(s, a);
  const stopped = a.code === "expired" || a.code === "failed";
  const head = [
    sign(a.driver ?? a.provider ?? "", a.name),
    h("span", { cls: "ai-who" }, h("b", null, a.name), h("span", null, a.sub)),
    words ? h("span", { cls: "ai-used" }, words) : null,
  ];
  if (stopped)
    return h("div", { cls: "ai-acc", data: { key: a.id } }, h("div", { cls: "ai-head off" }, head, h("button", { cls: "ai-fix", act: "ai", data: { ...(a.providerId ? { at: a.providerId, go: a.code === "expired" ? "sign_in" : "replace_key" } : {}) }, attrs: { type: "button", role: "menuitem" } }, a.code === "expired" ? "Sign in" : "Check it")));
  return h(
    "div",
    { cls: "ai-acc" + (open ? " open" : ""), data: { key: a.id } },
    only ? h("div", { cls: "ai-head" }, head) : h("button", { cls: "ai-head", act: "ai-open", data: { id: a.id }, attrs: { type: "button", role: "menuitem", "aria-expanded": String(open) } }, head, icon("down")),
    open ? inside(s, a) : null,
  );
}

export function aiMenu(s: RoomState, wrote = ""): VNode {
  const accounts = s.composer?.accounts ?? [];
  const open = s.ai?.open ?? s.account;
  // no account list at all (a test or sample with models only): the models stand alone
  const rows = accounts.length
    ? accounts.map((a) => row(s, a, a.id === open, accounts.length === 1))
    : s.composer?.models.length && open !== RUNS ? [inside(s, { id: s.account, name: "", sub: "" })] : [];
  return h(
    "div",
    { cls: "rm-pop ai", attrs: { role: "menu", "aria-label": "Model and AI account" } },
    rows,
    runsGroup(s, wrote),
    h("button", { cls: "opt ai-add", act: "ai", attrs: { type: "button", role: "menuitem" } }, "Add an AI account"),
    fullBlock(s),
  );
}

/** The menu hangs above the message box, which grows with what is written: its height is the room really left under the top bar. */
export function fitMenu(root: Element): void {
  const pop = root.querySelector<HTMLElement>(".rm-pop.ai");
  if (!pop) return;
  const bar = root.ownerDocument.querySelector(".sg-top")?.getBoundingClientRect().bottom ?? 0;
  // its foot stays where it is whatever its height is, so this can be measured again without clearing first
  pop.style.maxHeight = `${Math.max(160, Math.min(480, pop.getBoundingClientRect().bottom - Math.max(0, bar) - 8))}px`;
}

/** The search field, else the model in use, else the first line. A touch screen is not given the field: its keyboard would cover the list. */
export function focusMenu(root: Element): void {
  const touch = root.ownerDocument.defaultView?.matchMedia?.("(pointer: coarse)").matches;
  const to = (touch ? null : root.querySelector<HTMLElement>(".rm-pop.ai input")) ?? root.querySelector<HTMLElement>('.rm-pop.ai [aria-checked="true"]') ?? root.querySelector<HTMLElement>(".rm-pop.ai button") ?? root.querySelector<HTMLElement>('.rm-marks [aria-checked="true"]');
  to?.focus({ preventScroll: true });
}

/** Keys pressed in the open menu, or on the button that opened it: up and down walk it, right opens an account, left closes it. */
export function menuPress(root: Element, e: KeyboardEvent): boolean {
  const pop = root.querySelector<HTMLElement>(".rm-pop.ai");
  const t = e.target instanceof HTMLElement ? e.target : null;
  if (!pop || !t || !(pop.contains(t) || t.getAttribute("data-kind") === "ai")) return false;
  const head = t.closest<HTMLElement>(".ai-acc")?.querySelector<HTMLElement>("button.ai-head");
  if (e.key === "ArrowRight" && t === head && head.getAttribute("aria-expanded") === "false") {
    head.click();
    return true;
  }
  if (e.key === "ArrowLeft" && head && head.getAttribute("aria-expanded") === "true" && t.tagName !== "INPUT") {
    head.focus();
    head.click();
    return true;
  }
  return pickerKey(pop, e);
}
