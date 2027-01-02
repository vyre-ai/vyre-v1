// The room as trees. Same DOM classes as the prototype (head, msg, note, askc, comp), scoped under .v2-room by room.css.
import type { SideHost } from "../surface.ts";
import { ranLine } from "./ran.ts";
import { cosView } from "./cos-note.ts";
import type { Follows } from "./folder-notes.ts";
import { factView } from "./fact.ts";
import { HIDDEN_LINE, MODEL_SAW, sentForLine } from "./sent-for.ts";
import { jobView } from "./job.ts";
import { agentMain } from "./agent-side.ts";
import { HUDDLE_PATHS } from "../faces/huddle.ts";
import { said, unsent, type Unsent } from "../outbox.ts";
import { nameAbove } from "../fresh.ts";
import { firstWords } from "./first.ts";
import type { PauseState } from "../pause.ts";
import type { Drafts } from "../start.ts";
import { FOLD_LINES, fold, showAllLabel } from "../../../../lib/hold-fold.ts";
import { whoName } from "../../../../lib/who.ts";
import { askVerb, asQuestion } from "./ask-title.ts";
import { needsHold, vak } from "./vak.ts";
import { COMPOSER_NAME_AT, groupThreads, initial, layout, mainOf, openAsks, rowOrder, settled, sparkPoints } from "./model.ts";
import { installView } from "./install.ts";
import { questionView, threadLink } from "./question.ts";
import { repliesLine, type Replies } from "./replies.ts";
import { leads, markPicker } from "./project-icon.ts";
import type { HeadFit } from "./model.ts";
import type { Block, Composer, Message, Person, ProjectInfo, RoomHead, Thread, ThreadView, LiveNow, Crew, Running, Wrote, SigninWho } from "./queries.ts";
import type { WorkTruth } from "./work-truth.ts";
import { stampWords } from "./wrote.ts";
import type { GuestLevel } from "./guest.ts";
import type { HoldView } from "./hold.ts";
import { accessView } from "./access.ts";
import { editorView } from "./mail-edit.ts";
import type { Edit } from "./mail-edit.ts";
import { talkKeyView } from "./talk-key.ts";
import type { InvitedLinks } from "./invited.ts";
import { crossOf } from "./away.ts";
import { againLine, connectView } from "./connect.ts";
import { needView } from "./needs.ts";
import { absentView } from "./absent.ts";
import type { Absent } from "./absent.ts";
import { cameOverView } from "./came-over.ts";
import { archiveButton, archivedView } from "./thread-archive-view.ts";
import type { CameOver } from "./came-over.ts";
import { kidsView, LIST_KEY, sideView, unaskedView, unledView } from "./side.ts";
import { goalButtons } from "./start.ts";
import { composerView } from "./composer.ts";
import { sideNew, sideOpen, sidePanel, sideRing, underChat } from "./work-side.ts";
import { offerView } from "./offer.ts";
import type { Instrument } from "./instruments.ts";
import type { ContextShown } from "./context-mountain.ts";
import { SHUT } from "../provider/shut.ts";
import { emptyView } from "./empty.ts";
import type { Aside } from "./aside.ts";
import { queuedView, readers } from "./queued.ts";
import type { Waits } from "./queued.ts";
import { rowsOf } from "./turns.ts";
import { waitingForLead } from "./unled.ts";
import type { ShortName } from "../shorter.ts";
import { oldView } from "./old-words.ts";
import { makingView } from "./make-project.ts";
import type { Making } from "./make-project.ts";
import type { OldWords } from "./old-words.ts";
import { briefView } from "./job-brief.ts";
import { editBox, editing, goneRow, msgBar, quoted } from "./msg-view.ts";
import type { MsgUi } from "./msg.ts";
import { h } from "./vnode.ts";
import { chipOf, sizeWords } from "../file-chips.ts";
import { mdNodes } from "../md.ts";
import { optionsIn } from "../options.ts";
import { diagramCode } from "../md-diagram.ts";
import { chatPanel, type ChatUi } from "./chatmenu.ts";
import { withOlder, beforeOf, type Back, type Find } from "./find.ts";
import { dateView, type HeldDate } from "./held-date.ts";
import type { Spot } from "./spot.ts";
import { chapterMarks, type Chapters } from "./chapters.ts";
import type { VNode } from "./vnode.ts";
import { bubble, onlyEmoji } from "./emoji.ts";
import { liveLine } from "./signin.ts";
import { workedHead, workedView, writingDots } from "./work.ts";
import { keptLine, keptList, keptMark } from "./kept.ts";
import { ticks, ticksOf } from "./ticks.ts";

