// The models a person's new chats start on: the default, the backup, and which of their own accounts the backup runs on.
import { button, choice, group, list, note, openRow, pane, read, why } from "./ai-kit.ts";
import type { Account, Data, Model, Provider, Section } from "./ai-kit.ts";

interface Fallback { provider: string; model: string; accountRef?: string }
interface Defaults { provider?: string; model?: string; fallback: Fallback[] }
interface Pick { provider?: string; model?: string }
type Which = "default" | "backup" | "account";

/** Providers that share one kind of account: a backup on one may use an account of the other. */
const FAMILY: Record<string, string> = { anthropic: "claude", claude_code: "claude", "claude-code": "claude", codex: "openai", chatgpt: "openai", gemini: "google" };
const family = (p: string): string => FAMILY[p.toLowerCase()] ?? p.toLowerCase();
const valueOf = (m: { provider: string; model: string }): string => `${m.provider}/${m.model}`;

export function createDefaults(data: Data, repaint: () => void): Section {
  let defaults: Defaults | null = null;
  let last: Pick | null = null;
  let models: Model[] = [];
  let accounts: Account[] = [];
  let providers: Provider[] = [];
  let open: Which | null = null;
  let said = "";
  let busy = false;

  async function load(): Promise<void> {
    const [d, l, m, a, p] = await Promise.all([
      read<Defaults>(data, "ai.defaults"),
      read<Pick>(data, "ai.last-pick"),
      read<{ models: Model[] }>(data, "ai.models"),
      read<{ accounts: Account[] }>(data, "ai.accounts"),
      read<{ providers: Provider[] }>(data, "ai.providers"),
    ]);
    defaults = d && Array.isArray(d.fallback) ? d : null;
    last = l;
    models = m?.models ?? [];
    accounts = a?.accounts ?? [];
    providers = p?.providers ?? [];
  }

  const nameOf = (provider: string, model: string): string => {
    const m = models.find((x) => x.provider === provider && x.model === model) ?? models.find((x) => x.model === model);
    if (!m) return model;
    const p = providers.find((x) => x.driver === m.driver);
    return p ? `${p.title} ${m.title}` : m.title;
  };

  /** The backup's own accounts, when there is a choice to make: two or more, or one already named. */
  function backupAccounts(): { own: Account[]; chosen: Account | undefined } | null {
    const first = defaults?.fallback[0];
    if (!first) return null;
    const own = accounts.filter((a) => a.mine && a.spaceKey !== true && family(a.provider ?? a.driver) === family(first.provider));
    const ref = first.accountRef;
    const chosen = ref ? own.find((a) => a.ref === ref || a.aliases?.includes(ref)) : undefined;
    return own.length < 2 && !chosen ? null : { own, chosen };
  }

  function save(sent: Partial<Defaults>): void {
    if (busy) return;
    busy = true;
    open = null;
    said = "";
    void data.act("ai.defaults-set", sent).then(
      () => load(),
      (e: unknown) => { said = why(e); },
    ).then(() => { busy = false; repaint(); });
    repaint();
  }

  const options = (action: string, current: string): string =>
    pane(models.filter((m) => m.allowed).map((m) => choice(action, valueOf(m), nameOf(m.provider, m.model), valueOf(m) === current)).join("") + button("ac-open", "", "Cancel", "plain"));

  return {
    load,
    html() {
      if (!defaults) return "";
      const d = defaults;
      const own = d.provider && d.model ? nameOf(d.provider, d.model) : "";
      const picked = last?.model && last.model !== d.model ? nameOf(last.provider ?? "", last.model) : "";
      const sub = picked
        ? `${own || "None"}. Your new chats start on your last pick, ${picked}.`
        : own ? `${own}. A new chat starts on it.` : "None. A new chat starts on the model you pick.";
      let out = openRow("default", "Default model", sub, open === "default");
      if (open === "default") out += options("ac-default", d.provider && d.model ? `${d.provider}/${d.model}` : "");
      const first = d.fallback[0];
      out += openRow("backup", "Backup model", `${first ? nameOf(first.provider, first.model) : "None"}. Used when the default is busy.`, open === "backup");
      if (open === "backup") out += options("ac-backup", first ? valueOf(first) : "");
      const b = backupAccounts();
      if (b) {
        out += openRow("account", "Backup account", `${b.chosen ? (b.chosen.name ?? b.chosen.title) : "Any"}. Used only when your other accounts are full.`, open === "account");
        if (open === "account")
          out += pane([choice("ac-account", "", "Any", !b.chosen), ...b.own.map((a) => choice("ac-account", a.ref, a.name ?? a.title, a.ref === b.chosen?.ref))].join(""));
      }
      return group("Models for your new chats") + list(out) + note(said);
    },
    press(action, value) {
      if (action === "ac-open") {
        if (value !== "" && value !== "default" && value !== "backup" && value !== "account") { open = null; return false; }
        open = value === "" || open === value ? null : value;
        said = "";
        repaint();
        return true;
      }
      // a router names a model as maker/model, so only the first slash parts the provider from it
      const at = value.indexOf("/");
      const provider = value.slice(0, at);
      const model = value.slice(at + 1);
      if (action === "ac-default") save({ provider, model });
      else if (action === "ac-backup" && defaults) {
        const [first, ...rest] = defaults.fallback;
        const keep = first?.provider === provider && first.accountRef ? { accountRef: first.accountRef } : {};
        save({ fallback: [{ provider, model, ...keep }, ...rest] });
      } else if (action === "ac-account" && defaults?.fallback[0]) {
        const [first, ...rest] = defaults.fallback;
        save({ fallback: [{ provider: first!.provider, model: first!.model, ...(value ? { accountRef: value } : {}) }, ...rest] });
      } else return false;
      return true;
    },
  };
}
