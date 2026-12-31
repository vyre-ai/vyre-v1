// A person's own AI settings: three switches the server offers them, and what they and their agents used this month.
import { flip, group, list, note, read, why } from "./ai-kit.ts";
import type { Data, Section } from "./ai-kit.ts";
import { esc } from "../esc.ts";

const PREFS = [
  { key: "engine.local_runs", label: "Run my private chats on this computer", teamOnly: true },
  { key: "chat.agent_tabs", label: "Let agents open and switch side tabs for me", teamOnly: false },
  { key: "notes.offers", label: "Offer to save useful things from chats as notes", teamOnly: false },
];

interface Used { key: string; title: string; totals: { turns: number; tokensIn: number; tokensOut: number; costMicros: number } }

export function createYours(data: Data, now: () => number, repaint: () => void): Section {
  let prefs: { key: string; value: unknown }[] = [];
  let team = false;
  let used: Used[] | null = null;
  let said = "";
  let busy = false;

  const loadPrefs = async (): Promise<void> => {
    prefs = (await read<{ rows: { key: string; value: unknown }[] }>(data, "ai.prefs", {}))?.rows ?? [];
  };

  async function load(): Promise<void> {
    const [space, me] = await Promise.all([read<{ kind?: string }>(data, "session.space"), read<{ id?: string }>(data, "session.me"), loadPrefs()]);
    team = space?.kind === "team";
    used = null;
    // only this person's own turns: someone who manages AI spend would otherwise be shown the whole Space
    if (!me?.id) return;
    const d = new Date(now());
    const from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    used = (await read<{ rows: Used[] }>(data, "ai.usage", { by: "model", personId: me.id, from }))?.rows ?? null;
  }

  return {
    load,
    html() {
      const rows = PREFS.filter((p) => (team || !p.teamOnly) && prefs.some((r) => r.key === p.key))
        .map((p) => flip("ac-pref", p.key, p.label, prefs.find((r) => r.key === p.key)!.value === true))
        .join("");
      let out = rows ? group("Your AI settings") + list(rows) + note(said) : "";
      if (used) {
        const items = used.map((r) => {
          const { turns: replies, tokensIn, tokensOut, costMicros } = r.totals;
          return `<div class="sy-addrow"><span class="sy-t"><b>${esc(r.title)}</b><span>${replies} replies, ${Math.round((tokensIn + tokensOut) / 1000)}k tokens</span></span><span>$${(costMicros / 1e6).toFixed(2)}</span></div>`;
        }).join("");
        out += group("You and your agents this month") + (items ? list(items) : note("Nothing used yet this month."));
      }
      return out;
    },
    press(action, value) {
      if (action !== "ac-pref") return false;
      const row = prefs.find((r) => r.key === value);
      if (!row || busy) return true;
      busy = true;
      said = "";
      void data.act("ai.pref-set", { key: value, value: row.value !== true }).then(
        () => loadPrefs(),
        (e: unknown) => { said = why(e); },
      ).then(() => { busy = false; repaint(); });
      return true;
    },
  };
}
