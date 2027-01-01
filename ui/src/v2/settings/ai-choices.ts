// The AI choices under AI accounts: a person's models and settings for everyone, and the Space's rules for whoever may change them.
import { createAllowed } from "./ai-allowed.ts";
import { createDefaults } from "./ai-defaults.ts";
import { read } from "./ai-kit.ts";
import type { Data, Section } from "./ai-kit.ts";
import { createPolicy } from "./ai-policy.ts";
import { createSee } from "./ai-see.ts";
import { createWork } from "./ai-work.ts";
import { createYours } from "./ai-yours.ts";

export interface ChoicesSection extends Section {
  type(value: string): void;
  typed(): string;
}

export function createChoices(data: Data, now: () => number, repaint: () => void, field: () => { value: string; focus(): void } | null): ChoicesSection {
  // a redraw makes a new search field, so it gets its words and the focus back
  let searching = false;
  const draw = (): void => {
    repaint();
    const f = searching ? field() : null;
    if (f) { f.value = allowed.typed(); f.focus(); }
    searching = false;
  };
  const policy = createPolicy(data);
  const defaults = createDefaults(data, draw);
  const allowed = createAllowed(data, policy, draw);
  const see = createSee(data, policy, draw);
  const work = createWork(data, draw);
  const yours = createYours(data, now, draw);
  let rules = false;
  let spends = false;

  return {
    async load() {
      const [space, me] = await Promise.all([read<{ kind?: string }>(data, "session.space"), read<{ permissions?: string[] }>(data, "settings.whoami")]);
      // the same people as the old Console pages: a company, with both permissions. The server checks every save again.
      rules = space?.kind === "team" && !!me?.permissions?.includes("console.access") && me.permissions.includes("ai.models");
      spends = !!me?.permissions?.includes("policy.manage");
      await Promise.all([
        defaults.load(),
        yours.load(),
        ...(spends ? [work.load()] : []),
        ...(rules ? [policy.load(), allowed.load(), see.load()] : []),
      ]);
    },
    html: () => [defaults, ...(rules ? [allowed, see] : []), ...(spends ? [work] : []), yours].map((s) => s.html()).join(""),
    press(action, value) {
      if (!action.startsWith("ac-")) return false;
      // one list is open at a time: a section that is not named by an open press shuts its own
      const sections: Section[] = [defaults, ...(rules ? [allowed, see] : []), ...(spends ? [work] : []), yours];
      if (action === "ac-open") {
        const mine = value.startsWith("work:") ? work : value.startsWith("see:") ? see : value.startsWith("allow:") ? allowed : defaults;
        for (const s of sections) if (s !== mine) s.press(action, "none");
        return mine.press(action, value);
      }
      return sections.some((s) => s.press(action, value));
    },
    type(value) {
      searching = true;
      allowed.type(value);
    },
    typed: () => allowed.typed(),
  };
}
