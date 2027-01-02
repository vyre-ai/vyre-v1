// Every piece of data the room reads and every action it takes. Text in these shapes comes from outside: the view sets it as text only.
import type { AskTask } from "./ask-task.ts";
import type { FollowedFile } from "./folder-notes.ts";
import type { CapMap } from "../../../../generated/types.ts";
import type { SlashAction } from "../at-list.ts";

import type { HomeSaid, HomeSayIn } from "../home-say.ts";
import type { Invited } from "./invited.ts";
import type { OldChat } from "../shell/chat-list.ts";
import type { GoOnIn } from "../go-on.ts";
import type { ProjectList } from "./make-project.ts";
import type { OldArchiveMessage, OldWords } from "./old-words.ts";
import type { Replies } from "./replies.ts";
import type { PauseState } from "../pause.ts";
import type { WorkTruth } from "./work-truth.ts";

export type ThreadStatus = "needs" | "active" | "done";

/** One chat a message may be forwarded to, and who can read it there before it goes. */
export interface ForwardTarget {
  id: string;
  name: string;
  /** who reads it there, by id: you first when a known group of people reads it */
  readers: string[];
  /** open to everyone in the company or everyone in the project */
  open?: "space" | "project";
}

export interface Person {
  id: string;
  name: string;
  /** a #rrggbb colour for the face; anything else is ignored */
  color?: string;
  agent: boolean;
  /** somebody else's own agent, or one you may not use: named where it wrote, never offered */
  closed?: boolean;
}

export interface Thread {
  /** the Space hides confidential information from the AI and this chat was turned off */
  hidingOff?: true;
  id: string;
  name: string;
  status: ThreadStatus;
  /** one line of state, written by code: "Waiting for your OK", "Otto is writing 6 creatives", "Done yesterday" */
  state: string;
  /** the open question, for a thread that needs you */
  question?: string;
  /** who is at work in it */
  faces: string[];
  /** the people in a chat that has no agent in it: with one besides you, the chat is named for them */
  people?: string[];
  /** when it last moved: "2 min", "yesterday" */
  moved: string;
  /** when it last moved and when it ended, in ms since the epoch. When given, the room writes `moved` and the "Done ..." state from them with the host clock. */
  movedTs?: number;
  closedTs?: number;
  /** how many messages the person has not read in it; the room draws "Since you were here" before the first of them */
  unread?: number;
  /** put away: it is off the lists, under "Archived", until brought back */
  archived?: boolean;
  /** a thread under a message: it goes with its chat and cannot be put away on its own */
  fixed?: true;
  /** the project's main chat: always there, listed first */
  main?: boolean;
  /** who leads it */
  lead?: string;
  /** when it was started, ms: a thread nobody started from a message stands under the last one said before it */
  startedTs?: number;
  /** the imported conversation this chat went on from, when it came from another tool */
  oldChat?: string;
  /** the message it was started from, so it shows right under it */
  from?: { thread: string; message: string };
  /** an agent is at work in it now */
  working?: boolean;
}

export interface ProjectInfo {
  id: string;
  name: string;
  /** the id of its main chat, when it has one */
  main: string | null;
  lead: string;
  /** the agents on it */
  team: string[];
  /** its icon (lib/project-marks.ts); the folder when unset */
  mark?: string;
  /** who leads it, people and agents */
  managers?: string[];
  /** how many files are in its folder; null when not known */
  files: number | null;
  /** the folder its files are in, when it is known: what Files opens */
  folderId?: string;
  /** it has no goal, and you may give it one */
  noGoal?: true;
  /** the agent that leads its goal, in the goal's own chat and not here; unset when its goals have different leads */
  goalLead?: string;
  /** its main chat is refused to this person */
  shut?: true;
}

export interface RoomHead {
  project: { id: string; name: string; short: string };
  faces: string[];
  /** "3 of 10 demos booked" */
  number?: string;
  /** one word or two: "on pace", "needs you" */
  state?: string;
  trend?: number[];
  thread: { id: string; name: string };
  /** a chat that belongs to no project: the head is its name alone, with no thread menu */
  solo?: boolean;
}