export interface RoomState {
  /** offers to watch beside that were put away here, by message id */
  offersAway?: Map<string, string>;
  /** A full account's card above the box, and the waits the person chose to sit out (account-full.ts). */
  acct?: import("./account-full.ts").Full;
  kept?: string[];
  /** the card whose own answer is written in the message box */
  boxed?: string;
  chat: ChatUi | null;
  /** the summary of what is new in the open chat (catch-up.ts) */
  catchup?: { thread: string; line: string } | null;
  find?: Find | null;
  /** the message a search result opened the chat at, while it is marked */
  spot?: Spot | null;
  /** the whole old chat of the open imported chat, when it was read, and the message it shows as */
  oldFull?: { id: string; words: OldWords } | null;
  chapters?: Chapters | null;
  /** the date held at the top while the chat is scrolled */
  date?: HeldDate;
  /** messages a pressed chapter goes to; the mount scrolls to the first one drawn and forgets them */
  jump?: string[] | null;
  /** older messages read for finding, kept after the bar is closed */
  back?: Back | null;
  /** The chat whose title may be pressed to rename it. */
  renamable?: string;
  me: string;
  /** The person's own space: no team is there to write to, so the box names who answers. */
  personal?: boolean;
  people: Map<string, Person>;
  head: RoomHead | null;
  threads: Thread[];
  view: ThreadView | null;
  /** set only for a guest of the Space: what they may do in the open chat (guest.ts) */
  guest?: GuestLevel;
  /** The chat asked for could not be read: deleted, or not this person's to see. */
  gone: boolean;
  /** why the chat could not be read yet; it is tried again until it is */
  lost: string | null;
  composer: Composer | null;
  /** The first reads are not back yet: the frame, the list and the message box are drawn, and nothing is called empty. */
  opening?: boolean;
  fit: HeadFit;
  /** an agent of this chat still named by its description, and the name one press gives it */
  shorter?: ShortName | null;
  compName: boolean;
  menu: { open: boolean; filter: string; sel: string | null; doneOpen: boolean };
  pop: null | "ai" | "lead" | "first-lead" | "mark";
  /** the AI menu while it is open: the account shown open, the models of the others, and how much of each limit is used */
  ai?: { open: string; lists: Record<string, Composer["models"] | "failed">; used: Record<string, { pct: number; resetsAt?: number }> };
  openNotes: Record<string, boolean>;
  /** the chats whose work stands at the side (kept on this device), and the rows that stand unfolded */
  sides?: Map<string, string>;
  /** another window of the app stands beside this chat */
  crowded?: boolean;
  /** The host's place beside the chat, when it has one. */
  hosted?: { shown: boolean; tabs: number; fresh?: boolean; window?: SideHost["window"]; ask(open: boolean): void; toggle(): void } | null;
  /** by chat, the thing shown large at the side; and the offers that were taken */
  shown?: Map<string, { id: string; title: string }>;
  taken?: Set<string>;
  rowsOpen?: Set<string>;
  /** what is typed in the model menu and whether "All models" was pressed; gone when it closes */
  picker?: { find: string; all: boolean };
  /** with two or more requests above the box: the one that is open, by ask */
  openAsk?: string;
  /** the ask bar that was just refused: the no goes out when its Undo is over */
  askNo?: { id: string; sent?: true };
  /** held cards whose folded text has been opened, by task */
  unfolded?: Record<string, boolean>;
  /** what was just said to a chat that has not been read yet */
  first?: string[];
  /** words that set off from here or from the bar, held until the message is read back: the outbox lets go of them as soon as the server says yes, a read earlier */
  saying?: Unsent[];
  /** a grouped card: what was left out, what stands open, the version opened, and why one did not go (ask-group.ts) */
  left?: Record<string, boolean>;
  opened?: Record<string, boolean>;
  seen?: Record<string, string>;
  failed?: Record<string, string>;
  /** the request in front of the person, and those that have stood there alone: a newer one takes neither's place (ask-dock.ts) */
  docked?: { front?: string; alone: Record<string, true> };
  /** choices pressed and words typed on a question card, by ask, until it is sent */
  picked?: Record<string, string[]>;
  /** the commands to run on the screen, by ask (command.ts) */
  commands?: Record<string, import("./command.ts").CommandRun>;
  /** what each install card would install, by plan (install.ts) */
  plans?: Record<string, import("./install.ts").Plan>;
  typed?: Record<string, string>;
  /** what was typed over a held mail, by the task of its card */
  edits?: Record<string, Edit>;
  /** a sign-in card: who may take over that computer, by ask, once it is known */
  signin?: Record<string, SigninWho>;
  /** what is typed for a key, by request and field. Never drawn, never sent anywhere but the Vault */
  secrets?: Map<string, string>;
  draft: string;
  /** Talk: whether a microphone is offered, and whether it is listening. */
  /** can: a voice hears this person. unset: no voice key yet, so a press on the microphone says so. */
  talk?: { can: boolean; on: boolean; unset?: boolean };
  /** Read aloud: offered, and the message being read */
  read?: { can: boolean; now?: string };
  /** messages sent from here while an agent worked (queued.ts) */
  queued?: Map<string, Waits>;
  /** the side question on the card above the box (aside.ts) */
  aside?: Aside;
  /** Files waiting on the box, by thread, and the threads whose send is out. */
  files: Record<string, File[]>;
  /** The last send that carried files: which went, how many are stored, and whether it failed. */
  upload: Record<string, { files: File[]; stored: number; failed: boolean; text?: string; had?: number }>;
  sending: Record<string, boolean>;
  /** one plain sentence when an action was refused or failed; gone at the next action */
  notice: string | null;
  /** the last send did not go through, so the notice goes with Try again */
  sendFailed?: boolean;
  /** the exact notice from that failed send, so Try again never shows beside a different one */
  failedNotice?: string | null;
  /** what is open on a message: its menu, an edit, the one being answered, the ones just deleted */
  msg?: MsgUi;
  /** the project's pause; null or absent for a chat with no project */
  pause?: PauseState | null;
  /** the id the window is opened with, and the goals of this chat that wait for Start */
  own?: string;
  drafts?: Drafts;
  /** the host clock at the last paint, for "since today 2:05 PM" */
  now?: number;
  /** a turn being written now, from the live turns read; used when the thread read carries none */
  live: LiveNow | null;
  /** who works in the replies under this chat's messages: apart from `live`, because this chat itself is free to be written in */
  under?: LiveNow[];
  crew?: Crew | null;
  /** what the log says about the work of the open chat (engine.work.view): every row and number comes from it */
  work?: WorkTruth | null;
  /** the server could not be reached on the last check: nothing here is known to be running */
  workAway?: boolean;
  /** the page open in the side: the plan, or one of the instruments */
  workPage?: "plan" | Instrument;
  /** what is open on the context page */
  context?: ContextShown;
  /** commands that go on in the background of the open chat */
  running?: Running[];
  /** what each held approval asks, by its task id, read when the card first shows */
  holds: Record<string, HoldView>;
  making?: Making | null;
  /** the links of the invitations this person allowed here (invited.ts) */
  links?: InvitedLinks;
  /** what this person is offered to let go by itself, after their yes (send-offer.ts) */
  sendOffers?: import("./send-offer.ts").SendOffers;
  /** set when a folder can be connected from the chat (folder.ts) */
  folders?: { computer: boolean };
  /** requests being read for the first time */
  checking: Record<string, true>;
  model: string;
  account: string;
  /** how hard the agent thinks in this chat, when its model knows (effort.ts); empty for the model's own default */
  effort: string;
  /** how much of the account in use is used, read when the chat opens, so a full one is said before a message is sent */
  accountUsed?: { account: string; pct: number; resetsAt?: number } | null;
  /** what each agent reply says wrote it, by message, from the recorded turn; "loading" until read, null when none is recorded */
  stamps?: Record<string, Wrote | null | "loading">;
  /** what each reply saved to memory (./kept.ts) */
  keptFacts?: Record<string, import("./queries.ts").KeptFact[]>;
  /** how full the chat is, in percent; unknown until the server has said */
  full?: number | null;
  /** the notes files of the folders the open chat is in */
  follows?: { thread: string } & Follows;
  /** the computers this chat can run on (runs-on.ts); `read` is null when they could not be read, `space` is the Space's own name */
  places?: { thread: string; read: import("./runs-on.ts").Places | null; space?: string };
  /** the chats being compacted now */
  compacting?: Set<string>;
  project: ProjectInfo | null;
  /** the person's own agent, null when they have none; absent until it is read (empty.ts) */
  mine?: { agentId: string; name: string } | null;
  /** a message that waits for the project's lead, because asking them failed or somebody else picked them first */
  unasked?: { message: string; agent: string } | null;
  /** your message that called an agent who is not in this chat (absent.ts) */
  absent?: Absent | null;
  /** failed turns whose Try again was pressed here */
  retried?: string[];
  /** wide enough for the list beside the chat */
  side: boolean;
  /** the window is wide enough for the list of threads, and whether this device has it hidden */
  sideFits?: boolean;
  listOff?: boolean;
  /** the chats of this project that came over from another tool (came-over.ts) */
  cameOver?: CameOver;
  sideDone: boolean;
  /** the side column's threads are folded away, its archived ones are shown, and the one just put away may be undone */
  threadsFolded: boolean;
  archivedOpen: boolean;
  justArchived: string;
  /** The agent whose chat this is, or one of its threads: the list stands beside it as in a project. */
  mate?: string | undefined;
  /** a thread open beside its main chat, which stands in the other window and not in `threads` */
  beside?: boolean | undefined;
}

