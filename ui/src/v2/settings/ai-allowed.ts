// Which AI may be used in the Space: all providers and models, or only the ones picked. An empty list in the rules means all.
import { button, choice, group, list, note, openRow, pane, read } from "./ai-kit.ts";
import type { Data, Model, Provider, Section } from "./ai-kit.ts";
import type { PolicyStore } from "./ai-policy.ts";
import { esc } from "../esc.ts";

type Which = "providers" | "models";
const KEY = { providers: "allowedProviders", models: "allowedModels" } as const;

export interface AllowedSection extends Section {
  /** The words typed into the model search. */
  type(value: string): void;
  typed(): string;
}

export function createAllowed(data: Data, policy: PolicyStore, repaint: () => void): AllowedSection {
  let providers: Provider[] = [];
  let models: Model[] = [];
  let open: Which | null = null;
  let only = false;
  let picked: string[] = [];
  let find = "";
  let said = "";
  let busy = false;

  async function load(): Promise<void> {
    const [p, m] = await Promise.all([read<{ providers: Provider[] }>(data, "ai.providers"), read<{ models: Model[] }>(data, "ai.models")]);
    providers = p?.providers ?? [];
    models = m?.models ?? [];
  }

  // What the rules already name stays in the list, so a save never drops it unseen.
  const known = (which: Which): { id: string; title: string; here: boolean }[] => {
    const here = which === "providers" ? providers.map((p) => ({ id: p.driver, title: p.title })) : models.map((m) => ({ id: m.model, title: m.title }));
    const ids = [...new Set([...here.map((x) => x.id), ...(policy.now()?.[KEY[which]] ?? [])])];
    return ids.map((id) => {
      const hit = here.find((x) => x.id === id);
      return { id, title: hit?.title ?? id, here: !!hit };
    });
  };

  const summary = (which: Which): string => {
    const ids = policy.now()![KEY[which]];
    if (!ids.length) return which === "providers" ? "All providers" : "All models";
    return `Only ${known(which).filter((x) => ids.includes(x.id)).map((x) => x.title).join(", ")}`;
  };

  function panel(which: Which): string {
    let out = choice("ac-all", which, "Allow all", !only) + choice("ac-only", which, "Only the ones I choose", only);
    if (only) {
      const search = which === "models" ? `<input class="sy-in" data-in="ac-find" placeholder="Find a model" aria-label="Find a model" value="${esc(find)}" spellcheck="false" autocomplete="off">` : "";
      const q = which === "models" ? find.trim().toLowerCase() : "";
      const items = known(which).filter((x) => !q || `${x.id} ${x.title}`.toLowerCase().includes(q));
      out += search + items.map((x) => choice(which === "providers" ? "ac-prov" : "ac-model", x.id, x.here ? x.title : `${x.title} (Not available now)`, picked.includes(x.id))).join("");
    }
    return pane(out + button("ac-save", which, "Save") + button("ac-shut", which, "Cancel", "plain")) + note(said);
  }

  function save(which: Which): void {
    if (busy) return;
    if (only && !picked.length) { said = "Choose at least one, or allow all."; return repaint(); }
    busy = true;
    said = "";
    void policy.save({ [KEY[which]]: only ? [...picked] : [] }).then((bad) => {
      busy = false;
      said = bad;
      if (!bad) open = null;
      repaint();
    });
  }

  return {
    load,
    html() {
      if (!policy.now()) return "";
      const row = (which: Which, title: string): string =>
        openRow(`allow:${which}`, title, summary(which), open === which) + (open === which ? panel(which) : "");
      return group("Which AI may be used") + list(row("providers", "Providers") + row("models", "Models")) + note("From now on these rules apply to everyone here.");
    },
    press(action, value) {
      const rules = policy.now();
      if (!rules) return false;
      if (action === "ac-open") {
        const which = value === "allow:providers" ? "providers" : value === "allow:models" ? "models" : null;
        if (!which) { open = null; return false; }
        open = open === which ? null : which;
        picked = [...rules[KEY[which]]];
        only = picked.length > 0;
        find = "";
        said = "";
      } else if (action === "ac-all" || action === "ac-only") {
        only = action === "ac-only";
        said = "";
      } else if (action === "ac-prov" || action === "ac-model") {
        picked = picked.includes(value) ? picked.filter((x) => x !== value) : [...picked, value];
        said = "";
      } else if (action === "ac-shut") open = null;
      else if (action === "ac-save") { save(value === "models" ? "models" : "providers"); return true; }
      else return false;
      repaint();
      return true;
    },
    type(value) {
      find = value;
      repaint();
    },
    typed: () => find,
  };
}
