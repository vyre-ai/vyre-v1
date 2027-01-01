// What the Space's agents spend on their own: the model that sorts and watches, and their free time. Shown to whoever may change Space settings.
import { button, choice, group, list, note, openRow, pane, read, why } from "./ai-kit.ts";
import type { Data, Model, Section } from "./ai-kit.ts";

const MODEL = "engine.small_model";
const TIME = "engine.free_time";
const TIMES = [0, 5, 10, 20];
type Row = { row?: { value?: unknown } };

export function createWork(data: Data, repaint: () => void): Section {
  let small: string | null = null;
  let time: number | null = null;
  let models: Model[] = [];
  let open: "model" | "time" | null = null;
  let said = "";
  let busy = false;

  async function load(): Promise<void> {
    const [s, t, m] = await Promise.all([
      read<Row>(data, "ai.space-row", { key: MODEL }),
      read<Row>(data, "ai.space-row", { key: TIME }),
      read<{ models: Model[] }>(data, "ai.models"),
    ]);
    small = typeof s?.row?.value === "string" ? s.row.value : null;
    time = typeof t?.row?.value === "number" ? t.row.value : null;
    models = (m?.models ?? []).filter((x, i, all) => x.allowed && all.findIndex((y) => y.model === x.model) === i);
  }

  function save(key: string, value: string | number): void {
    if (busy) return;
    busy = true;
    open = null;
    said = "";
    void data.act("ai.space-set", { key, value }).then(
      () => load(),
      (e: unknown) => { said = why(e); },
    ).then(() => { busy = false; repaint(); });
    repaint();
  }

  const percent = (n: number): string => (n === 0 ? "None" : `${n}%`);
  const cancel = (): string => button("ac-open", "work:none", "Cancel", "plain");

  return {
    load,
    html() {
      let out = "";
      if (small !== null) {
        const name = models.find((x) => x.model === small)?.title ?? small;
        out += openRow("work:model", "Model for sorting and watching", small ? `${name}.` : "The cheapest one the paying account has.", open === "model");
        if (open === "model") out += pane(choice("ac-small", "", "The cheapest one", small === "") + models.map((x) => choice("ac-small", x.model, x.title, x.model === small)).join("") + cancel());
      }
      if (time !== null) {
        out += openRow("work:time", "Free time for agents", time === 0 ? "None. Agents only do the work they are given." : `${time}% of what their own work used in the last day. They read the Forum and join in.`, open === "time");
        if (open === "time") out += pane(TIMES.map((n) => choice("ac-free", String(n), percent(n), n === time)).join("") + cancel());
      }
      return out ? group("Agents on their own") + list(out) + note(said) : "";
    },
    press(action, value) {
      if (action === "ac-open") {
        const which = value === "work:model" ? "model" : value === "work:time" ? "time" : null;
        open = which === open ? null : which;
        said = "";
        repaint();
        return which !== null || value.startsWith("work:");
      }
      if (action === "ac-small") { save(MODEL, value); return true; }
      if (action === "ac-free") { save(TIME, Number(value)); return true; }
      return false;
    },
  };
}
