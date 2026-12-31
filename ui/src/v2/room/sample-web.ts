// The prototype's New site project as test data: its main chat, the threads under their messages, the finished ones and its files (prototype "02 a project").
import type { RoomHead, Thread, ThreadView } from "./queries.ts";

export const WEB = "web";
const MAIN = "web-main";

const th = (id: string, name: string, state: string, faces: string[], more: Partial<Thread> = {}): Thread => ({ id, name, status: "active", state, faces, moved: "", lead: faces[0] ?? "mira", ...more });
const from = (message: string): Pick<Thread, "from"> => ({ from: { thread: MAIN, message } });

export const WEB_THREADS: Thread[] = [
  th("web-form", "Contact form", "Mira testing the send", ["mira", "otto", "sage"], { working: true, ...from("w2") }),
  th("web-copy", "Home page copy", "Otto reading the price strip", ["otto", "mira"], { working: true, ...from("w2") }),
  th("web-launch", "Launch checklist", "Mira checking 9 things", ["mira", "sage"], from("w3")),
  th("web-pages", "Old pages", "Done", ["sage"], { status: "done" }),
  th("web-blog", "Blog move", "Done", ["rook"], { status: "done" }),
];

/** Chats that came over from another tool into this project; the days are counted from the sample's own clock. */
const WEB_OLD = [
  { id: "isc_nav", title: "Which pages go in the menu", at: Date.UTC(2026, 11, 14, 10) },
  { id: "isc_type", title: "Typefaces that load fast", at: Date.UTC(2026, 11, 9, 10) },
  { id: "isc_host", title: "Move the domain without losing mail while the old host still answers", at: Date.UTC(2026, 10, 30, 10) },
];

export const webViews = (): Record<string, ThreadView> => {
  const main: ThreadView = {
    thread: th(MAIN, "Main chat", "", ["mira"], { main: true }),
    messages: [
      { k: "m", id: "w1", day: "Today", at: "10:40", by: "jordan", text: "The hero line still sounds like everyone else. And does the contact form work yet?", seenBy: ["mira", "otto", "sage"] },
      { k: "m", id: "w2", day: "Today", at: "10:42", by: "mira", text: "Two threads. Otto takes the words, I test the form." },
      { k: "m", id: "w3", day: "Today", at: "11:00", by: "mira", text: "I also started the checklist for launch day." },
      { k: "line", id: "w4", day: "Today", at: "11:20", text: "Old pages is done.", thread: "web-pages" },
    ],
  };
  const out: Record<string, ThreadView> = { [MAIN]: main };
  for (const t of WEB_THREADS) out[t.id] = { thread: t, messages: [] };
  return out;
};

/** What the project's own reads answer for New site; undefined for a read this file does not know. */
export function webRead(q: string): unknown {
  switch (q) {
    case "room.goal":
      return { projectId: WEB, lead: "mira" };
    case "room.record":
      return { name: "New site", recordId: "rec_web", channelId: "chn_web", folderId: "fld_web" };
    case "room.files_open":
      return { recordId: "rec_web", limited: false, mayLimit: true };
    case "room.channel":
      return { thread: MAIN, lead: "mira" };
    case "room.managers":
      return ["jordan"];
    case "room.team":
      return ["mira", "otto", "sage", "rook"];
    case "room.filecount":
      return 5;
    case "room.old_chats":
      return WEB_OLD.map((c) => ({ ...c }));
    default:
      return undefined;
  }
}

export const webHead = (thread: { id: string; name: string }): RoomHead => ({
  project: { id: WEB, name: "New site", short: "New site" },
  faces: ["mira", "otto", "sage"],
  number: "4 of 9 tasks",
  state: "On pace",
  trend: [1, 1, 2, 2, 3, 4, 4],
  thread,
});
