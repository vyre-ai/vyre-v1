// Settings, AI accounts: what each row and the headline say. Every number comes from an answer the server gave; one that is not known is left out.
import type { Dyn } from "./dyn.ts";
import { money } from "./overlay.ts";
import { makeSysLoad } from "./sys-sample.ts";
import { dayWord, deviceZone, partsIn } from "../../../../lib/zones.ts";

export interface RowFacts { sub: string; pct?: number; right?: string; runs: string[] }

/** The name the limits and the person's order know an account by. */
export const refOf = (x: Dyn): string => String(x?.handle || x?.itemId || "");

/** The person's own order first, then the rest as the server listed them. */
export function arrange(ids: string[], accts: Record<string, Dyn>, order: string[]): string[] {
  const at = (id: string): number => { const i = order.indexOf(refOf(accts[id])); return i < 0 ? order.length : i; };
  return [...ids].sort((a, b) => at(a) - at(b));
}

const resets = (at: unknown, now: number): string => {
  if (typeof at !== "number" || !Number.isFinite(at) || at <= now) return "";
  const z = deviceZone(), day = dayWord(at, now, z), p = partsIn(at, z);
  return `, resets ${day === "Today" ? `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}` : day === "Tomorrow" ? "tomorrow" : day}`;
};

const whole = (n: unknown): number | undefined => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : undefined);

export function rowFacts(x: Dyn, limits: Dyn, sample: boolean, id: string, now: number): RowFacts {
  if (sample) {
    const s = makeSysLoad().ACCTS[id];
    return s ? { sub: s.sub, pct: s.pct, right: s.right ?? `${s.pct}%`, runs: s.runs } : { sub: x.week, runs: [] };
  }
  const runs: string[] = x.uses || [];
  const spent = x.connection === "api_key" && typeof x.costCents === "number" ? money(x.costCents) : undefined;
  if (x.state && x.state !== "ok") return { sub: `${x.kind}. ${x.week}`, runs };
  const session = whole(limits?.session?.pct), week = whole(limits?.week?.pct);
  if (session !== undefined && (week === undefined || session > week)) return { sub: `${session}% of this session${resets(limits.session.resetsAt, now)}`, pct: session, right: `${session}%`, runs };
  if (week !== undefined) return { sub: `${week}% of the week${resets(limits.week.resetsAt, now)}`, pct: week, right: `${week}%`, runs };
  if (spent !== undefined && x.capCents > 0) return { sub: `${spent} of a ${money(x.capCents)} limit this month`, pct: whole((x.costCents / x.capCents) * 100)!, right: spent, runs };
  return { sub: x.week, ...(spent === undefined ? {} : { right: spent }), runs };
}

/** This week's share used on the account that is used first; null when nobody can say which that is, or what it has used. */
export function weekUsed(ai: Dyn, sample: boolean): number | null {
  const id = ai.order[0], x = id === undefined ? null : ai.accts[id];
  if (!x) return null;
  if (sample) { const m = /^(\d+)% this week$/.exec(x.week); return m ? Number(m[1]) : null; }
  if (!usedFirst(ai, sample) && ai.order.length > 1) return null;
  return whole(ai.live?.limits[refOf(x)]?.week?.pct) ?? null;
}

/** Only the person's own saved order says which account is used first. */
export function usedFirst(ai: Dyn, sample: boolean): boolean {
  if (sample) return true;
  const first = ai.accts[ai.order[0]], ref = refOf(first);
  return ref !== "" && ai.live?.order[0] === ref;
}

export function headline(ai: Dyn, sample: boolean): string {
  const n = ai.order.length, used = weekUsed(ai, sample);
  const count = n === 1 ? "1 account." : `${n} accounts.`;
  if (n > 1 && usedFirst(ai, sample)) return `${count} ${ai.accts[ai.order[0]].n} is used first${used === null ? "" : `; ${used}% of this week used`}.`;
  return used === null ? count : `${count} ${used}% of this week used.`;
}

/** The limits of each account and the person's order, asked once for each set of accounts. */
export function makeAiUsage(h: { get(name: string): Promise<unknown>; ai(): Dyn; redraw(): void }) {
  let asked = "";
  const soft = (name: string): Promise<Dyn> => h.get(name).catch((e: unknown) => ({ failed: e }));
  return {
    need(): void {
      const ids = Object.keys(h.ai().accts).sort().join();
      if (!ids || ids === asked) return;
      asked = ids;
      void Promise.all([soft("ai.mine"), soft("ai.defaults")]).then(([mine, defaults]: Dyn[]) => {
        const limits: Record<string, Dyn> = {};
        for (const a of Array.isArray(mine?.accounts) ? mine.accounts : []) if (a?.limits) limits[String(a.ref)] = a.limits;
        const read = !!defaults && !defaults.failed;
        h.ai().live = { limits, read, order: read && Array.isArray(defaults.accountOrder) ? defaults.accountOrder.map(String) : [] };
        h.redraw();
      });
    },
  };
}