export type Block =
  | { kind: "file"; name: string; meta: string; id?: string; /** a picture, as a data: address, seen in the chat itself */ src?: string }
  | { kind: "table"; title: string; head: string[]; rows: string[][] }
  | { kind: "email"; title: string; subject: string; body: string[] }
  | { kind: "pictures"; title: string; items: { label: string; src?: string }[] }
  | { kind: "held"; title: string; what: string; until: string };

export interface Item {
  id: string;
  /** the day this item belongs to, as said to a person: "Yesterday", "Today". The day marker is drawn before the first item of each day. */
  day: string;
  at: string;
  /** when it happened, in ms since the epoch. When given, the room writes `day` and `at` from it in the Space's time zone. */
  ts?: number;
}

/** Done without asking, because this person said "Always allow": the rule, the agent, and whether the rule still stands. */
export interface Ran {
  rule: string;
  by: string;
  state: "on" | "off" | "unknown";
}

export type Message =
  | (Item & { k: "m"; work?: Worked; /** when its agent saved something to memory (./kept.ts) */ saved?: { from: number; to: number }; by: string; /** the person whose automation sent it, when an agent wrote the words */ sentFor?: string; text: string; blocks?: Block[]; /** the Chief of Staff said this by itself (./cos-note.ts) */ cos?: import("./cos-note.ts").CosNote; /** the drafted goal this message is about: it opens it, where Start is */ goal?: string; seenBy?: string[]; /** the answers in the thread under it */ replies?: Replies; /** the agents this message calls by name */ calls?: string[]; /** it reached somebody by name (the server names the writer's own Assistant on it when nobody leads), or is a copy from a thread */ taken?: boolean; /** who gave it a heart */ hearts?: string[]; pinned?: boolean; edited?: boolean; /** the message it answers */ replyTo?: string; /** the model got it with a password taken out */ passwordHidden?: boolean; modelSaw?: string; /** its place in the chat, once the server has it: Read aloud asks by it */ seq?: number })
  | (Item & { k: "note"; by?: string; /** the line of a fresh start (../fresh.ts) */ fresh?: true; /** a line a yes answers: shown whole */ whole?: true; text: string; facts: { why: string; used: string; allowedBy: string; checked: string } })
  | (Item & { k: "ask"; by: string; question: string; what: string; yes: string; no: string; price?: string; task?: string; answered?: "yes" | "no"; /** the question that turns an agent's tools on: its yes is `room.turnon` */ turnOn?: true; /** a key the agent is missing; `task` is the Vault's request */ need?: true; /** a service an agent wants to use; `task` is the Vault's request */ connect?: true; /** an app or skill to install; `task` is the plan */ install?: true; /** somebody asks for access; `task` is the server's request */ access?: true; /** held in the person own Chrome; `task` names the held item */ chrome?: import("./chrome-card.ts").Held; /** Talk has no voice key */ voice?: { provider: string; scope: "mine" | "space" }; q?: Question; /** a plan waiting for a yes: its steps */ plan?: { id: string; steps: string[]; /** the request the plan opened */ task?: string }; /** asked in this thread, under the chat that shows the card */ in?: string })
  | (Item & { k: "ref"; text: string; thread: string })
  /** a job an agent made here (job.ts); `status` is read now, and missing when it cannot be */
  | (Item & { k: "job"; by?: string; job: string; name: string; body: string; status?: "on" | "off" | "draft" | "paused" })
  /** the words of a chat from another tool, where it goes on in Vyre */
  | (Item & { k: "old"; by: string; text: string; old: OldWords })
  /** the job an automation gave an agent: `text` is the whole brief and `goal` the job itself (./job-brief.ts) */
  | (Item & { k: "brief"; by: string; text: string; goal: string })
  /** a quiet line: a handover, subagents, or "Moved here from ..." (it opens the other thread when it names one) */
  | (Item & { k: "line"; text: string; /** the picture a browser step took (./signin.ts draws it small) */ shot?: { fileId: string; src?: string }; /** the one fact it says was saved to memory (./kept.ts) */ noted?: KeptFact; /** a wait for a full AI account (account-full.ts) */ full?: { turn: string; until: string; name: string; account: string; by: string }; /** the one thing to press on a line that waits (status.ts) */ wait?: { key: string; label: string }; /** a card that was put off: it has a button that opens it again */ again?: true | "away"; /** the request for a yes it is about */ request?: string; /** it only says who answered a request: folded into that request's own line (answered.ts) */ answeredBy?: { request: string; by: string }; /** the agent whose live browser this line is a picture of */ live?: string; thread?: string; /** what an agent opened beside the chat: pressing the line opens it */ open?: { kind: string; id: string; title?: string; close?: boolean }; /** the person it was opened for */ for?: string; /** offered, not opened: a card with the reason and a button */ offer?: { why: string; page?: true }; /** what an agent posted for others: the line names it and has Take back */ post?: { id: string; by: string; back: boolean }; /** what an agent did without asking under the person's own rule (ran.ts) */ ran?: Ran })
  /** a turn that ended without a reply: what happened in plain words, why, and the turn to try again when it can be */
  | (Item & { k: "fail"; by?: string; /** the server's next step, said when no button on the card does it */ step?: string; /** the reply's own ways out: the Vault, the model menu, Install, run it somewhere else */ ways?: { key: string; label: string; turn: string; steps?: string }[]; text: string; why?: string; turn?: string; fix?: string; ask?: string; askName?: string; ai?: true; /** the one account that failed: its button opens it in Settings, AI accounts */ go?: { key: "replace_key" | "sign_in"; label: string; at: string } });

