// The channels the projects module still has to move (modules/projects/handlers/move-channels.ts). Which channels there are and who is in them is read from the chat's tables; the move itself goes through
// the door as one of the people in the channel, with the rights that person holds at that moment.
import { HOME_CHANNEL, LEGACY_HOME } from "../../../lib/first-channel.ts";
import type { PeopleDeps } from "./people.ts";

export interface OldChannel {
  channelId: string;
  /** The people in it, whoever answers for it first. */
  people: string[];
}
/** A channel as it stands this moment. */
export interface ChannelNow {
  /** Everybody in the Space may read it. */
  open: boolean;
  /** The people and the agents in it. */
  members: string[];
}
export interface OldChannels {
  /** Nothing when the channel is gone. */
  now(channelId: string): ChannelNow | undefined;
  /** The channels that belong to nothing, without the empty first one unless it is among these, that were begun and are not finished. */
  list(begun?: readonly string[]): OldChannel[];
  /** projects.from_channel, as this person, with only what they may do themselves. */
  become(channelId: string, person: string): Promise<void>;
  /**
   * Who takes the channel over when whoever answers for it is no longer in it: the one it belongs to now when they are in it, else the first in line, by the rule the chat hands everything on with
   * (chat.next_in). Never a guest, and for a closed channel never anybody from outside. An open one has no line, so it goes to the Space's owner. Nothing while `gone` is still in it, unless they are `leaving` the company.
   */
  heir(channelId: string, gone?: string, leaving?: boolean): Promise<string | undefined>;
  /** The channel and these things belong to `to` from now on, and whoever had them keeps nothing on them. Done already, it changes nothing. */
  handOver(channelId: string, things: Array<{ type: string; id: string }>, to: string): Promise<void>;
  /** The folder with this name: made, and the server stopped before that was written down. */
  folderNamed(name: string): string | undefined;
}

export function oldChannelsFor(d: PeopleDeps): OldChannels {
  const first = <T>(sql: string, ...args: unknown[]): T | undefined => (d.db.all(sql, ...args) as T[])[0];
  const ownerOf = (type: string, id: string): string | undefined => {
    for (const r of d.access().allResources()) if (r.id === id && r.type === type) return r.owner_id ?? undefined;
    return undefined;
  };
  const spaceOwner = (): string | undefined => {
    const roots = [...d.access().allResources()].filter((r) => r.type === "space");
    return roots.length === 1 ? (roots[0]!.owner_id ?? undefined) : undefined;
  };
  return {
    now(channelId) {
      const c = (d.db.all("SELECT mainThread, visibility FROM chat_channel WHERE id = ?", channelId) as Array<{ mainThread: string; visibility: string }>)[0];
      if (!c) return undefined;
      const members = d.db.all(
        `SELECT principal AS id FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL
         UNION SELECT agentId AS id FROM chat_thread_agent WHERE thread = ? AND deleted_at IS NULL ORDER BY id`,
        c.mainThread,
        c.mainThread,
      ) as Array<{ id: string }>;
      return { open: c.visibility === "public", members: members.map((m) => m.id) };
    },
    list(begun = []) {
      const rows = d.db.all(
        `SELECT c.id, c.nameKey, c.createdBy, c.mainThread,
           EXISTS (SELECT 1 FROM chat_message m WHERE m.thread = c.mainThread) AS said
         FROM chat_channel c WHERE c.recordId IS NULL ORDER BY c.createdAt, c.id`,
      ) as Array<{ id: string; nameKey: string; createdBy: string | null; mainThread: string; said: number }>;
      return rows
        .filter((r) => begun.includes(r.id) || r.said === 1 || (r.nameKey !== HOME_CHANNEL && r.nameKey !== LEGACY_HOME))
        .map((r) => {
          const inIt = d.db.all(
            "SELECT principal, role FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL ORDER BY rowid",
            r.mainThread,
          ) as Array<{ principal: string; role: string }>;
          const rank = (m: { principal: string; role: string }): number =>
            m.principal === r.createdBy ? 0 : m.role === "owner" ? 1 : 2;
          return {
            channelId: r.id,
            people: inIt
              .filter((m) => m.principal.startsWith("usr_"))
              .sort((a, b) => rank(a) - rank(b))
              .map((m) => m.principal),
          };
        });
    },
    async become(channelId, person) {
      if (!d.asPerson) throw new Error("projects cannot be reached");
      // a new key each time: a kept answer from a try that a stop cut off would finish nothing, and the call itself never makes a second project
      await d.asPerson("projects.from_channel", { channelId, idempotencyKey: `move:${channelId}:${globalThis.crypto.randomUUID()}` }, person);
    },
    async heir(channelId, gone, leaving = false) {
      const thread = first<{ mainThread: string }>("SELECT mainThread FROM chat_channel WHERE id = ?", channelId)?.mainThread;
      const owner = ownerOf("channel", channelId);
      const left = gone ?? owner;
      if (!thread || !left || (!leaving && this.now(channelId)?.members.includes(left))) return undefined;
      const line = ((await d.call("chat.next_in", { threads: [thread], gone: left })) as Record<string, string[] | null>)[thread];
      if (line === null) return spaceOwner();
      return owner && line?.includes(owner) ? owner : line?.[0];
    },
    async handOver(channelId, things, to) {
      for (const resource of [{ type: "channel", id: channelId }, ...things]) {
        const from = ownerOf(resource.type, resource.id);
        if (from && from !== to) await d.call("access.transfer_ownership", { resource, from, to });
      }
    },
    folderNamed: (name) => first<{ id: string }>("SELECT id FROM files_folder WHERE name = ? AND deleted_at IS NULL", name)?.id,
  };
}
