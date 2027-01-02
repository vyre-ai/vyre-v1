// The numbers facts-source.test.ts lets through, by file.

/** Limits the screen itself really keeps, in the same file that says them. */
export const LIMITS: Record<string, string[]> = {
  // how long what a restore replaced is kept: SAFETY_DAYS in modules/sites/ops/backups.ts
  "sites/database.ts": ["7 days"],
  "forum/files.ts": ["3 MB"],
  // the mute choices: each is sent to the server as its minutes, in the same line (chat.mute keeps them)
  "chatmenu/chatmenu.ts": ["1 hour", "8 hours", "1 day"],
  // the server's own spans of a computer's history: RANGES and KEEP_MS in modules/machines/projections.ts
  "computers/index.ts": ["24 hours", "7 days", "30 days"],
  // how long a removed column stays in Trash: TRASH_DAYS in modules/schema/projections.ts
  "data/column-jobs.ts": ["30 days"],
  // when a waiting approval is sent as one email: backstopEmailAfterHours in modules/notifications
  "settings/notify.ts": ["4 hours"],
  // how long an export link lives: PULL_MS in modules/vault/handlers/g20.ts
  "vault/export.ts": ["1 hour", "1 day", "7 days"],
  // the time spans a person can choose there, sent to the server as they stand
  "settings/speed.ts": ["15 minutes"],
  // the biggest photo the screen sends: PHOTO_MAX_BYTES in the same file
  "settings/photo.ts": ["2 MB", "20 MB"],
  // how long an invite link may be asked to work: the choices the screen offers and sends
  "settings/people.ts": ["1 day", "7 days", "30 days"],
  // Google's own rule, not ours: an app left in Testing signs its people out after this long
  "settings/signin.ts": ["7 days"],
  // the server keeps both: DELETE_DELAY_MS and EXPORT_FRESH_MS in modules/spaces/handlers/extra/core.ts
  "settings/space-end.ts": ["14 days", "24 hours"],
  // the server keeps a hook between 1 and 60 seconds: clean() in modules/hooks/handlers/index.ts
  "settings/hooks.ts": ["60 seconds"],
};

/** What stood in the code on 25 Dec 2026: sample companies, drawings, and some words nobody has checked yet. Take a line out when you repair it. Never add one. */
export const KNOWN: Record<string, string[]> = {
  "app/extra.ts": ["120 dental clinics", "at 09:00", "at 10:00", "at 17:00"],
  "app/model.ts": ["2 min", "7 days"],
  "data/part-a.ts": ["1 min", "2 weeks"],
  "data/part-b.ts": ["1 min"],
  "data/part-d.ts": ["2 min"],
  "files/acting.ts": ["30 days"],
  "files/menu.ts": ["30 days"],
  "forum/render.ts": ["1 agent"],
  "huddle/model.ts": ["10 minutes"],
  "phone/asks.ts": ["$18,420", "$2,360", "$208", "$212", "$59", "$600", "10 minutes", "12 December", "12 emails", "120 clinics", "120 dental clinics", "120 emails", "15 minute", "240 emails", "25 minutes", "3 days", "3 hours", "40 emails", "40 seats", "8 replies", "94 emails", "at 09:00"],
  "phone/settings-data.ts": ["$14", "$50", "1 hour", "1,284 actions", "12 emails", "15 minutes", "20 minutes", "22% of", "3 MCP servers", "3 people", "30 minutes", "38% of", "4 agents", "41% of", "6 days", "64% of", "8 hours", "85% of", "94 emails", "96 GB", "Today 09:02", "Today 13:20", "Today 13:30", "Today 13:42", "Yesterday 17:05", "at 08:00"],
  "room/threads-data.ts": ["100 words", "12 min", "120 dental clinics", "18 min", "19 replies", "2 clinics", "2 hours", "20 minutes", "40 min", "40 seats", "5 test emails", "6 min", "94 new clinics", "94 new emails", "at 02:00"],
  "run/board.ts": ["21 min", "at 02:10", "at 02:31", "at 08:12", "at 14:02", "at 19:00"],
  "run/click.ts": ["$800"],
  "run/views.ts": ["2 days", "at 02:00", "at 02:10", "at 02:31", "at 08:12", "at 09:00"],
  "run/words.ts": ["1 day", "2 days", "3 days"],
  "settings/parts-pages.ts": ["1 TB", "1,284 actions", "1.1 GB", "12 cores", "12 emails", "14.2 GB", "3 MCP servers", "30 days", "30 seconds", "4 automations", "6 days", "6 years", "64 GB", "7 days", "85% of", "94 emails", "96 GB"],
  "settings/parts-sys.ts": ["0.4% of", "1.1 GB", "12 December", "12 acts", "12.4 GB", "13.8 GB", "14 days", "14 messages", "184 KB", "2 December", "2 weeks", "200 MB", "210 MB", "3 keys", "3 messages", "30 days", "310 MB", "38 MB", "38 files", "4 November", "4.2 GB", "400 MB", "41% free", "50 MB", "6 years", "61 audit acts", "7 years", "84 MB", "9 December", "96 GB", "Today 13:41", "Today, 02:00", "at 03:00", "at 03:10", "at 09:05", "at 13:47", "at 14:02", "at 14:09", "since 13:10", "since 14:02"],
  "settings/people.ts": ["7 days"],
  "settings/settings.ts": ["12 cores", "20 minutes", "24 hours", "4 agents", "6 days", "64 GB"],
  "settings/sys.ts": ["200 MB", "214 events", "3 hours", "30 days"],
  "start/parts-views.ts": ["24 hours", "5 emails"],
  "start/start.ts": ["$600"],
  "vault/render.ts": ["1 key"],
  "view/canvas.ts": ["1 min"],
  "view/file-draw.ts": ["214 files"],
  "welcome/terms-text.ts": ["22 October"],
  "work/pages.ts": ["$212", "$230", "120 clinics"],
};