/** A reply being written: the line that says what is going on, the words so far, and the steps so far. */
/** One entry of what an agent did in a turn: a paragraph of thinking (the asker is the only one sent any), a step, or what a person wrote meanwhile. Ids stay the same while it grows. */
export type FlowItem =
  | { k: "thought"; id: string; at: number; text: string }
  | { k: "step"; id: string; label: string; state: "live" | "done" | "failed" | "waiting" | "stopped"; at?: number; ms?: number; more?: string; cmd?: true }
  | { k: "you"; id: string; at: number; who: string; text: string };

export interface LiveNow {
  by: string;
  text: string;
  words?: string;
  steps?: { label: string; state: "live" | "done" | "failed" | "waiting" | "stopped"; /** something a person wrote while it worked, not a step of the agent */ you?: true; /** what it touched, shown when the steps are opened; only the person who asked is sent it */ more?: string }[];
  /** what the AI is thinking, when it sends that; only the person who asked is sent it, and it is never saved */
  thought?: string;
  /** where it is on its steps: the one running, else the last one */
  now?: string;
  /** when the turn started, ms on this device's clock */
  began?: number;
  /** all it did so far, in the order it happened */
  flow?: FlowItem[];
  /** the other agents at work in this chat at the same time */
  also?: LiveNow[];
  /** the replies it works in, when that is not the open chat: its Stop goes there */
  thread?: string;
}

/** One helper or teammate still at it; `chat` when it has a chat of its own to open. */
export interface CrewMember {
  id: string;
  agent: string;
  title: string;
  state: "working" | "needs_you";
  step?: string;
  chat: boolean;
  /** an agent asked in to help, not a helper made for one job */
  mate?: boolean;
}

/** Everything working under a chat: the counts are of all of them, the members only those still at it. */
export interface Crew {
  total: number;
  done: number;
  working: number;
  needs: number;
  members: CrewMember[];
}

/** A finished reply's work: how long it took, and each step with what it did. */
export interface Worked {
  secs: number;
  steps: { title: string; did: string; /** who wrote it, when it is what a person wrote while it worked */ from?: string; /** how many steps this one line stands for, when more than one */ n?: number; /** such a line said as one step, so the line under the reply does not count them a second time */ one?: string; /** it did not work */ failed?: true; /** what it touched, when that is a thing a press opens */ ref?: string }[];
}

/** One thing an agent saved to memory about the person reading. */
export interface KeptFact { id: string; text: string; at: number; /** the chat it was saved in, when it says so */ thread?: string; /** taken back here */ gone?: true }

export interface ThreadView {
  thread: Thread;
  messages: Message[];
  /** there is more before these: the number to read before (room.older) */
  older?: number;
  /** the id of the first item that is new since the person was last here */
  since?: string;
  /** the live line: an agent is working */
  live?: LiveNow;
}

