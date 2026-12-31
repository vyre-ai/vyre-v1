// What each AI may see: one sentence per provider, a switch per label, and which accounts keep nothing. Restricted goes only to a provider with such an account.
import { flip, group, list, note, openRow, read, why } from "./ai-kit.ts";
import type { Account, Data, Provider, Section } from "./ai-kit.ts";
import type { Policy, PolicyStore } from "./ai-policy.ts";

type Labels = Policy["labelProviders"];

const LABELS = [
  { id: "public", name: "Public", where: "Anything anyone may read" },
  { id: "internal", name: "Internal", where: "Fine inside the Space" },
  { id: "confidential", name: "Confidential", where: "Named people and records only" },
  { id: "restricted", name: "Restricted", where: "The most sensitive data" },
] as const;

const keeps = (a: Account): boolean => a.driver === "local" || a.keepsNothing === true;
/** A label with no entry is open to every provider. */
const mayRead = (labels: Labels, label: string, driver: string): boolean => labels[label]?.includes(driver) ?? true;

export function seeSays(labels: Labels, driver: string): string {
  const ok = LABELS.filter((l) => mayRead(labels, l.id, driver));
  const no = LABELS.filter((l) => !mayRead(labels, l.id, driver));
  if (!no.length) return "Everything";
  if (!ok.length) return "Nothing";
  return no.length === 1 ? `Everything except ${no[0]!.name}` : `Only ${ok.map((l) => l.name).join(", ")}`;
}

/** The label map after one change. A label every provider may read goes back to having no entry. */
export function withTick(labels: Labels, all: readonly string[], label: string, driver: string, allow: boolean): Labels {
  const now = labels[label] ?? [...all];
  const next = allow ? [...new Set([...now, driver])] : now.filter((d) => d !== driver);
  const out = { ...labels };
  if (all.every((d) => next.includes(d))) delete out[label];
  else out[label] = next;
  return out;
}

export function createSee(data: Data, policy: PolicyStore, repaint: () => void): Section {
  let providers: Provider[] = [];
  let accounts: Account[] = [];
  let open = "";
  let said = "";
  let busy = false;

  async function load(): Promise<void> {
    const [p, a] = await Promise.all([read<{ providers: Provider[] }>(data, "ai.providers"), read<{ accounts: Account[] }>(data, "ai.accounts")]);
    providers = p?.providers ?? [];
    accounts = a?.accounts ?? [];
  }

  const mayTakeRestricted = (driver: string): boolean => driver === "local" || accounts.some((a) => a.driver === driver && keeps(a));
  const all = (): string[] => providers.map((p) => p.driver);

  function run(job: () => Promise<string>): void {
    if (busy) return;
    busy = true;
    said = "";
    void job().then((bad) => {
      busy = false;
      said = bad;
      repaint();
    });
  }

  function panel(driver: string, labels: Labels): string {
    let out = LABELS.map((l) => {
      const on = mayRead(labels, l.id, driver);
      const shut = l.id === "restricted" && !on && !mayTakeRestricted(driver);
      return flip("ac-tick", `${driver}:${l.id}`, `${l.name}: ${l.where}`, on, shut) + (shut ? note("Only accounts that keep nothing") : "");
    }).join("");
    out += accounts
      .filter((a) => a.driver === driver && (!a.mine || a.driver === "local"))
      .map((a) => flip("ac-keeps", a.ref, `${a.name ?? a.title} keeps nothing (zero data retention)`, keeps(a), a.driver === "local" || !a.providerId))
      .join("");
    return `<div class="sy-more">${out}${note("Restricted data only goes to accounts that keep nothing.")}${note(said)}</div>`;
  }

  function tick(value: string): void {
    const at = value.lastIndexOf(":");
    const driver = value.slice(0, at);
    const label = value.slice(at + 1);
    const rules = policy.now();
    if (!rules) return;
    const allow = !mayRead(rules.labelProviders, label, driver);
    if (allow && label === "restricted" && !mayTakeRestricted(driver)) return;
    run(() => policy.save({ labelProviders: withTick(rules.labelProviders, all(), label, driver, allow) }));
  }

  function keep(ref: string): void {
    const a = accounts.find((x) => x.ref === ref);
    const rules = policy.now();
    if (!a?.providerId || a.mine || a.driver === "local" || !rules) return;
    const next = !keeps(a);
    run(async () => {
      // turning off the last account that keeps nothing closes Restricted first, so it is never open to an account that keeps
      const last = !next && !accounts.some((x) => x.ref !== ref && x.driver === a.driver && keeps(x));
      if (last && mayRead(rules.labelProviders, "restricted", a.driver)) {
        const bad = await policy.save({ labelProviders: withTick(rules.labelProviders, all(), "restricted", a.driver, false) });
        if (bad) return bad;
      }
      try {
        await data.act("ai.keeps", { providerId: a.providerId, keepsNothing: next });
      } catch (e) {
        return why(e);
      }
      await load();
      return "";
    });
  }

  return {
    load,
    html() {
      const rules = policy.now();
      if (!rules || !providers.length) return "";
      const rows = providers.map((p) =>
        openRow(`see:${p.driver}`, p.title, seeSays(rules.labelProviders, p.driver), open === p.driver) + (open === p.driver ? panel(p.driver, rules.labelProviders) : ""));
      return group("What each AI may see") + list(rows.join(""));
    },
    press(action, value) {
      if (action === "ac-open") {
        if (!value.startsWith("see:")) { open = ""; return false; }
        const driver = value.slice(4);
        open = open === driver ? "" : driver;
        said = "";
        repaint();
      } else if (action === "ac-tick") tick(value);
      else if (action === "ac-keeps") keep(value);
      else return false;
      return true;
    },
  };
}
