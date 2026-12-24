// The door on /v2, in place of the 1.0 sign-in: the start surface (view "door") over the same sign-in the 1.0 page runs. The page hands in `signIn` (the gate's own password sign-in, with its quiet
// retries and its second step), the GitHub start and the options the Space published; this only puts the start surface in front of them.
import { createElement, useMemo } from "react";
import type { ReactElement } from "react";
import { createDoorProvider } from "./door-provider.ts";
import { MANY_TRIES, TOO_MANY, isMiss, signInLine } from "../../join/failure.ts";
import type { SignInOptions } from "../../shell/session/stored.ts";
import { V2Surface } from "../V2Surface.tsx";

export function V2Door({
  options,
  signIn,
  startGithub,
  startSso,
  onRecover,
  onBack,
  sso,
  user,
  line,
  check,
}: {
  /** What the Space publishes: its name, the ways in it has and whether nobody owns it yet. */
  options: SignInOptions;
  signIn(v: { username: string; password: string; code?: string }): Promise<"ok" | "second_factor_required">;
  startGithub(): void;
  startSso(title: string): void;
  onRecover(): void;
  /** Only where there is a list of Spaces to go back to. */
  onBack?: (() => void) | undefined;
  sso: string[];
  user?: string | undefined;
  line?: string | undefined;
  check?: string | null;
}): ReactElement {
  const latest = useMemo(() => ({ signIn, startGithub, startSso, onRecover, onBack }), []);
  Object.assign(latest, { signIn, startGithub, startSso, onRecover, onBack });
  const misses = useMemo(() => ({ count: 0 }), []);
  const provider = useMemo(
    () => () =>
      createDoorProvider({
        options: async () => ({ name: options.name, password: options.password, github: options.github, ...(options.unclaimed ? { unclaimed: true } : {}), sso, recover: true, back: !!onBack, ...(user ? { user } : {}), ...(line ? { line } : {}), ...(check ? { check } : {}) }),
        // the Space answers a locked account like a wrong password, so the page counts the misses itself
        signIn: async (v) => {
          try {
            return await latest.signIn(v);
          } catch (e) {
            if (isMiss(e) && ++misses.count >= MANY_TRIES) throw new Error(TOO_MANY);
            throw e;
          }
        },
        github: () => latest.startGithub(),
        sso: (title) => latest.startSso(title),
        recover: () => latest.onRecover(),
        back: () => latest.onBack?.(),
        say: signInLine,
      }),
    [options, latest, user, line, check],
  );
  return createElement(V2Surface, { name: "start", view: "door", provider, onAction: () => undefined, onOpen: () => undefined });
}