export interface Composer {
  lead: string;
  /** whose model and account these are: the lead, or who answers when nobody leads */
  agent?: string;
  /** the lead the menu was read for: with another one, `agent` is no longer true */
  agentFor?: string;
  /** the colleague the box writes to, in a chat between two people */
  to?: string;
  models: { id: string; name: string; provider?: string; isDefault?: boolean; /** the thinking levels this model knows (effort.ts) */ efforts?: string[]; defaultEffort?: string }[];
  /** driver is the company's; code and why say why one cannot run here */
  accounts: { id: string; name: string; sub: string; provider?: string; providerId?: string; driver?: string; code?: string; why?: string }[];
  model: string;
  account: string;
}

/** The two lists of the composer for one chat and the agent written to, with the chat's thinking level and how much of the account is used. */
export type Brain = Pick<Composer, "agent" | "models" | "accounts" | "model" | "account"> & { effort?: string; used?: { pct: number; resetsAt?: number } | null; /** the account's own list is still on its way: ask again with `wait` */ coming?: true };

/** Which model wrote a reply, and how hard it thought, read from the turn recorded for that message. */
export interface Wrote { /** empty when the engine never said */ model: string; effort?: string; /** the computer or server it was written on, when that was recorded */ on?: string }

export interface Queries {
  /** whether the project runs or is paused (pause.ts); null where there is nothing to pause */
  "room.pause": { in: { project: string }; out: PauseState | null };
  "room.head": { in: { project: string; thread: string }; out: RoomHead };
  "room.threads": { in: { project: string }; out: Thread[] };
  /** the project behind a window's id, and what hangs off it (project-data.ts) */
  "room.goalcount": { in: { projectId: string }; out: number | null };
  "room.goalstates": { in: { projectId: string }; out: { status: string; lead?: string }[] | null };
  "room.goal": { in: { id: string }; out: { projectId?: string; lead?: string } | null };
  "room.record": { in: { projectId: string }; out: { name: string; recordId?: string; channelId?: string; folderId?: string; lead?: string; mark?: string } | null };
  /** on: a voice hears this person; unset: nobody added a voice key yet; off: this person turned Talk off */
  "room.talk": { in: undefined; out: "on" | "unset" | "off" };
  /** is there a voice that speaks: Read aloud is offered only then */
  "room.speaks": { in: undefined; out: boolean };
  "room.here": { in: { thread: string }; out: { agents: string[]; channel?: string } | null };
  /** the project this channel belongs to, and whether you may change who is on it */
  "room.channel_project": { in: { channel: string }; out: { id: string; mayAdd: boolean } | null };
  "room.may_add": { in: { channel: string; me: string }; out: boolean | null };
  /** the person's own agent: it answers them in a project nobody leads */
  "room.skills": { in: { agentId: string }; out: SlashAction[] };
  "room.assistant": { in: void; out: { agentId: string; name: string } | null };
  "room.channel": { in: { channelId: string }; out: { thread: string; lead?: string } | null };
  /** the chats filed in this project that came over from another tool and nobody has gone on with yet */
  "room.old_chats": { in: { projectId: string }; out: OldChat[] };
  "room.team": { in: { projectId: string }; out: string[] | null };
  /** who leads the project, people and agents: they may change its icon */
  "room.managers": { in: { projectId: string }; out: string[] | null };
  "room.filecount": { in: { folderId: string }; out: number | null };
  "room.agent.threads": { in: { agentId: string; name: string; tzOffsetMin: number }; out: Thread[] };
  "room.project.threads": { in: { projectId: string; tzOffsetMin: number }; out: Thread[] };
  "room.aside": { in: { thread: string }; out: { answer?: string; failed?: boolean } };
  "room.thread": { in: { thread: string }; out: ThreadView };
  /** what was said before the newest messages, a page at a time, oldest first; `before` is null at the start of the chat */
  "room.older": { in: { thread: string; before: number }; out: { messages: Message[]; before: number | null } };
  /** the whole old chat of an imported conversation, each message keeping its import id */
  "room.old_full": { in: { conversationId: string }; out: { messages: OldArchiveMessage[] } };
  /** the one page of this chat, to paste elsewhere */
  "room.brief": { in: { thread: string }; out: string };
  /** the notes files the chat follows, outermost folder first (folder-notes.ts) */
  "room.folder_notes": { in: { thread: string }; out: FollowedFile[] };
  /** the computers this chat can run on (runs-on.ts) */
  "room.places": { in: { thread: string; agent: string }; out: import("./runs-on.ts").Places };
  /** the Space's own name, which its server is called by */
  "room.space": { in: Record<string, never>; out: { name: string } };
  "room.full": { in: { thread: string; agent: string }; out: { pct: number } | null };
  /** who answers this person here, as the AI menu needs it: "" when nobody who is here does */
  "room.answering": { in: { thread: string; agent: string }; out: string };
  "room.brain": { in: { thread: string; agent: string; /** the project's main chat */ main?: string; wait?: true }; out: Brain | null };
  /** which model really wrote one reply (engine.turn.of_message); null when no turn is recorded */
  "room.kept": { in: Record<string, never>; out: KeptFact[] };
  "room.wrote": { in: { thread: string; messageId: string }; out: Wrote | null };
  "room.ai.models": { in: { thread: string; account: string }; out: Composer["models"] };
  /** how much of an account's limit is used, when its provider says */
  "room.ai.used": { in: { thread: string; agent: string; account: string }; out: { pct: number; resetsAt?: number } | null };
  "room.composer": { in: { project: string }; out: Composer };
  "room.people": { in: { project: string }; out: Person[] };
  /** one agent's row and this person's role in the Space, for the offer of a shorter name (../shorter.ts) */
  "room.agent": { in: { id: string }; out: unknown };
  "room.role": { in: Record<string, never>; out: string };
  "room.last": { in: { project: string }; out: string | null };
  /** the chats and channels a message can be passed on to, with who can read each one there */
  "room.forward_to": { in: Record<string, never>; out: ForwardTarget[] | null };
  /** what a held approval asks, from its task: the question and what happens; null when not available */
  "room.hold": { in: { task: string }; out: RawHold | null };
  /** the computer a command an agent asks for would run on (command.ts); null when there is none */
  /** what an agent asks to install, from its plan (install.ts) */
  "room.install.plan": { in: { planId: string }; out: import("./install.ts").Plan };
  "room.command.where": { in: { agent: string; host?: string | undefined }; out: import("./command.ts").Where | null };
  /** what the terminal printed since the command began */
  "room.command.tail": { in: { terminal: string; since: number }; out: { text: string } };
  /** a key an agent asked for, from the Vault; fails when this person may not read it */
  "room.need.key": { in: { id: string }; out: KeyNeed };
  /** a service an agent wants to use, from the Vault; fails for everybody the card is not for */
  "room.need.connect": { in: { id: string }; out: ConnectNeed };
  /** the same for everybody else in the chat: which service, and how it stands */
  "room.connect.told": { in: { id: string }; out: ConnectTold };
  /** what somebody asks access to, as the server has it; null when it is nothing to this person */
  "room.voice": { in: { id: string }; out: VoiceNeed };
  "room.need.access": { in: { id: string }; out: AccessNeed | null };
  /** the current text of a file a held edit would change, to show the lines that change; null when not available */
  "room.hold.text": { in: { fileId: string }; out: string | null };
  /** the key a held test read would send and to which host, as the server resolves them; null when not available */
  "room.hold.key": { in: { input: unknown }; out: KeyRead | null };
  /** the keys a held connector binding would use and every host it would send them to; null when not available */
  "room.hold.bind": { in: { input: unknown }; out: KeyBind | null };
  /** the turns being written in a thread now: who, and what it is on (may be empty; the room writes "Otto is writing: ..."); null when not available */
  "room.live": { in: { thread: string; replies?: true }; out: { by: string; text: string; thread?: string }[] | null };
  /** the messages of a chat that still wait for an agent at work */
  "room.waits": { in: { thread: string }; out: string[] };
  /** commands that run on in the background of a chat, oldest first */
  "room.running": { in: { thread: string }; out: Running[] };
  /** the helpers and teammates working under a chat; null when none, or not this person's to see */
  "room.crew": { in: { thread: string }; out: Crew | null };
  /** the one read of the work beside a chat, from the log (engine.work.view): rows, numbers, and whether it is done, with what is missing; null when not available */
  "room.work": { in: { thread: string }; out: WorkTruth | null };
}