const ICONS: Record<string, string[]> = {
  heart: ["M12 20s-8-4.9-8-10.6C4 6.4 6.1 5 8.3 5c1.6 0 2.9.9 3.7 2.2C12.8 5.9 14.1 5 15.7 5 17.9 5 20 6.4 20 9.4 20 15.1 12 20 12 20z"],
  reply: ["M9 15l-5-5 5-5", "M4 10h10a6 6 0 016 6v3"],
  down: ["M6 9l6 6 6-6"],
  // two sliders, each line broken where its knob stands
  tune: ["M4 7h8.500", "M17.500 7H20", "M4 17h2.500", "M11.500 17H20", "M12.500 7a2.500 2.500 0 1 0 5 0 2.500 2.500 0 1 0-5 0", "M6.500 17a2.500 2.500 0 1 0 5 0 2.500 2.500 0 1 0-5 0"],
  prev: ["M15 6l-6 6 6 6"],
  next: ["M9 6l6 6-6 6"],
  copy: ["M11 8.500h6a2.500 2.500 0 0 1 2.500 2.500v6a2.500 2.500 0 0 1-2.500 2.500h-6a2.500 2.500 0 0 1-2.500-2.500v-6A2.500 2.500 0 0 1 11 8.500z", "M15.500 8.500V7A2.500 2.500 0 0 0 13 4.500H7A2.500 2.500 0 0 0 4.500 7v6A2.500 2.500 0 0 0 7 15.500h1.500"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  tasks: ["M10 6h10", "M10 12h10", "M10 18h10", "M4 6l1 1 2-2", "M4 12l1 1 2-2", "M5 18h.01"],
  chats: ["M4 4.5h10a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 3v-3H4a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 4 4.5z", "M18 9h2a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 20 17h-.5v3L16 17h-5.5a1.5 1.5 0 0 1-1.5-1.5V15"],
  forum: ["M5 5.500h14a1.500 1.500 0 0 1 1.500 1.500v8a1.500 1.500 0 0 1-1.500 1.500h-8L6.500 20v-3.500H5A1.500 1.500 0 0 1 3.500 15V7A1.500 1.500 0 0 1 5 5.500z"],
  side: ["M5 5h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M14.500 5v14"],
  up1: ["M6 15l6-6 6 6"],
  plus: ["M12 5v14", "M5 12h14"],
  up: ["M12 19V5", "M5 12l7-7 7 7"],
  stop: ["M7 7h10v10H7z"],
  branch: ["M7 4v10a4 4 0 0 0 4 4h6", "M14 15l3 3-3 3", "M7 4v0"],
  model: ["M9 3v3", "M15 3v3", "M9 18v3", "M15 18v3", "M3 9h3", "M3 15h3", "M18 9h3", "M18 15h3", "M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z"],
  account: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4 20a8 8 0 0 1 16 0"],
  file: ["M7 3h7l5 5v13H7z", "M14 3v5h5"],
  mail: ["M4 6h16v12H4z", "M4 7l8 6 8-6"],
  table: ["M4 5h16v14H4z", "M4 10h16", "M10 5v14"],
  image: ["M4 5h16v14H4z", "M4 16l5-5 4 4 3-3 4 4"],
  hold: ["M12 7v5l3 2", "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z"],
  plus2: ["M12 8v8", "M8 12h8"],
  sound: ["M4 9.500h3.500L12 5.750v12.500L7.500 14.500H4z", "M15.500 9.250a4 4 0 0 1 0 5.500", "M17.750 6.750a7.500 7.500 0 0 1 0 10.500"],
  voice: ["M4 10v4", "M8 7v10", "M12 4v16", "M16 7v10", "M20 10v4"],
  mic: ["M12 3.750a2.750 2.750 0 0 1 2.750 2.750v5a2.750 2.750 0 0 1-5.500 0v-5A2.750 2.750 0 0 1 12 3.750z", "M6 11.500a6 6 0 0 0 12 0", "M12 17.500v2.750"],
  search: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M20 20l-4-4"],
  archive: ["M5 4.500h14a1.500 1.500 0 0 1 1.500 1.500v1.500A1.500 1.500 0 0 1 19 9H5a1.500 1.500 0 0 1-1.500-1.500V6A1.500 1.500 0 0 1 5 4.500z", "M5 9v8.500a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9", "M10 13h4"],
  ticks: ["M2.500 12.500l4 4L15 7.500", "M11 15.500l1 1L20.500 7.500"],
  kept: ["M7 4.500h10v15l-5-4-5 4z"],
  check: ["M5 12l5 5 9-10"], more: ["M6 12h.01", "M12 12h.01", "M18 12h.01"],
};

export const huddleSign = (): VNode =>
  h("svg", { svg: true, cls: "i hu", attrs: { viewBox: "0 0 24 24", fill: "currentColor", "fill-rule": "evenodd", "aria-hidden": "true" } }, HUDDLE_PATHS.map((d) => h("path", { svg: true, attrs: { d, fill: "currentColor", stroke: "none" } })));

export function icon(name: string): VNode {
  return h(
    "svg",
    { svg: true, cls: "i", attrs: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" } },
    (ICONS[name] ?? []).map((d) => h("path", { svg: true, attrs: { d } })),
  );
}

export function iconButton(act: string, label: string, name: string, extra?: { cls?: string; data?: Record<string, string>; attrs?: Record<string, string> }): VNode {
  return h("button", { cls: "ib" + (extra?.cls ? " " + extra.cls : ""), act, attrs: { type: "button", "aria-label": label, title: label, ...(extra?.attrs ?? {}) }, ...(extra?.data ? { data: extra.data } : {}) }, icon(name));
}

/** A name for an id, never the id: an id the room has no name for reads as a plain word ("Someone", "An agent"). Short names such as the sample's stay as they are. */
/** What a card reads of the room: enough for another screen to draw the same card. */
export type CardState = Pick<RoomState, "me" | "people" | "holds" | "checking" | "unfolded" | "picked" | "typed" | "edits" | "signin" | "secrets" | "links" | "sendOffers" | "commands" | "plans" | "folders" | "boxed" | "left" | "opened" | "seen" | "failed" | "docked">;

export const nameOf = (s: CardState, id: string): string => (id === "" ? "Someone" : id === s.me ? "You" : whoName(id, s.people.get(id)?.name));
/** What a person is called in a line: a person by their first name. An agent's name is whole, since half of it is another name ("Ivan's Assistant"). */
export const firstName = (s: CardState, id: string): string => {
  const n = nameOf(s, id);
  // "An agent" is not a name to cut down to "An"
  return s.people.get(id)?.agent || /^an? /i.test(n) ? n : (n.split(" ")[0] ?? "Someone");
};

/** The sizes the shared faces are drawn at (ui/src/v2/faces): the nearest of 16, 20, 24, 28, 32, 44. */
const FACE_PX = [16, 20, 24, 28, 32, 44];
const nearestPx = (n: number): number => FACE_PX.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));

/** An agent's face. The shared faces module draws it when the room is mounted; the initial is what shows without it. */
export function face(s: CardState, id: string, size = 28, extra = ""): VNode {
  const state = extra === "needs" || extra === "thinking" ? extra : undefined;
  const shown = nameOf(s, id);
  return h("span", { cls: "face" + (extra ? " " + extra : ""), draw: { kind: "face", id, size: nearestPx(size), name: nameOf(s, id), ...(state ? { state } : {}) }, attrs: { title: nameOf(s, id) } }, initial(shown));
}

/** Up to three faces, then +N (the shared faceStack draws it at mount). */
export const faceStack = (s: RoomState, ids: string[], size: number): VNode =>
  h("span", { cls: "faces", draw: { kind: "stack", ids, size: nearestPx(size), names: ids.map((i) => nameOf(s, i)) } }, ids.slice(0, 3).map((i) => face(s, i, size)), ids.length > 3 ? h("span", { cls: "more" }, "+" + (ids.length - 3)) : null);

/* ---------------- the head ---------------- */
const onMain = (s: RoomState): boolean => !!s.head && s.threads.some((t) => t.main && t.id === s.head?.thread.id);

