// What a 2.0 surface may know of who and where it is: the built-in reads session.me, session.space and session.principals. An agent this person may not be offered keeps its mark (private: somebody
// else's own agent, hidden: a Space agent kept from them), so a surface can name it where it wrote and never offers it.
import type { LiveClient } from "../../../../ui/src/v2/provider/types.ts";
import type { ShellRuntime } from "../shell/providers/runtime.tsx";
import { yourSpaces } from "../shell/session/known-spaces.ts";
import type { SpaceRow } from "../shell/session/known-spaces.ts";

/** The Spaces this device is signed in to or has been in, the one you are in first: the same list the old screens' Space button shows. `signIn`: its sign-in ran out, so a press leads to signing in. */
function spacesOf(here: { id: string; name: string }, rows: readonly SpaceRow[]): Array<{ id: string; name: string; active: boolean; signIn?: true }> {
  const others = rows.filter((r) => r.spaceId !== here.id);
  return [
    { id: here.id, name: here.name, active: true },
    ...others.map((r) => ({ id: r.spaceId ?? r.address, name: r.name, active: false, ...(r.state === "out" ? { signIn: true as const } : {}) })),
  ];
}

export function sessionOf(
  rt: Pick<ShellRuntime, "me" | "space" | "principals">,
  saved: () => readonly SpaceRow[] = yourSpaces,
): NonNullable<LiveClient["session"]> {
  return {
    read: (key) => {
      if (key === "me") return { id: rt.me.id, name: rt.me.name, ...(rt.me.guest ? { guest: true } : {}) };
      if (key === "space") return { id: rt.space.id, kind: rt.space.kind, name: rt.space.name };
      if (key === "spaces") return spacesOf(rt.space, saved());
      const snap = rt.principals.getSnapshot();
      if (snap.status !== "ready") return [];
      return snap.data.map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.kind,
        // your own Assistant only: somebody else's is private and keeps no more than that
        ...(p.assistant && !p.private ? { assistant: true } : {}),
        ...(p.private ? { private: true } : {}),
        ...(p.hidden ? { hidden: true } : {}),
      }));
    },
    subscribe: (l) => rt.principals.subscribe(l),
  };
}