/** A command that goes on without its agent. */
export interface Running { id: string; /** the agent, "" when the viewer is not told */ by: string; /** ms since 1970 */ began: number; mayStop: boolean; /** what the command is, when that was saved */ what?: string }

/** What a press did to the running work: it went on in the background, the agent broke off, or there was nothing to do it to. */
export interface Moved { how: "moved" | "cut_in" | "nothing"; moved: number }

export interface Actions {
  "room.offer.answer": { in: { thread: string; agent: string; act: string; target: string; sender?: string; keep?: boolean }; out: { ok: boolean } };
  "room.allow.set": { in: { thread: string; agent: string; act: string; target: string; sender?: string; here?: boolean }; out: { ok: boolean } };
  "room.ask-again": { in: { rule: string }; out: { ok: boolean } };
  "room.unkeep": { in: { id: string }; out: { ok: boolean } };
  "room.goal.start": { in: { id: string }; out: { ok: boolean } };
  "room.pause": { in: { project: string }; out: { ok: boolean } };
  "room.resume": { in: { project: string }; out: { ok: boolean } };
  "room.home.say": { in: HomeSayIn; out: HomeSaid };
  "room.send": { in: { files?: File[]; onStored?: (count: number) => void; thread: string; text: string; key: string; replyTo?: string; model?: string; account?: string }; out: { ok: boolean; message?: string } };
  /** a waiting message is read at once: what runs moves to the background, or the agent breaks off */
  "room.now": { in: { thread: string; message: string }; out: Moved };
  /** the running commands go on in the background, and the agent goes on with the rest */
  "room.background": { in: { thread: string; agent?: string }; out: Moved };
  "room.crew.stop": { in: { thread: string }; out: { stopped: number } };
  "room.unqueue": { in: { thread: string; message: string }; out: { dropped: boolean } };
  "room.old_chat.continue": { in: GoOnIn; out: { threadId: string } };
  "room.project.propose": { in: { conversationId: string }; out: ProjectList & { made?: string } };
  "room.project.make": { in: ProjectList & { conversationId: string; agentId: string }; out: { projectId: string } };
  "room.aside.ask": { in: { thread: string; question: string; key: string }; out: { aside: string } };
  "room.aside.keep": { in: { aside: string; key: string }; out: { ok: boolean } };
  "room.aside.close": { in: { aside: string }; out: { ok: boolean } };
  "room.unsay": { in: { thread: string; message: string }; out: { ok: boolean } };
  /** `agent`: only that one stops, and the others go on */
  "room.stop": { in: { thread: string; agent?: string }; out: { ok: boolean } };
  /** get the chat's agent ready while the person is still typing */
  "room.warm": { in: { thread: string }; out: { ok: boolean } };
  "room.command.open": { in: { host: string; agent: string; device?: string | undefined }; out: { terminal: string; cursor: number } };
  "room.command.run": { in: { terminal: string; command: string }; out: { exitCode: number | null; output: string } };
  "room.command.type": { in: { terminal: string; data: string }; out: { ok: boolean } };
  "room.command.stop": { in: { terminal: string }; out: { ok: boolean } };
  "room.chrome.send": { in: { thread: string; agentId: string; heldId: string }; out: { done: boolean; already?: boolean } };
  "room.chrome.drop": { in: { thread: string; agentId: string; heldId: string; summary: string }; out: { done: boolean } };
  "room.install.apply": { in: { planId: string; agentId?: string }; out: { ok: boolean } };
  "room.answer.question": { in: { thread: string; block: string; keys: string[]; text?: string }; out: { ok: boolean } };
  "room.question.put_away": { in: { thread: string; block: string }; out: { ok: boolean } };
  "room.hold.put_away": { in: { task: string }; out: { ok: boolean } };
  "room.hold.bring_back": { in: { task: string }; out: { ok: boolean } };
  "room.plan.approve": { in: { thread: string; plan: string }; out: { ok: boolean } };
  "room.plan.reject": { in: { thread: string; plan: string }; out: { ok: boolean } };
  "room.hold.edit": { in: { task: string; holdId: string; body: string; to?: string[]; cc?: string[]; subject?: string; html?: string }; out: { ok: boolean } };
  "room.answer": { in: { thread: string; ask: string; answer: "yes" | "no"; digest?: string }; out: { ok: boolean; invited?: Invited } };
  /** gives a missing key; the values go to the Vault and nowhere else */
  "room.key.give": { in: { id: string; values: { key: string; value: string }[]; audience: "asker" | "anyone"; folder?: string }; out: { ok: boolean } };
  /** gives the access asked for, at the level the card says */
  "room.voice.mine": { in: { provider: string; key: string }; out: { ok: boolean } };
  "room.voice.space": { in: { provider: string; key: string }; out: { ok: boolean } };
  "room.access.give": { in: { id: string; level: AccessNeed["level"] }; out: { ok: boolean } };
  "room.access.no": { in: { id: string }; out: { ok: boolean } };
  "room.key.no": { in: { id: string }; out: { ok: boolean } };
  /** makes the shared folder an agent's keys can be kept in */
  "room.key.folder": { in: { id: string; name: string }; out: { ok: boolean } };
  "room.turnon": { in: { task: string }; out: { ok: boolean } };
  "room.thread.new": { in: { project: string; lead?: string }; out: { thread: string } };
  "room.thread.fork": { in: { thread: string; message: string }; out: { thread: string } };
  /** the same in a project: the new thread is one of the project's threads */
  "room.thread.continue": { in: { thread: string; message: string }; out: { thread: string } };
  "room.lead": { in: { thread: string; agent: string }; out: { ok: boolean } };
  /** the agent leads the project, where nobody did */
  "room.project.lead": { in: { project: string; agent: string }; out: { ok: boolean } };
  /** the project's icon, one of lib/project-marks.ts */
  "room.mark": { in: { project: string; mark: string }; out: { ok: boolean } };
  /** the agent joins the project: its chat, its files and its page */
  "room.project.agent.add": { in: { project: string; agent: string }; out: { ok: boolean } };
  /** asks an agent, by name, to answer one message */
  "room.ask": { in: { thread: string; message: string; agent: string; name: string; me: string }; out: { ok: boolean } };
  "room.message.heart": { in: { thread: string; message: string; remove: boolean }; out: { ok: boolean } };
  "room.message.edit": { in: { thread: string; message: string; text: string }; out: { ok: boolean } };
  "room.message.delete": { in: { thread: string; message: string }; out: { ok: boolean } };
  "room.message.pin": { in: { thread: string; message: string }; out: { ok: boolean } };
  "room.message.unpin": { in: { thread: string; message: string }; out: { ok: boolean } };
  "room.message.task": { in: { thread: string; message: string; key: string }; out: { ok: boolean } };
  "room.message.forward": { in: { thread: string; message: string; to: string; key: string }; out: { ok: boolean } };
  "room.talk.session": { in: Record<string, never>; out: { sessionId?: string } };
  "room.talk.end": { in: { sessionId: string }; out: { ok: boolean } };
  /** one sentence of one message as sound */
  "room.read_aloud": { in: { threadId: string; messageId: string; seq: number; part: number }; out: { part: number; parts: number; audio: string; cut: boolean } };
  "room.seen": { in: { thread: string }; out: { ok: boolean } };
  "room.rename": { in: { id: string; name: string }; out: { ok: true } };
  "room.viewing": { in: { thread: string; opened?: string; beside?: Array<{ targetType: string; targetId: string; title?: string; byAgent?: boolean }> }; out: { ok: boolean } };
  "room.retry": { in: { thread: string; turn: string }; out: { ok: boolean } };
  "room.run_on_server": { in: { thread: string }; out: { ok: boolean } };
  "room.place.set": { in: { thread: string; target: string; server?: string; device?: string }; out: { ok: boolean } };
  "room.run_here": { in: { thread: string }; out: { ok: boolean } };
  "room.untrash": { in: { file: string }; out: { ok: boolean } };
}