/** Everything a chat can do that has no button in its head, as lines of Chat options: what is done in the chat first, the window's own last. */
function moreRows(s: RoomState): { first: VNode[]; last: VNode[] } {
  const line = (act: string, label: string, id?: string): VNode => h("button", { cls: "opt", act, attrs: { type: "button" }, ...(id ? { data: { id } } : {}) }, label);
  const agent = s.head?.solo ? s.composer?.lead : undefined;
  const win = s.hosted?.window;
  const first = [
    line("huddle", "Huddle"),
    s.hosted || !s.crowded ? line("work-side", s.hosted?.fresh ? "Work in this chat, something new" : "Work in this chat") : null,
    s.pause?.may && s.pause.live ? line("pause", "Pause") : null,
    !s.head?.solo && leads(s) ? h("button", { cls: "opt", act: "pop", data: { kind: "mark" }, attrs: { type: "button" } }, "Change icon") : null,
    agent && win ? line("win", "Chats with " + (s.people.get(agent)?.name ?? "this agent"), "chats:" + agent) : null,
    win?.forum ? line("win", "Forum", "forum") : null,
    s.head ? line("copyctx", "Copy context") : null,
  ];
  const last = [win?.fill ? line("win", win.fill, "fill") : null, win ? line("win", "Minimise", "shelve") : null];
  const there = (x: VNode | null): x is VNode => x !== null;
  return { first: first.filter(there), last: last.filter(there) };
}

const openCount = (s: RoomState): string => {
  const n = s.threads.filter((t) => !t.main && t.status !== "done").length;
  return n === 1 ? "1 thread" : n + " threads";
};

/** The one button for the list of threads, at the left where the list stands. A narrow chat has no room for the list, so there it opens as a menu under the button. */
function listButton(s: RoomState): VNode | null {
  if (s.sideFits) {
    const label = s.listOff ? "Show threads" : "Hide threads";
    return iconButton("list-toggle", label, "side", { cls: "rm-tlist", attrs: { "aria-pressed": String(!s.listOff), title: (s.listOff && !s.head?.solo ? "Show threads, " + openCount(s) + " open" : label) + " (" + LIST_KEY + ")" } });
  }
  return s.head?.solo ? null : iconButton("menu", "Threads", "side", { cls: "rm-tlist" + (s.menu.open ? " on" : ""), attrs: { "aria-haspopup": "listbox", "aria-expanded": String(s.menu.open) } });
}

/** The three dots and the panel that opens right under them. Pressed on the name instead, the panel stands under the name (index.ts places it). */
function dotsView(s: RoomState): (VNode | null)[] {
  if (!s.view || s.gone) return [];
  const more = moreRows(s);
  const panel = chatPanel(s.chat, more.first, more.last);
  const label = s.hosted?.fresh ? "Chat options, something new in the work" : "Chat options";
  const dots = sideNew(s, sideRing(s, iconButton("cmopen", label, "more", { attrs: { "aria-expanded": String(!!s.chat && !s.chat.title), "aria-haspopup": "dialog" } })));
  return [h("span", { cls: "rm-dots" }, dots, s.chat?.title ? null : panel, markPicker(s)), s.chat?.title ? panel : null];
}

export function headView(s: RoomState): VNode {
  const hd = s.head;
  if (!hd) return h("header", { cls: "rm-head" });
  const fit = s.fit;
  const same = onMain(s) || hd.thread.name === hd.project.name;
  const showTrend = fit.trend && hd.trend && hd.trend.length > 1;
  return h(
    "header",
    { cls: "rm-head", data: { centre: String(fit.centre), number: String(!!(fit.number && hd.number)), state: String(!!(fit.state && hd.state)), trend: String(!!showTrend) } },
    listButton(s),
    faceStack(s, hd.faces, 22),
    h("div", { cls: "rm-mid" },
    hd.solo ? (s.renamable === hd.thread.id ? h("button", { cls: "rm-proj solo", act: "cmtitle", attrs: { type: "button", title: "Rename" } }, hd.thread.name) : h("span", { cls: "rm-proj solo", attrs: { title: hd.thread.name } }, hd.thread.name)) : h("span", { cls: "rm-proj", attrs: { title: hd.project.name } }, fit.longName ? hd.project.name : hd.project.short),
    hd.solo || same ? null : h("span", { cls: "rm-thread", attrs: { title: hd.thread.name } }, h("b", null, hd.thread.name)),
    showTrend ? h("span", { cls: "rm-trend", attrs: { "aria-hidden": "true" } }, h("svg", { svg: true, cls: "spark", attrs: { viewBox: "0 0 44 16", width: "44", height: "16" } }, h("polyline", { svg: true, attrs: { points: sparkPoints(hd.trend ?? [], 44, 16) } }))) : null,
    fit.state && hd.state ? h("span", { cls: "rm-state" }, hd.state) : null,
    fit.number && hd.number ? h("span", { cls: "rm-num" }, hd.number) : null,
    ),
    h("div", { cls: "rm-right" }, ...dotsView(s)),
    s.menu.open ? menuView(s) : null,
  );
}


/* ---------------- the thread menu ---------------- */
function threadRow(s: RoomState, t: Thread): VNode {
  const cur = s.head?.thread.id === t.id;
  const asks = t.status === "needs" && !!t.question;
  return h(
    "div",
    { cls: "rm-trow" + (s.menu.sel === t.id ? " sel" : "") + (cur ? " cur" : "") + (t.status === "needs" ? " needs" : ""), act: "beside", data: { id: t.id }, attrs: { role: "option", id: "rm-opt-" + t.id, "aria-selected": String(s.menu.sel === t.id), tabindex: "-1" } },
    h("b", null, t.name),
    // the main chat is its name alone; a question is long, so it has a line of its own
    t.main ? null : asks ? h("span", { cls: "st ask" }, t.question) : h("span", { cls: "st" }, t.state),
    t.main ? null : faceStack(s, t.faces, 20),
    t.main ? null : h("span", { cls: "mv" }, t.moved),
    t.main || t.fixed ? null : archiveButton(t),
  );
}

export function menuView(s: RoomState): VNode {
  const g = groupThreads(s.threads, s.menu.filter);
  const filtering = s.menu.filter.trim() !== "";
  const doneOpen = s.menu.doneOpen || (filtering && g.done.length > 0);
  const main = mainOf(s.threads, s.menu.filter);
  const came = cameOverView(s, "menu");
  const none = !main && !came.length && g.needs.length + g.active.length + g.done.length === 0;
  const sel = s.menu.sel;
  // What the input holds is what the person typed to find a thread. It goes to the screen only, never to a log.
  const filterField = { id: "rm-filter", type: "text", placeholder: "Find a thread", "aria-label": "Find a thread", autocomplete: "off", role: "combobox", "aria-expanded": "true", "aria-controls": "rm-list", ...(sel ? { "aria-activedescendant": "rm-opt-" + sel } : {}), value: s.menu.filter };
  return h(
    "div",
    { cls: "rm-menu", attrs: { role: "dialog", "aria-label": "Threads" } },
    h(
      "div",
      { cls: "rm-mtop" },
      icon("search"),
      h("input", { cls: "rm-filter", attrs: filterField }),
      iconButton("thread-new", "Start a new thread", "plus"),
    ),
    h(
      "div",
      { cls: "rm-list", attrs: { id: "rm-list", role: "listbox", "aria-label": "Threads" } },
      main ? threadRow(s, main) : null,
      g.needs.map((t) => threadRow(s, t)),
      g.active.map((t) => threadRow(s, t)),
      g.done.length
        ? h("button", { cls: "rm-sec fold", act: "done", attrs: { type: "button", "aria-expanded": String(doneOpen) } }, "Done", h("span", { cls: "n" }, String(g.done.length)), icon("down"))
        : null,
      doneOpen ? g.done.map((t) => threadRow(s, t)) : null,
      archivedView(s, "menu"),
      came,
      none ? h("div", { cls: "rm-none" }, "No thread matches") : null,
    ),
  );
}

