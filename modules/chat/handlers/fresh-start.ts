// A fresh start of a Space's agents, the chat half of the printout: every chat, channel and message goes, so these are plain counts. Reads only, and says nothing of what any of them holds.
interface Db {
  all(sql: string, ...a: unknown[]): unknown[];
}

export function freshStartChat(ctx: { db: Db }): { chats: number; channels: number; messages: number } {
  const count = (from: string): number =>
    (ctx.db.all(`SELECT COUNT(*) AS n FROM ${from}`) as { n: number }[])[0]!.n;
  return {
    chats: count(`chat_thread WHERE "channelId" IS NULL`),
    channels: count("chat_channel"),
    messages: count("chat_message"),
  };
}
