// The composer's model menu and its live lists (engine.models.list, modules/engine/live-models.ts). Opening the menu asks with `refresh`: the answer is the saved list, at once, and the server
// asks each subscription engine (Codex, Claude Code, Grok) for its list behind it. When a refresh is running the menu asks once more with `wait` and swaps in the fresh list, so a model the
// vendor just added shows up as its own row, named the way the vendor names it. The menu never waits on that second answer, and says how fresh the list is in one quiet line.

import { useEffect, useRef, useState } from "react";

/** A row of engine.models.list as the menu reads it. */
export interface ListedModel {
  model: string;
  title: string;
  contextTokens?: number;
  allowed: boolean;
  reason?: string;
  resetsAt?: number;
  alias?: string;
  isDefault?: boolean;
  efforts?: string[];
  defaultEffort?: string;
}
export interface Listed {
  source: "live" | "saved" | "shipped";
  updatedAt?: number;
  refreshing: boolean;
  failed: boolean;
}
export interface ModelsOut {
  models?: ListedModel[];
  listed?: Listed;
}

/** A row of the panel (ui/src/Composer/ModelPanel.tsx PanelModel, plus what it does not draw yet). */
export interface MenuModel {
  id: string;
  title: string;
  note?: string;
  window?: number;
  allowed?: boolean;
  reason?: string;
  alias?: string;
  efforts?: readonly string[];
}