/* ---------------- messages ---------------- */
/** A person or agent this chat knows, by id or by name, with their face. */
const refName = (s: CardState) => (target: string): VNode | null => {
  const want = target.toLowerCase();
  const id = s.people.has(target) ? target : [...s.people].find(([, p]) => p.name?.toLowerCase() === want)?.[0];
  return id ? h("span", { cls: "mref" }, face(s, id, 16), nameOf(s, id)) : null;
};

function blockView(b: Block): VNode {
  switch (b.kind) {
    case "file":
      // a stored file opens where it is pressed
      if (b.src) {
        const src = b.src;
        // set on the element itself: the shared attribute check refuses data: addresses, and this one was made here from a file the server gave
        return h("button", { cls: "blk shot", act: "open-file", data: { id: b.id ?? "" }, attrs: { type: "button", title: b.name } }, h("img", { attrs: { alt: b.name }, draw: { kind: "own", paint: (el) => el.setAttribute("src", src) } }));
      }
      return h(b.id ? "button" : "div", { cls: "blk file", ...(b.id ? { act: "open-file", data: { id: b.id }, attrs: { type: "button" } } : {}) }, h("div", { cls: "bh" }, icon("file"), b.name, h("span", null, b.meta)));
    case "table":
      return h(
        "div",
        { cls: "blk tbl" },
        h("div", { cls: "bh" }, icon("table"), b.title),
        h("div", { cls: "r h" }, b.head.map((c) => h("span", null, c))),
        b.rows.map((r) => h("div", { cls: "r" }, r.map((c) => h("span", null, c)))),
      );
    case "email":
      return h("div", { cls: "blk mail" }, h("div", { cls: "bh" }, icon("mail"), b.title), h("b", null, b.subject), b.body.map((p) => h("p", null, p)));
    case "pictures":
      return h(
        "div",
        { cls: "blk pics" },
        h("div", { cls: "bh" }, icon("image"), b.title),
        h("div", { cls: "grid" }, b.items.map((it) => (h("figure", null, h("div", { cls: "ph", attrs: { role: "img", "aria-label": it.label } }), h("figcaption", null, it.label))))),
      );
    case "held":
      return h("div", { cls: "blk held" }, h("div", { cls: "bh" }, icon("hold"), b.title, h("span", null, "held until " + b.until)), h("p", null, b.what));
  }
}

export function msgView(s: RoomState, m: Message, lastMineId: string | null, choose = false): VNode {
  switch (m.k) {
    case "m": {
      const mine = m.by === s.me;
      // while it waits, the line under it has the Edit that also takes it out of the agent's queue
      const waits = mine ? queuedView(s, m.id, readers(s, m).map((id) => firstName(s, id))) : null;
      const bar = msgBar(s, m, (mine || m.sentFor === s.me) && !waits);
      const box = editing(s, m) ? editBox(s.msg?.edit?.why) : null;
      const to = m.replyTo ? quoted(s, m.replyTo) : null;
      const marks = [m.sentFor ? sentForLine(m.sentFor, s.me, (id) => nameOf(s, id)) : "", m.edited ? "Edited" : "", m.pinned ? "Pinned" : ""].filter(Boolean).join(", ");
      const mark = marks ? h("span", { cls: "rm-mark" }, marks) : null;
      if (mine) {
        const seen = m.id === lastMineId && !waits ? ticksOf(s, m) : null;
        const at = h("span", { cls: "rm-at" }, m.at);
        return h("div", { cls: "msg mine", data: { mk: m.id }, attrs: { tabindex: "-1" } }, h("div", null, to, box ?? (m.text ? h("div", { cls: "rm-said" }, at, bubble(m.text)) : null), m.blocks?.map(blockView), m.passwordHidden ? (m.modelSaw ? h("details", { cls: "rm-hid" }, h("summary", null, HIDDEN_LINE), h("div", { cls: "rm-saw" }, `${MODEL_SAW} ${m.modelSaw}`)) : h("div", { cls: "rm-hid" }, HIDDEN_LINE)) : null, h("div", { cls: "tm" }, bar, box || !m.text ? at : null, mark, seen), waits));
      }
      const stamp = s.stamps?.[m.id];
      const wrote = stamp && stamp !== "loading" ? stampWords(stamp) : "";
      return h(
        "div",
        { cls: "msg", data: { mk: m.id, agent: m.by } },
        face(s, m.by, 32),
        h("div", { cls: "bd" }, h("div", { cls: "hd" }, h("b", null, nameOf(s, m.by)), keptMark(s, m.id), h("span", { cls: "rm-at" }, m.at), mark, m.work ? workedHead(m.id, m.work, !!s.openNotes["work:" + m.id]) : null, wrote ? h("span", { cls: "rm-model" }, wrote) : null, bar), keptList(s, m.id), to, m.work ? workedView(m.id, m.work, !!s.openNotes["work:" + m.id], (id) => firstName(s, id)) : null, h("div", { cls: onlyEmoji(m.text) ? "md big" : "md" }, m.cos ? h("p", null, m.text) : mdNodes(m.text, { emoji: true, code: diagramCode, copy: true, open: true, choose, name: refName(s) })), m.cos ? cosView(m.cos, s.openNotes) : null, m.goal ? goalButtons(s, m.goal) : null, m.blocks?.map(blockView)),
      );
    }
    case "note": {
      if (m.fresh) return h("div", { cls: "fr-gap", data: { mk: m.id } });
      const open = !!s.openNotes[m.id];
      return h(
        "div",
        { cls: "notew" },
        h("button", { cls: "note" + (m.whole ? " whole" : "") + (open ? " on" : ""), act: "note", data: { id: m.id }, attrs: { type: "button", "aria-expanded": String(open) } }, m.by ? face(s, m.by, 16) : icon(m.whole ? "hold" : "check"), h("span", { cls: "nt" }, m.text), icon("down")),
        open
          ? h("dl", { cls: "noteb" }, h("dt", null, "Why"), h("dd", null, m.facts.why), h("dt", null, "Used"), h("dd", null, m.facts.used), h("dt", null, "Allowed by"), h("dd", null, m.facts.allowedBy), h("dt", null, "Checked"), h("dd", null, m.facts.checked))
          : null,
      );
    }
    case "old":
      // old answers cannot be checked, so to everyone else they are what this person wrote, under this person's name
      if (m.by !== s.me) return msgView(s, { k: "m", id: m.id, day: m.day, at: m.at, ...(m.ts !== undefined ? { ts: m.ts } : {}), by: m.by, text: m.text }, lastMineId);
      return oldView(m.id, s.oldFull?.id === m.id ? s.oldFull.words : m.old, !!s.openNotes[m.id] || !!s.spot?.at.startsWith("old:"), m.day, makingView(s));
    case "brief":
      return briefView(m, h("span", { cls: "jic" }, icon("hold")), !!s.openNotes[m.id]);
    case "job":
      return jobView(m, m.by ? face(s, m.by, 28, m.status === "on" ? "" : "needs") : h("span", { cls: "jic" }, icon("hold")));
    case "ref":
      return h("button", { cls: "ref", act: "thread", data: { id: m.thread }, attrs: { type: "button" } }, icon("branch"), h("span", null, "Continued from " + (s.threads.find((t) => t.id === m.thread)?.name ?? "another thread") + ": "), h("em", null, m.text));
    case "fail":
      // the try that is on its way: asked for here, or (after a reload) the agent is at work again under its newest failure
      if ((m.turn && s.retried?.includes(m.turn)) || (m.ways?.[0] && s.retried?.includes(m.ways[0].turn)) || (m.turn && m.by !== undefined && rowsOf(s.view?.live ?? s.live).some((r) => r.by === m.by) && s.view?.messages.at(-1)?.id === m.id))
        return h("div", { cls: "failc", attrs: { role: "status" } }, h("span", { cls: "ft" }, "Trying again"));
      return h("div", { cls: "failc", attrs: { role: "alert" } }, h("span", { cls: "ft" }, m.text, m.why ? h("span", { cls: "fw" }, " " + m.why) : null, m.step ? h("span", { cls: "fw" }, " " + m.step + ".") : null), m.go ? h("button", { cls: "undo", act: "ai", data: { at: m.go.at, go: m.go.key }, attrs: { type: "button" } }, m.go.label) : m.ai ? h("button", { cls: "undo", act: "ai", attrs: { type: "button" } }, "AI accounts") : null, ...(m.ways ?? []).map((w) => h("button", { cls: "undo", act: "way", data: { key: w.key, turn: w.turn, ...(w.steps ? { steps: w.steps } : {}) }, attrs: { type: "button" } }, w.label)), m.turn ? h("button", { cls: "undo", act: "retry", data: { turn: m.turn }, attrs: { type: "button" } }, "Try again") : null, m.fix === s.me ? h("button", { cls: "undo", act: "license", attrs: { type: "button" } }, "Enter the code") : null, m.ask && m.ask !== s.me ? h("button", { cls: "undo", act: "askowner", data: { person: m.ask }, attrs: { type: "button" } }, "Ask " + ((m.askName ?? "").split(" ")[0] || "the owner")) : null);
    case "line":
      if (m.noted) return keptLine(s, m.id);
      if (m.live) return liveLine(s, m);
      if (m.again) return againLine(m.id, m.text, m.again);
      if (m.wait) return waitLine(s, m.id, m.text, m.wait);
      if (m.post) return h("div", { cls: "ref quiet" }, h("em", null, nameOf(s, m.post.by) + " " + m.text + (m.post.back ? ". Taken back." : "")), h("button", { cls: "undo", act: "post-take", data: { id: m.post.id, on: m.post.back ? "" : "1" }, attrs: { type: "button" } }, m.post.back ? "Put back" : "Take back"));
      if (m.ran) return h("div", { cls: "ref quiet" }, h("em", null, ranLine(nameOf(s, m.ran.by), m.text, m.ran.state)), m.ran.state === "on" ? h("button", { cls: "undo", act: "ask-again", data: { rule: m.ran.rule }, attrs: { type: "button" } }, "Ask me again") : null);
      if (m.offer && m.open) return offerView(s, { ...m, offer: m.offer, open: m.open }, sideOpen(s));
      if (m.open) return h("button", { cls: "ref", act: "open-ref", data: { id: m.open.id, title: m.open.title ?? "" }, attrs: { type: "button" } }, icon(m.open.kind === "task" ? "check" : "file"), h("em", null, m.text));
      return m.thread
        ? h("button", { cls: "ref", act: "beside", data: { id: m.thread }, attrs: { type: "button" } }, icon("branch"), h("em", null, m.text))
        : h("div", { cls: "ref quiet" }, h("em", null, m.text));
    case "ask":
      return factView(m, !!s.openNotes[m.id]);
  }
}

