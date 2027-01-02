// How much the Space may send: the most in a day, the hours, and the speed. Anyone reads them; whoever manages the Space rules changes them, and a looser rule is asked about first.
import type { LiveMap } from "../provider/types.ts";
import { makeBlock } from "./block.ts";
import { esc as E } from "./esc.ts";
import { may, type Me } from "./may.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

type Rule = "cap" | "window" | "throttle";
const RULES: Record<Rule, { key: string; title: string; choices: [string | number, string][] }> = {
  cap: { key: "send.cap", title: "Most messages in a day", choices: [[100, "100"], [500, "500"], [2000, "2,000"], [10000, "10,000"]] },
  window: { key: "send.window", title: "Hours, in the time zone of whoever receives it", choices: [["9-17", "9am to 5pm"], ["8-20", "8am to 8pm"], ["any", "Any time"]] },
  throttle: { key: "send.throttle", title: "Most messages in a minute", choices: [[5, "5"], [20, "20"], [60, "60"]] },
};
const WIDTH: Record<string, number> = { "9-17": 1, "8-20": 2, any: 3 };
const size = (v: unknown): number => (typeof v === "number" ? v : (WIDTH[String(v)] ?? 0));

const get: Record<string, LiveMap> = {};
for (const [rule, r] of Object.entries(RULES)) get[`limits.${rule}`] = { cap: "settings.get", input: () => ({ key: r.key }) };
export const mapsSendRules: Maps = { get, act: { "limits.set": { cap: "settings.set_space" } } };

function make(c: Part): Own {
  const { L, pw } = c;
  const b = makeBlock(c, "limits");
  let admin = false;
  const value: Partial<Record<Rule, string | number>> = {};

  async function read(): Promise<void> {
    const soft = (q: string) => c.ask(q).catch(() => null);
    admin = may((await soft("settings.whoami")) as Me | null, "policy.manage");
    for (const rule of Object.keys(RULES) as Rule[]) {
      const row = (await soft(`limits.${rule}`))?.row;
      value[rule] = row?.value ?? row?.default;
    }
    c.redraw();
  }

  const set = (rule: Rule, v: string | number) =>
    b.run("The rule was not changed.", () => c.act("limits.set", { key: RULES[rule].key, value: v }), read);

  function line(rule: Rule): string {
    const r = RULES[rule], now = value[rule];
    if (now === undefined) return L(`${r.title}: could not be loaded.`, "g");
    const said = r.choices.find(([v]) => v === now)?.[1] ?? E(String(now));
    const others = admin ? r.choices.filter(([v]) => v !== now).map(([v, t]) => pw(t, "limits-to", b.id(`${rule}:${v}`), "q")).join(" ") : "";
    let out = L(`${r.title}: ${said}.${others ? ` Change to ${others}` : ""}`);
    for (const [v, t] of r.choices) out += b.confirm(`${rule}:${v}`, `${r.title}: change from ${said} to ${t}? This lets more be sent.`, "Loosen the rule", "yes", `${rule}:${v}`);
    return out;
  }

  const parse = (arg: string): [Rule, string | number] | null => {
    const [rule, raw] = arg.split(":") as [Rule, string];
    const found = RULES[rule]?.choices.find(([v]) => String(v) === raw);
    return found ? [rule, found[0]] : null;
  };

  return {
    load: read,
    html() {
      const head = `<p class="vs-sub">Sending rules</p>`;
      let out = head + (Object.keys(RULES) as Rule[]).map(line).join("");
      out += L("Always on: the do-not-contact list is checked before every send. A STOP or UNSUBSCRIBE reply, a bounce or a complaint adds the address to it.", "g");
      return out + b.foot();
    },
    press(name, arg) {
      if (name === "keep") { b.calm(); c.redraw(); return; }
      const picked = parse(arg);
      if (!picked || !admin) return;
      const [rule, v] = picked;
      if (name === "to" && size(v) > size(value[rule])) b.ask(arg);
      else if (name === "to" || name === "yes") void set(rule, v);
    },
    input() {},
  };
}

export const partSendRules: OwnDef = { page: "integrations", prefix: "limits", make };
