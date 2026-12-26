// Who is who, for every screen at once: before an answer is drawn, the Space's directory as this viewer has it is in lib/who.ts. A screen only calls whoName.
// What the directory leaves out (an agent closed to this person, a deleted one) is brought by the place that shows its words (goal/live.ts).
import { forgetNames, learnNames } from "../../../../lib/who.ts";
import type { LiveClient } from "./types.ts";

let looking = "";

export function nameAll(client: LiveClient): void {
  const session = client.session;
  if (!session) return;
  const me = session.read("me") as { id?: string } | null;
  const space = session.read("space") as { id?: string } | null;
  const viewer = `${space?.id ?? ""} ${me?.id ?? ""}`;
  if (viewer !== looking) {
    forgetNames();
    looking = viewer;
  }
  learnNames((session.read("principals") as { id: string; name: string }[] | null) ?? []);
}