/** A held approval as its task says it: the title and summary, and the blocks the Gate wrote (the held capability, its input, the message in a person's words). */
export interface RawHold {
  /** after this yes, the server offers that the next ones go by themselves */
  offer?: import("./send-offer.ts").SendOffer;
  title: string;
  /** the request is already decided (allowed, denied or called off): there is nothing left to ask */
  closed?: boolean;
  /** it closed because it was done, not called off */
  done?: boolean;
  /** the one it is asked of. Others in the chat may read it too */
  assigned?: string;
  /** Several people can answer it, so none of them sets it aside. */
  shared?: true;
  /** put away until this moment */
  snoozedUntil?: number;
  /** its task is marked urgent */
  urgent?: true;
  summary?: string;
  blocks: { type: string; data: unknown }[];
  /** the mark of the words as read now; sent back with Allow, so the server refuses anything else */
  digest?: string;
  /** as the Gate has the hold: the word of the asks that may show as one card, and how it ended and why */
  group?: string;
  ended?: "yes" | "no" | "not_needed";
  endedWhy?: string;
  /** how long the reader holds this ask before it counts as a yes (gate.hold_time.set) */
  holdSeconds?: number;
}

/** A key an agent asked for, as the Vault has it. Never a value. */
/** Whether Talk has a key that hears this person. */
export interface VoiceNeed { source: string; spaceOn: boolean; mayManage: boolean }

