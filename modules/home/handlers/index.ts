// One handler per home capability (12). The digest and See all live in digest.ts, Projects at risk in risk.ts, today's routines and the checklist in today.ts; page and opened live in page.ts and opened.ts.
import { activity, awayDigest, digest, markSeen, writeDigest } from "./digest.ts";
import { atRisk } from "./risk.ts";
import { undoItem } from "./undo.ts";
import { checklist, dismissChecklist, routinesToday } from "./today.ts";
import { opened } from "./opened.ts";
import { page } from "./page.ts";

export const handlers = {
  "home.activity": activity,
  "home.at_risk": atRisk,
  "home.away_digest": awayDigest,
  "home.checklist": checklist,
  "home.digest": digest,
  "home.dismiss_checklist": dismissChecklist,
  "home.mark_digest_seen": markSeen,
  "home.opened": opened,
  "home.page": page,
  "home.routines_today": routinesToday,
  "home.undo_item": undoItem,
  "home.write_digest": writeDigest,
};
