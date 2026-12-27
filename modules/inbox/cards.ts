// The cards that ask to match a sender used to carry the first words of their mail, and whoever is asked may not open the inbox it arrived in. Once per Space each old card's summary becomes the
// sender's address. A card that can not be edited (finished and locked, or gone) is left and logged.
import { codeOf, first, rowsOf, str } from "./projections.ts";
import type { InboxCtx } from "./projections.ts";

const KEY = "match_cards_without_words";

export async function scrubMatchCards(ctx: InboxCtx): Promise<void> {
  if (first(ctx.db.all(`SELECT "key" FROM inbox_flag WHERE "key" = ?`, KEY))) return;
  const cards = rowsOf(
    ctx.db.all(`SELECT t."taskId" AS task, c.address AS address FROM inbox_match_task t JOIN inbox_conversation c ON c.id = t."conversationId"`),
  );
  for (const card of cards) {
    try {
      await ctx.call("tasks.update", { taskId: str(card, "task"), summary: str(card, "address") });
    } catch (e) {
      ctx.log.warn("inbox: an old match card was not edited", { code: codeOf(e) });
    }
  }
  ctx.db.run(`INSERT OR IGNORE INTO inbox_flag ("key", "at") VALUES (?, ?)`, KEY, ctx.now());
}
