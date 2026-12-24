// Which of an agent's two models answers (design part 26): the usual one, or the second when no account can serve the usual one or it is full.
import { canServe } from "../../agent/src/accounts/index.ts";
import type { AccountRow, Resolution } from "../../agent/src/accounts/index.ts";

export interface Choice {
  /** Nothing when neither model can run: the caller then answers for the usual one. */
  res?: Resolution;
  model: string;
  /** The usual model was passed over because an account or the model itself was full. */
  full: boolean;
  /** The Space's AI rule kept the second model off an account that could have run it. */
  refused?: true;
}

export function eitherModel(o: {
  usual: string;
  second: string;
  accounts: readonly AccountRow[];
  makerOf: (model: string) => string | undefined;
  /** Is this model out of usage on this account now? */
  spent: (accountRef: string, model: string) => boolean;
  /** Who would pay for the model, passing over `passed`. `unpinned`: ties of the chat or agent to leave out. */
  pay: (model: string, passed: readonly string[], unpinned: ReadonlySet<string>) => Resolution;
  /** The accounts the chat or the agent is tied to. */
  pinned: readonly string[];
  /** The Space's AI rule, asked of the second model: the agent's own is no one's swap. */
  allowed: (model: string, company: string) => boolean;
}): Choice {
  let full = false;
  let refused = false;
  for (const model of [o.usual, o.second]) {
    const maker = o.makerOf(model);
    const serves = (ref: string): boolean => {
      const row = o.accounts.find((a) => a.ref === ref);
      return !row || canServe(row, model, maker);
    };
    // a tie to an account that can never serve the second model says nothing about it
    const unpinned = new Set(model === o.second ? o.pinned.filter((ref) => !serves(ref)) : []);
    const passed: string[] = [];
    for (;;) {
      const res = o.pay(model, passed, unpinned);
      if (model === o.usual && res.tried.some((a) => !a.used && a.why === "capped")) full = true;
      const ref = res.allowed ? res.accountRef : null;
      if (!ref || passed.includes(ref)) break;
      if (o.spent(ref, model)) {
        if (model === o.usual) full = true;
      } else if (serves(ref)) {
        const row = o.accounts.find((a) => a.ref === ref);
        if (model === o.usual || (row && o.allowed(model, row.provider))) return { res, model, full };
        refused = true;
      }
      passed.push(ref);
    }
  }
  return { model: o.usual, full, ...(refused ? { refused: true as const } : {}) };
}