export interface AccessNeed extends AskTask {
  /** who would get it: an agent or a person */
  by: string;
  /** what sort of thing it is, in a word: folder, file, chat */
  kind: string;
  /** what it is called, for somebody who may decide; "this folder" for anybody else */
  name: string;
  level: "view" | "use" | "edit" | "manage";
  note: string;
  state: "waiting" | "granted" | "declined";
  /** this person may decide it */
  mine: boolean;
}

export interface KeyNeed extends AskTask {
  name: string;
  reason: string;
  /** the agent that asked */
  by: string;
  /** the values it is made of, by name */
  fields: string[];
  state: "waiting" | "fulfilled" | "declined" | "canceled";
  /** it was asked of this person, so it may go into their own Vault */
  own: boolean;
  /** this person may answer it */
  mine: boolean;
  /** the shared folder it can be kept in: one the agent can use */
  folder?: string;
}

/** A service an agent wants to use, and what a person fills in to connect it. */
export interface ConnectNeed extends AskTask {
  state: "ask" | "have" | "admin" | "asked" | "connected" | "wrong" | "offline" | "later" | "gone";
  title: string;
  /** which version of the service the card shows, and every host the key is sent to: both go back with the key */
  revision: string;
  hosts: string[];
  /** the agent that asked */
  by: string;
  reason: string;
  /** this person may connect it */
  mine: boolean;
  /** it was asked of this person */
  own: boolean;
  /** it was put off, and this person may open it again */
  again: boolean;
  fields: { name: string; label: string; optional: boolean }[];
  /** something to pick first, like a region: each option has its own hosts */
  choice?: { label: string; options: { value: string; label: string; hosts: string[]; revision: string }[] };
  /** the key works, and may not read what is needed */
  problem?: "permission";
  /** the admin who is asked, or was */
  admin?: string;
  /** where the key they saved before is kept */
  saved?: string;
  /** where a typed key will be kept */
  keptIn?: string;
  notice?: string;
  untested?: boolean;
  /** who added the app, when it is not on Vyre's list */
  addedBy?: string;
  /** the key is being tried now */
  trying?: true;
  /** the page of the service where its keys are */
  site?: string;
}

