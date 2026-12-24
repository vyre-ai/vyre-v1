// To the chat module a public channel is open to everybody. A guest is not everybody: they know only of the chats and channels they were let into, and access holds those. Whoever asks the chat for a person asks this too.
import { authorize } from "../../../kernel/src/authorize/index.ts";
import type { AccessSnapshot } from "../../../kernel/src/authorize/snapshot.ts";

export const guestKeptOut = (snap: AccessSnapshot, who: string, r: { type: "thread" | "channel"; id: string }, now: number): boolean =>
  snap.info(who)?.guest === true && authorize(snap, { principal: who, action: { perm: null, level: "view" }, resource: r, now }).effect !== "allow";