/** A quiet line with its one button. Continue and Try now run the turn again, as a failed reply's Try again does; a button already pressed is gone. */
function waitLine(s: RoomState, id: string, text: string, way: { key: string; label: string }): VNode {
  const at = way.key.indexOf(":");
  const kind = at < 0 ? way.key : way.key.slice(0, at);
  const rest = way.key.slice(at + 1);
  const [act, data]: [string, Record<string, string>] =
    kind === "continue_turn" ? ["retry", { turn: rest }] : kind === "undo_trash" ? ["untrash", { id, files: rest }] : kind === "unlock_vault" ? ["unlock", {}] : kind === "allow_changes" ? ["allowchanges", { id, change: rest }] : ["onserver", { id }];
  const pressed = s.retried?.includes(data["turn"] ?? data["id"] ?? "") === true;
  return h("div", { cls: "ref quiet" }, h("em", null, text), pressed ? null : h("button", { cls: "undo", act, data, attrs: { type: "button" } }, way.label));
}

function repliesView(s: RoomState, r: Replies, mine: boolean): VNode {
  const names = r.by.map((id) => (id === s.me ? "you" : nameOf(s, id)));
  return h("button", { cls: "rm-replies" + (mine ? " mine" : "") + (r.waits ? " ask" : ""), act: "beside", data: { id: r.thread }, attrs: { type: "button" } }, repliesLine(r, names));
}

function goingView(up: RoomState["upload"][string]): VNode {
  const shown = up.files.map((f) => {
    const c = chipOf(f);
    return c.src ? h("img", { cls: "rm-goimg", attrs: { alt: c.name }, draw: { kind: "own", paint: (el) => el.setAttribute("src", c.src as string) } }) : h("span", { cls: "v-chip" }, h("span", null, c.name));
  });
  const count = up.files.length > 1 && up.stored < up.files.length ? `Uploading ${up.stored + 1} of ${up.files.length}` : null;
  return h("div", { cls: "msg mine", data: { mk: "going" } }, h("div", null, h("div", { cls: "rm-gofiles" }, shown), up.text ? bubble(up.text) : null, h("div", { cls: "tm", attrs: { role: "status" } }, count, ticks("sending"))));
}

export function listView(s: RoomState): VNode {
  const v = s.view;
  if (!v) return h("div", { cls: "rm-conv" }, s.lost || s.gone ? h("p", { cls: "rm-empty", attrs: { role: "alert" } }, s.lost ?? SHUT) : firstWords(s.first ?? []));
  const mine = v.messages.filter((m) => m.k === "m" && m.by === s.me);
  const lastMineId = mine[mine.length - 1]?.id ?? null;
  const waits = waitingForLead(s);
  const pick = optionsIn(v.messages, unsent(v.thread.id, s.me).length > 0)?.id;
  const out: VNode[] = [];
  let cut = -1; // where the latest fresh start stands
  let from = 0; // where the talk that is being listed starts
  const rows = layout({ ...v, messages: settled(withOlder(s.back, v.messages), (t) => s.holds[t]?.result, (t) => s.holds[t]?.again) });
  for (const e of rows) {
    if (e.kind === "day") out.push(h("div", { cls: "day", data: { key: e.key, day: e.label } }, h("b", null, e.label), e.at ? " " + e.at : null));
    else if (e.kind === "since") out.push(h("div", { cls: "since", data: { key: e.key } }, h("span", null, "Since you were here")), ...(s.catchup?.thread === v.thread.id ? [h("p", { cls: "rm-catchup" }, s.catchup.line)] : []));
    else {
      const line = e.msg.k === "note" && e.msg.fresh ? e.msg : null;
      if (line) {
        const above = nameAbove(line.text);
        if (above) out.splice(from, 0, h("div", { cls: "fr-name", data: { key: "name:" + line.id } }, above));
        cut = out.length;
        from = cut + 1;
      }
      out.push(...(s.msg?.gone[e.msg.id] ? [goneRow(s, e.msg.id)].filter((n) => n !== null) : [msgView(s, e.msg, lastMineId, e.msg.id === pick)]));
      if (e.msg.k === "m" && e.msg.replies) out.push(repliesView(s, e.msg.replies, e.msg.by === s.me));
      const kids = kidsView(s, e.msg.id);
      if (kids) out.push(kids);
      if (s.absent?.message === e.msg.id) out.push(absentView(s, s.absent));
      if (waits === e.msg.id) out.push(unledView(s));
      else if (s.unasked?.message === e.msg.id) out.push(unaskedView(s, s.unasked.agent));
    }
  }
  const kept = unsent(v.thread.id, s.me);
  const held = (s.saying ?? []).filter((e) => e.thread === v.thread.id && !kept.some((k) => k.key === e.key));
  for (const e of [...held, ...kept]) {
    if (said(v, s.me, e.text) > (e.had ?? 0)) continue;
    out.push(h("div", { cls: "msg mine", data: { mk: "unsent-" + e.key } }, h("div", null, bubble(e.text), h("div", { cls: "tm", attrs: { role: "status" } }, ticks("sending")))));
  }
  // a message with files shows at once, with its pictures from this computer, while they go up
  const going = s.sending[v.thread.id] ? s.upload[v.thread.id] : undefined;
  if (going && said(v, s.me, going.text ?? "") <= (going.had ?? 0)) out.push(goingView(going));
  // the reply being written; what else an agent does stands under it (work-side.ts)
  const work = underChat(s);
  const working = rowsOf(v.live ?? s.live);
  for (const live of working) {
    if (!live.words) continue;
    const who = face(s, live.by, 32, "thinking");
    const many = working.length > 1 || new Set([...(s.threads.find((t) => t.id === v.thread.id)?.faces ?? v.thread.faces), live.by]).size > 1;
    const name = many ? h("div", { cls: "hd" }, h("b", null, nameOf(s, live.by)), writingDots()) : null;
    const words = h("div", { cls: "md livet" }, mdNodes(live.words, { emoji: true, code: diagramCode, open: true, name: refName(s), streaming: true }));
    out.push(h("div", { cls: "msg live", data: { agent: live.by }, attrs: { role: "status" } }, who, h("div", { cls: "bd" }, name, words, many || work ? null : h("div", { cls: "livew" }, writingDots()))));
  }
  const shown = cut < 0 ? out : [h("div", { cls: "fr-old" }, out.slice(0, cut)), out[cut]!, h("div", { cls: "fr-now" }, out.slice(cut + 1))];
  const more = beforeOf(s.back, v) === null ? null : h("button", { cls: "rm-earlier", act: "earlier", attrs: { type: "button" } }, "Show earlier messages");
  return h("div", { cls: "rm-conv" }, more, out.length ? shown : work ? null : emptyView(s), work);
}