/** "Out of usage until 3:40 PM": a model the provider refused for its usage limit, with when it comes back when the provider said (a later day names the day). */
export function outOfUsage(resetsAt: number | undefined, now = Date.now()): string {
  if (resetsAt === undefined || !Number.isFinite(resetsAt) || resetsAt <= now) return "Out of usage for now";
  const at = new Date(resetsAt);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return new Date(now).toDateString() === at.toDateString()
    ? `Out of usage until ${time}`
    : `Out of usage until ${at.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

/** Why a model is greyed, in the panel's words. */
export function modelReason(m: { reason?: string; resetsAt?: number }, now = Date.now()): string | undefined {
  if (!m.reason) return undefined;
  if (m.reason === "not_connected") return "Not connected";
  if (m.reason === "checking") return "Checking...";
  if (m.reason === "not_checked") return "Not checked";
  if (m.reason === "slow") return "Slow";
  if (m.reason === "usage_limit") return outOfUsage(m.resetsAt, now);
  return "Not allowed here";
}

/** The names the provider gave models, as the menu listed them: the composer chip and the strip read the same name (owner, 6 Nov: "GLM 5" everywhere, never "Glm 5"). */
const listedTitles = new Map<string, string>();
export const listedTitle = (model: string): string | undefined => listedTitles.get(model);

/** The panel's rows: the vendor's name for each model, the vendor's default marked Default (as Auto is marked "Picks per message"), a greyed row with its reason. */
export function menuModels(out: ModelsOut | undefined, now = Date.now()): MenuModel[] {
  for (const m of out?.models ?? []) if (m.title) listedTitles.set(m.model, m.title);
  return (out?.models ?? []).map((m) => {
    const why = modelReason(m, now);
    // a model still being checked, or not checked, can be picked: the turn says what is wrong if it truly cannot run
    const soft = m.allowed !== false && (m.reason === "checking" || m.reason === "not_checked" || m.reason === "slow");
    const note = soft ? why : m.model === "auto" ? "Picks per message" : m.isDefault ? "Default" : undefined;
    return {
      id: m.model,
      title: m.title,
      ...(m.contextTokens ? { window: m.contextTokens } : {}),
      allowed: m.allowed,
      ...(why && !soft ? { reason: why } : {}),
      ...(note ? { note } : {}),
      ...(m.alias ? { alias: m.alias } : {}),
      ...(m.efforts ? { efforts: m.efforts } : {}),
    };
  });
}

/** The row a saved pick is: its id, or the row its alias resolves to today (a pick of "opus" is the current Opus). */
export function pickedRow(
  models: readonly { id: string; alias?: string }[] | null,
  pick: string | null,
): string | null {
  if (!pick || !models) return pick;
  if (models.some((m) => m.id === pick)) return pick;
  return models.find((m) => m.alias === pick)?.id ?? pick;
}

/** The menu's quiet line: "Updated just now" right after a list came back, "Couldn't refresh, showing saved list" when the vendor did not answer, nothing otherwise. */
export function listedLine(l: Listed | undefined): string | undefined {
  if (!l || l.refreshing) return undefined;
  if (l.failed) return "Couldn't refresh, showing saved list";
  return l.source === "live" ? "Updated just now" : undefined;
}

type Call = (cap: string, input: unknown) => unknown;

/**
 * Whether the pick a chat starts with cannot run here: the list marks it not allowed (no sign-in reaches it, the policy forbids it, the usage is out), or a live list leaves it out.
 * A saved or shipped list that lacks the model says nothing, because those lists are not complete. No pick, or a pick of "auto", is never unavailable.
 */
export function pickUnavailable(out: ModelsOut | undefined, pick: string | null | undefined): boolean {
  if (!pick || pick === "auto" || !out?.models) return false;
  const row = out.models.find((m) => m.model === pick || m.alias === pick);
  if (row) return row.allowed === false;
  return out.listed?.source === "live" && out.models.length > 0;
}

/**
 * Read the menu's list: `show` gets the saved list at once, then the fresh one when a refresh was running. `alive` false (the menu closed, the account changed) drops what comes after.
 * A failed first call shows an empty list; a failed second call keeps the first.
 */
export async function loadMenuModels(
  call: Call,
  input: Record<string, unknown>,
  show: (models: MenuModel[], line: string | undefined, failed?: boolean) => void,
  alive: () => boolean,
  now: () => number = Date.now,
): Promise<void> {
  let first: ModelsOut | undefined;
  try {
    first = (await Promise.resolve(call("engine.models.list", { ...input, refresh: true }))) as ModelsOut | undefined;
  } catch {
    if (alive()) show([], undefined, true);
    return;
  }
  if (!alive()) return;
  show(menuModels(first, now()), listedLine(first?.listed));
  if (first?.listed?.refreshing !== true) return;
  try {
    const second = (await Promise.resolve(call("engine.models.list", { ...input, wait: true }))) as
      | ModelsOut
      | undefined;
    // a refresh still running after the wait says nothing yet; the next opening shows it
    if (alive() && second?.models) show(menuModels(second, now()), listedLine(second.listed));
  } catch {
    /* the saved list stays */
  }
}

export interface PickModels {
  /** The engine's rows, with signed-out providers left out. */
  rows: readonly MenuModel[];
  /** True once the first answer came back, so a saved id missing from rows is one the engine no longer has. */
  loaded: boolean;
}

/**
 * The engine's one model list for a menu outside the composer (the Add agent view, the agent.toml Form): asked when active turns true, dropped when it turns false.
 * A provider that is not connected is left out: a signed-out engine is not a choice for a new agent or a saved file.
 */
export function usePickModels(call: Call, active: boolean): PickModels {
  const [state, setState] = useState<PickModels>({ rows: [], loaded: false });
  const latest = useRef(call);
  useEffect(() => {
    latest.current = call;
  });
  useEffect(() => {
    if (!active) {
      setState({ rows: [], loaded: false });
      return;
    }
    let alive = true;
    void loadMenuModels(
      (cap, input) => latest.current(cap, input),
      {},
      (rows, _line, failed) => {
        if (alive)
          setState({
            rows: rows.filter((m) => !(m.allowed === false && m.reason === "Not connected")),
            loaded: failed !== true,
          });
      },
      () => alive,
    );
    return () => {
      alive = false;
    };
  }, [active]);
  return state;
}