/** What everybody in the chat may know of a service that was asked for. */
export interface ConnectTold {
  state: "asked" | "connected" | "declined";
  title: string;
  asker?: string;
}

/** What the server says a held test read of a Vault key would send: the item and the host. */
export interface KeyRead {
  found: boolean;
  itemId?: string;
  handle?: string;
  name?: string;
  host?: string;
}
/** What a held binding of keys to a connector would send, and to which hosts. */
export interface KeyBind {
  found: boolean;
  items: { itemId: string; handle: string; name: string }[];
  hosts: string[];
}

/** An agent's question in a chat: its choices, and whether words of one's own are taken. */
export interface Question { command?: import("./command.ts").Command; block: string; mode: "single" | "multi" | "free"; options: { key: string; label: string; detail?: string }[]; other: boolean; signin?: Signin; /** the task it opened, by which it is set aside */ task?: string }

/** An agent waits for a person to sign in, in its browser or in one of its terminals. */
export interface Signin { surface: "terminal" | "browser"; agentId: string; terminalId?: string; site?: string; signer?: string; /** not a sign-in: a look at the live browser, so Done answers nothing */ look?: true }
/** Who may take over that computer: this person, or whom the agent waits for. */
export type SigninWho = { s: "may" } | { s: "wait"; for: string }
