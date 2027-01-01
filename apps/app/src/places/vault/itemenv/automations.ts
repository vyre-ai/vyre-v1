// Add to Automations, as data in and data out: which items offer it, the one opening message (an app name and a handle, never a value), and why it cannot start yet.
import { isCompanyKey } from "../../../../../../lib/company-keys.ts";
import type { ItemKind } from "../layout/model.ts";
import type { Gate } from "../../../../../../lib/connector-build.ts";

export { ALLOW_BUILD_LINE, appNameOf, BUILD_CONNECTOR_OPENING, builderGateFor, connectorOpening, GATE_TEXT, gateFor, readyToBuild } from "../../../../../../lib/connector-build.ts";
export type { AiAccount, BuilderStatus, Gate } from "../../../../../../lib/connector-build.ts";

/** A key, an env block, a login or a loose item can become a connector. A card, a note, a code, an SSH key and an AI account cannot. */
const OFFERS: ReadonlySet<ItemKind> = new Set<ItemKind>(["api_key", "env", "login", "other"]);
export const offersAutomations = (kind: ItemKind): boolean => OFFERS.has(kind);

/**
 * Does this item offer Add to Automations and Sync to Records? Only when an assistant can finish them: the kind can be an app, it is not an AI account's key, it is not a company key (for the server alone;
 * no assistant may use it), and the assistant is not known to be above-cleared out of it (`reaches` false).
 */
export function setupOffered(a: { kind: ItemKind; handle: string; aiKey: boolean | null; reaches?: boolean }): boolean {
  return offersAutomations(a.kind) && a.aiKey === false && !isCompanyKey(a.handle) && a.reaches !== false;
}

export interface UsedBy {
  automationId: string;
  name: string;
  status: string;
  steps: { nodeId: string; title: string; blocked?: string }[];
}

/** The reply of automations.vault_usage for one item, as the rows to draw. Anything else is no rows. */
export function usedByOf(out: unknown): UsedBy[] {
  const uses = (out as { uses?: unknown } | null)?.uses;
  if (!Array.isArray(uses)) return [];
  const rows: UsedBy[] = [];
  for (const u of uses) {
    const list = (u as { automations?: unknown } | null)?.automations;
    if (!Array.isArray(list)) continue;
    for (const a of list) {
      const r = a as Record<string, unknown> | null;
      if (!r || typeof r["automationId"] !== "string" || typeof r["name"] !== "string") continue;
      const steps = Array.isArray(r["steps"])
        ? (r["steps"] as unknown[]).flatMap((x) => {
            const st = x as Record<string, unknown> | null;
            return st && typeof st["nodeId"] === "string" && typeof st["title"] === "string"
              ? [
                  {
                    nodeId: st["nodeId"],
                    title: st["title"],
                    ...(typeof st["blocked"] === "string" ? { blocked: st["blocked"] } : {}),
                  },
                ]
              : [];
          })
        : [];
      rows.push({
        automationId: r["automationId"],
        name: r["name"],
        status: typeof r["status"] === "string" ? r["status"] : "draft",
        steps,
      });
    }
  }
  return rows;
}

export const stepsLine = (n: number): string => (n === 1 ? "1 step" : `${n} steps`);

/** How many Automations the person cannot open also use the item (vault_usage gives a count for one item they can see, never names). */
export function hiddenOf(out: unknown): number {
  const uses = (out as { uses?: unknown } | null)?.uses;
  if (!Array.isArray(uses)) return 0;
  return uses.reduce((n: number, u) => {
    const h = (u as { hidden?: unknown } | null)?.hidden;
    return n + (typeof h === "number" && h > 0 ? h : 0);
  }, 0);
}

/** The Trash confirm: who stops working, named where the person can open them and counted where they cannot. */
export function trashLine(item: { name: string; handle: string }, names: readonly string[], hidden: number): string {
  const n = names.length + hidden;
  if (n === 0)
    return `Move ${item.name} to Trash? Agents and Automations that ask for ${item.handle} lose it until you bring it back.`;
  const shown = names.slice(0, 3);
  const parts = [
    ...shown,
    ...(names.length > shown.length ? [`${names.length - shown.length} more`] : []),
    ...(hidden > 0 ? [`${hidden} you cannot open`] : []),
  ];
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]!;
  return `Move ${item.name} to Trash? ${n === 1 ? "1 automation uses" : `${n} automations use`} this key: ${list}. ${n === 1 ? "It" : "They"} will fail until it is restored or replaced. Agents that ask for ${item.handle} lose it too.`;
}

/** The short note a Used in row shows when one of its steps may no longer send the key to its host ("Not allowed to go to api.example.com"). */
export function blockedNote(u: UsedBy): string | undefined {
  const b = u.steps.find((s) => s.blocked)?.blocked;
  const host = b ? /go to (\S+?)\.(?:\s|$)/.exec(b)?.[1] : undefined;
  return b ? (host ? `Not allowed to go to ${host}` : "A step may no longer use this key") : undefined;
}
