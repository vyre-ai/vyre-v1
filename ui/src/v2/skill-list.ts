// The skills "/" offers in a message box: those of the agent that answers there, read as the person typing, so the server leaves out what is closed to them.
// Names and descriptions are outside text: at-list sets them as textContent only.
import type { SlashAction } from "./at-list.ts";
import type { LiveMap } from "./provider/types.ts";

type Row = { name?: unknown; description?: unknown; system?: unknown; enabled?: unknown; shadowedBy?: unknown; broken?: unknown };

/** The rows of skills.list a person picks from. Vyre's own system skills are always at work and are not picked; one that loses its name to another, or cannot be read, is never used. */
export function skillActions(answer: unknown): SlashAction[] {
  const rows = (answer as { skills?: unknown } | null)?.skills;
  return (Array.isArray(rows) ? (rows as Row[]) : []).flatMap((r) =>
    typeof r.name === "string" && r.name !== "" && !r.system && r.enabled !== false && r.shadowedBy === undefined && r.broken === undefined
      ? [{ name: `/${r.name}`, hint: typeof r.description === "string" ? r.description.replace(/\s+/g, " ").trim() : "", insert: `/${r.name} `, group: "Skills" }]
      : [],
  );
}

/** For a surface's live map: { agentId } in, the rows out. */
export const skillsMap: LiveMap = { cap: "skills.list", input: (i) => ({ agentId: (i as { agentId: string }).agentId }), out: skillActions };

export interface SkillsOf {
  /** names the box: what was read for another one is never shown in this one */
  key: () => string;
  /** who answers in this box; "" is nobody */
  agent: () => Promise<string>;
  read: (agentId: string) => Promise<unknown>;
}

/** Read again each time the list is asked for, so a new skill is there; `changed` is called if the read brings other rows. */
export function skillList(of: SkillsOf): (changed?: () => void) => readonly SlashAction[] {
  let had: { key: string; rows: SlashAction[] } = { key: "", rows: [] };
  let reading = "";
  let waiting: (() => void) | undefined;
  return (changed) => {
    waiting = changed;
    const key = of.key();
    const mark = `:${key}`;
    if (reading !== mark) {
      reading = mark;
      void of.agent().then(async (agentId) => (agentId ? ((await of.read(agentId)) as SlashAction[] | null) ?? [] : [])).then(
        (rows) => {
          if (reading === mark) reading = "";
          const next = { key, rows };
          if (key !== of.key() || JSON.stringify(next) === JSON.stringify(had)) return;
          had = next;
          waiting?.();
        },
        // no list: the box stays a box, and the next "/" asks again
        () => void (reading === mark && (reading = "")),
      );
    }
    return had.key === key ? had.rows : [];
  };
}