/* ---------------- the decision card and the composer ---------------- */
/** Said on a card or bar whose words changed while it waited. */
export const changedChip = (): VNode => h("span", { cls: "chg", attrs: { role: "status" } }, "Changed");
/** Old values that have no new one to stand beside. */
export const oldValues = (was: readonly { text: string }[]): VNode[] => was.map((x) => h("s", { cls: "was" }, x.text));

/** What the person reads before Allow: who it goes to, what it says, when, the lines of an edit, the whole address of a page. */
export function holdDetail(hv: HoldView, open: boolean, editor: VNode | null): { node: VNode | null; hidden: number } {
  let hidden = 0;
  const cut = (text: string): string => {
    if (open) return text;
    const f = fold(text);
    hidden += f.hidden;
    return f.hidden ? f.head + "\u2026" : text;
  };
  const lines = hv.diff?.lines ?? [];
  const seen = open ? lines : lines.slice(0, FOLD_LINES).map((l) => ({ ...l, text: cut(l.text) }));
  if (!open) for (const l of lines.slice(FOLD_LINES)) hidden += l.text.length;
  // old values not yet shown beside a new one; the two lines at the top of the card show their own
  const old = (hv.was ?? []).filter((x) => x.label !== "title" && x.label !== "what");
  const oldAt = (label: string): VNode[] => {
    const mine = old.filter((x) => x.label === label);
    for (const x of mine) old.splice(old.indexOf(x), 1);
    return oldValues(mine);
  };
  const row = (label: string, text: string, cls = ""): VNode => {
    const before = oldAt(label);
    return h("div", { cls: "hrow" + (cls ? " " + cls : "") }, h("span", { cls: "hl" }, label), h("span", { cls: "ht" }, before.length ? h("mark", null, text) : text, before));
  };
  const parts = [
    // in the editor, To, Cc, Subject and the words stand whole and can be changed; the rows left are what it cannot
    !editor && hv.to.length ? row("To", cut(hv.to.join(", "))) : null,
    ...(hv.copies ?? []).filter((r) => !editor || r.label !== "Cc").map((r) => row(r.label, cut(r.text))),
    !editor && hv.subject ? row("Subject", cut(hv.subject)) : null,
    hv.when ? row("When", hv.when) : null,
    // the whole of it, at its full height: a person reads all of what they allow
    !editor && hv.body ? h("div", { cls: "hrow" }, h("span", { cls: "hl" }, "Says"), h("span", { cls: "ht hbody" }, cut(hv.body), oldAt("Says"))) : null,
    ...hv.rows.map((r) => row(r.label, cut(r.text), r.whole ? "whole" : "")),
    hv.address ? row("Address", cut(hv.address), "addr") : null,
    seen.length
      ? h("div", { cls: "hrow diff" }, seen.map((l) => h("span", { cls: "dl " + l.kind }, h("i", null, l.kind === "add" ? "+" : "−"), l.text)), hv.diff?.more ? h("span", { cls: "hl" }, "+" + hv.diff.more + " more") : null)
      : null,
    hv.note ? h("div", { cls: "hnote" }, hv.note) : null,
  ].filter((x) => x !== null);
  // what is no longer asked at all still shows, crossed out
  parts.push(...old.map((x) => h("div", { cls: "hrow" }, h("span", { cls: "hl" }, x.label), h("span", { cls: "ht" }, oldValues([x])))));
  return { node: parts.length || editor ? h("div", { cls: "hold" }, editor, parts) : null, hidden };
}

/** A command: one plain sentence, and the command itself for whoever wants to read it. Nobody has to, to answer. */
function commandDetail(hv: HoldView, id: string, agent: string): VNode {
  const c = hv.command!;
  const what = c.does.deletes && c.does.sends ? "It deletes things and sends something out. " : c.does.deletes ? "It deletes things. " : c.does.sends ? "It sends something out. " : c.does.unread ? "Vyre cannot tell what it does. " : "";
  const where = what + (c.computer ? `It runs on ${c.computer}.` : c.own ? "It runs on your own computer." : `It runs where ${agent} is working.`);
  const rows = hv.rows.map((r) => h("div", { cls: "hrow" }, r.label === "Command" ? null : h("span", { cls: "hl" }, r.label), h("span", { cls: "ht" }, r.text)));
  return h(
    "div",
    { cls: "hold" },
    h("p", { cls: "cmdsay" }, where),
    // the agent's own claim: labelled as its words, and under Vyre's sentence, never in its place
    c.why ? h("p", { cls: "cmdwhy" }, `${agent} says: ${c.why}`) : null,
    hv.note ? h("div", { cls: "hnote" }, hv.note) : null,
    rows.length ? h("details", { cls: "cmdsee", data: { key: `cmd-${id}` } }, h("summary", null, "See the command"), h("div", { cls: "cmdall", attrs: { tabindex: "0" } }, rows)) : null,
  );
}

/** Who asks, on top of every card that waits: the face and the name beside it. */
export const askBy = (s: CardState, id: string): VNode => h("div", { cls: "askby" }, face(s, id, 32, "needs"), h("span", null, nameOf(s, id)));

