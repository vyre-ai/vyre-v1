// The list of what a person owns, shown before they are removed, names only what the one looking could open anyway. Each kind is asked through the read its own screen makes, so there is no second rule here.
// A kind with no such read (a person's own secrets, routines and memory are nobody else's) is never named: the count is all there is.
import type { PeopleDeps } from "./people.ts";

export interface OwnedName {
  type: string;
  id: string;
  title: string;
}
type Viewer = NonNullable<Parameters<PeopleDeps["call"]>[2]>;

const READS: Record<string, (x: OwnedName) => [cap: string, input: Record<string, unknown>][]> = {
  agents: (x) => [["agents.get", { agentId: x.id }]],
  automations: (x) => [["automations.get", { automationId: x.id }]],
  // the files module lists folders among the files
  files: (x) => [
    ["files.get", { fileId: x.id }],
    ["files.folder.get", { folderId: x.id }],
  ],
  mailbox_connections: (x) => [["mail.mailbox.get", { mailboxId: x.id }]],
  projects: (x) => [["projects.get", { projectId: x.id }]],
  records: (x) => [["records.get", { type: x.type, recordId: x.id }]],
};
const CHATS: Record<string, "thread" | "channel"> = { private_chats: "thread", channels: "channel" };

/** The names the viewer may be shown for one kind. No viewer, an unknown kind or a read that fails: not named. */
export async function namesFor(
  d: Pick<PeopleDeps, "call" | "reads" | "warn">,
  viewer: Viewer | undefined,
  kind: string,
  sample: readonly OwnedName[],
): Promise<OwnedName[]> {
  if (!viewer) return [];
  const opens = async (x: OwnedName): Promise<boolean> => {
    try {
      const chat = CHATS[kind];
      if (chat) return (await d.call("chat.visible_to_me", { type: chat, id: x.id }, viewer)) === true;
      for (const [cap, input] of READS[kind]?.(x) ?? []) if (await d.reads?.(cap, input, viewer)) return true;
    } catch {
      d.warn?.("people: whether somebody may see a name is not known, so it is not shown", { kind });
    }
    return false;
  };
  const may = await Promise.all(sample.map(opens));
  return sample.filter((_, i) => may[i]);
}