/** One card, whichever kind, in the colour of the agent who asks, with the cross that sets it aside. */
export function askView(s: CardState, a0: Extract<Message, { k: "ask" }>): VNode {
  const hold = a0.task ? s.holds[a0.task] : undefined;
  const by = hold?.need?.by ?? hold?.connect?.by ?? hold?.access?.by ?? a0.by;
  const drawn = askParts(s, a0);
  // a command card has its No: a cross beside it would be a second way to say nearly the same
  const cross = hold?.command && a0.no ? null : crossOf(s, a0);
  // under the title: what kind of thing it is, else who asks (the shell drops it when the title already says who)
  return vak(cross ? { ...drawn, children: [...drawn.children, cross] } : drawn, by, hold?.mail && !a0.turnOn ? "Email" : nameOf(s, by), hold?.urgent);
}

function askParts(s: CardState, a0: Extract<Message, { k: "ask" }>): VNode {
  if (a0.q) return questionView(s, a0, a0.q, askBy(s, a0.by));
  if (a0.install) return installView(s, a0, askBy(s, a0.by));
  const hold = a0.task ? s.holds[a0.task] : undefined;
  if (hold?.need) return needView(s, a0, hold.need, firstName(s, hold.need.by), askBy(s, hold.need.by));
  if (hold?.connect) return connectView(s, a0, hold.connect, firstName(s, hold.connect.by), hold.connect.admin ? nameOf(s, hold.connect.admin) : "", askBy(s, hold.connect.by));
  if (hold?.voice) return talkKeyView(a0, hold.voice, firstName(s, a0.by), askBy(s, a0.by));
  if (hold?.access) return accessView(a0, hold.access, firstName(s, hold.access.by), askBy(s, hold.access.by));
  // as drawn: the yes says what will happen ("Create"), the no says No
  const verb = hold && !hold.yes && a0.yes === "Allow" ? askVerb(hold.question) : null; // words a card brings of its own stay
  const a = hold ? { ...a0, question: hold.question, what: hold.what, yes: hold.yes ?? verb ?? a0.yes, no: (verb || hold.yes === "Send") && a0.no ? "No" : a0.no } : a0;
  const editor = hold?.mail && a.task && !a.turnOn ? editorView(a.task, hold.mail, s.edits?.[a.task], () => null) : null;
  // a held mail, as drawn: the no is one short word, and a line says the words can be changed where they stand
  const no = editor && a.no ? "No" : a.no;
  const detail = !hold ? null : hold.command ? { node: commandDetail(hold, a.id, firstName(s, a.by)), hidden: 0 } : holdDetail(hold, !!(a.task && s.unfolded?.[a.task]), editor);
  // a command that deletes, sends or cannot be read is a press and hold, whatever its title says
  const does = hold?.command?.does;
  const held = needsHold(a.question) || !!(does && (does.deletes || does.sends || does.unread));
  // the yes is offered only once everything it covers can be read; until then the same place opens it
  const first = hold?.gone
    ? h("button", { cls: "do", attrs: { type: "button", disabled: "" } }, a.yes)
    : detail?.hidden && a.task
      ? h("button", { cls: "do", act: "unfold", data: { id: a.task }, attrs: { type: "button", "aria-expanded": "false" } }, showAllLabel(detail.hidden))
      : held
        ? h("button", { cls: "do hold", act: "answer", data: { key: `yes:${a.id}:${hold?.changed ?? 0}`, id: a.id, answer: "yes", hold: "7" }, attrs: { type: "button" } }, h("i", null), h("span", null, a.yes === "Allow" ? "Hold to allow" : "Hold to " + a.yes.charAt(0).toLowerCase() + a.yes.slice(1)))
        : h("button", { cls: "do", act: "answer", data: { key: `yes:${a.id}:${hold?.changed ?? 0}`, id: a.id, answer: "yes" }, attrs: { type: "button" } }, a.yes);
  return h(
    "div",
    { cls: "askc", data: { ask: a.id } },
    askBy(s, a.by),
    h(
      "div",
      null,
      hold?.changed ? changedChip() : null,
      h("b", null, hold?.title ?? asQuestion(a.question)),
      oldValues((hold?.was ?? []).filter((x) => x.label === "title")),
      h(
        "div",
        { cls: "askwords", attrs: { tabindex: "0" } },
        a.what || a.price ? h("span", null, a.what + (a.what && a.price ? " " : "") + (a.price ?? "")) : null,
        oldValues((hold?.was ?? []).filter((x) => x.label === "what")),
        detail?.node ?? null,
        a.in ? threadLink(a.in) : null,
        a.plan ? h("ol", { cls: "plan" }, a.plan.steps.map((t) => h("li", null, t))) : null,
      ),
      // shown by read-gate.ts in Allow's place while words are still below
      hold?.gone ? h("p", { cls: "askwhy", attrs: { role: "status" } }, hold.gone) : null,
      a.task && s.failed?.[a.task] ? h("p", { cls: "askwhy", attrs: { role: "status" } }, s.failed[a.task]!) : null,
      h("div", { cls: "prb" }, first, h("button", { cls: "do", data: { readon: "1" }, attrs: { type: "button", hidden: "" } }, "Read to the end"), no ? (hold?.gone ? h("button", { cls: "undo", attrs: { type: "button", disabled: "" } }, no) : h("button", { cls: "undo", act: "answer", data: { id: a.id, answer: "no" }, attrs: { type: "button" } }, no)) : null, editor && !hold?.gone ? h("span", { cls: "edhint" }, "Tap the text to edit") : null, hold?.always && !held && !hold.gone && !detail?.hidden && !a.turnOn ? alwaysMore(a.id, hold.always.label) : null),
    ),
  );
}

/** The card's "...": end this kind of ask. Never on a press that must be held. */
const alwaysMore = (id: string, label: string): VNode =>
  h("details", { cls: "askmore", data: { key: `more-${id}` } }, h("summary", { attrs: { "aria-label": "More", title: "More" } }, "\u22ef"), h("button", { attrs: { type: "button" }, act: "answer", data: { id, answer: "always", always: "1" } }, label));

/** The bar Cmd F opens. The count is written by the mount, which is who sees the words on the page. */
export function findView(s: RoomState): VNode | null {
  const f = s.find;
  if (!f) return null;
  const hd = s.head;
  const where = "Find in " + (!hd ? "this chat" : hd.solo || !onMain(s) ? hd.thread.name : hd.project.name);
  return h(
    "div",
    { cls: "rm-find", attrs: { role: "search" } },
    icon("search"),
    h("input", { attrs: { id: "rm-seek", type: "text", placeholder: where + ": a word, a name, a number", "aria-label": where, autocomplete: "off", spellcheck: "false" } }),
    h("span", { cls: "n", attrs: { id: "rm-fcount", "aria-live": "polite" }, data: { ...(f.loading ? { loading: "1" } : {}), ...(f.failed ? { failed: "1" } : {}) } }),
    iconButton("findnext", "Earlier", "up1", { attrs: { id: "rm-fup" } }),
    iconButton("findprev", "Later", "down", { attrs: { id: "rm-fdown" } }),
    h("button", { cls: "done", act: "findclose", attrs: { id: "rm-fdone", type: "button" } }, "Done"),
  );
}

export function roomView(s: RoomState): VNode {
  return h("div", { cls: "rm" + (s.side ? " has-side" : "") + (sideOpen(s) && !s.hosted ? " has-work" : "") }, headView(s), findView(s), chapterMarks(s), s.side ? sideView(s) : null, h("div", { cls: "rm-scroll", attrs: { id: "rm-scroll" } }, dateView(s), listView(s)), s.lost === SHUT || (s.gone && !s.view) ? null : composerView(s), s.hosted ? null : sidePanel(s));
}

export { COMPOSER_NAME_AT, rowOrder };
export { placeholderFor } from "./composer.ts";
