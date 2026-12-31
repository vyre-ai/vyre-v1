// Every read and action of the phone. The desktop surfaces answer the same data in other layouts; the phone adds only what is its own.
import type { SlashAction } from "../at-list.ts";
import type { HomeSaid, HomeSayIn } from '../home-say.ts';
import type { HomeQuestion } from '../home-question.ts';
import type { Hello, Made } from '../begin.ts';
import type { Reminder } from '../reminder-list.ts';
import type { PauseState } from '../pause.ts';
import type { OldChat } from '../shell/chat-list.ts';
import type { OldArchiveMessage } from '../room/old-words.ts';
import type { Account, Asks, Away, CatchUp, Door, FindResult, Home, LicenseLine, Knows, Lock, Mail, Huddle, Ring, Board3, Piece, ProjectState, Settings, Spent, Thread, Threads, Usage } from './types.ts';

/** What a send carries: the message, who and what, and the row's own send details. */
export interface SendArgs {
  id: string;
  to: string;
  subject: string;
  body: string;
  channel: 'mail' | 'text';
  address?: string;
  resend?: boolean;
  send?: unknown;
}

export interface Queries {
  /** Home: the top line's counts and one card per project. */
  'phone.home': { in: { away?: boolean }; out: Home };
  /** How many messages are new to the person: the computer's own count. Null where there is none to read. */
  'phone.unread': { in: Record<string, never>; out: { count: number } | null };
  /** The license line of Home, or null when there is nothing to say. */
  'phone.license': { in: Record<string, never>; out: LicenseLine | null };
  /** Home's greeting for a person with no agent of their own yet. */
  'phone.hello': { in: Record<string, never>; out: Hello | null };
  /** The agents somebody made, for Home before there is a project. */
  /** The archived projects, for the line under Home's cards. */
  'phone.gone': { in: Record<string, never>; out: { id: string; title: string }[] };
  'phone.made': { in: Record<string, never>; out: { made?: Omit<Made, 'face'>[] } };
  /** Everything waiting for the person, in full. */
  'phone.asks': { in: Record<string, never>; out: Asks };
  /** The asks this person set aside. */
  'phone.aside': { in: Record<string, never>; out: { id: string; title: string }[] };
  /** Apps asking to join, while this person is waiting for one. */
  'phone.waiting': { in: Record<string, never>; out: { listening: boolean; asks: Asks['asks'] } };
  /** Mail, or texts with `channel: 'texts'`: what needs the person, what was answered, what was filed. */
  'phone.mail': { in: Record<string, never>; out: Mail };
  'phone.texts': { in: Record<string, never>; out: Mail };
  'phone.mailState': { in: { messageId: string }; out: { status: string } };
  'phone.mailMine': { in: Record<string, never>; out: { mailboxId: string } | null };
  /** Skills and connectors: every one, with what it needs from the person. */
  'phone.knows': { in: Record<string, never>; out: Knows };
  /** A project's head and Overview. */
  'phone.project': { in: { id: string }; out: ProjectState };
  /** A project's plan: its pieces. */
  'phone.plan': { in: { id: string }; out: Piece[] };
  /** A project's Decisions: questions, decisions and facts. */
  'phone.board': { in: { id: string }; out: Board3 };
  /** What one project cost, by tool and by thread. */
  'phone.spent': { in: { id: string }; out: Spent };
  /** Usage: where supervision went, and what could be given back. */
  'phone.usage': { in: Record<string, never>; out: Usage };
  /** A page in front of the app. */
  'phone.door': { in: { id: string }; out: Door };
  /** A huddle in a project's room. */
  'phone.huddle': { in: { id: string }; out: Huddle };
  /** A scheduled huddle ringing. */
  'phone.ring': { in: { id: string }; out: Ring };
  /** Find anything in this Space: what matches the start of a word, by kind. */
  'phone.find': { in: { q: string }; out: FindResult };
  /** Chats brought over from another tool and not gone on with yet. */
  'phone.old_chats': { in: Record<string, never>; out: OldChat[] | null };
  /** The whole old chat of an imported conversation, each message keeping its import id. */
  'phone.old_full': { in: { conversationId: string }; out: { messages: OldArchiveMessage[] } };
  /** Settings: the page of sentences and every sheet under it. */
  'phone.settings': { in: Record<string, never>; out: Settings };
  /** Whether the person is away. */
  'phone.away': { in: { away?: boolean }; out: Away };
  /** What happened while the person was away; nothing when there is nothing to say. */
  'phone.catchup': { in: Record<string, never>; out: CatchUp | null };
  /** The account sheet. */
  /** The app's: the Spaces this device is signed in to (never mapped in live.ts). */
  'session.spaces': { in: Record<string, never>; out: Array<{ id: string; name: string; active: boolean; signIn?: boolean }> };
  'phone.account': { in: Record<string, never>; out: Account };
  /** The lock screen. While away, one grouped notification. */
  'phone.lock': { in: { away?: boolean }; out: Lock };
  /** Reminders that went off and have not been seen. */
  'phone.reminders': { in: void; out: { items: Reminder[] } | null };
  /** A project as its list of threads: needs you first, then active; done ones are folded. */
  'phone.threads': { in: { id: string }; out: Threads };
  /** One thread: its messages and, when it needs the person, the pinned question. `id` is `project:thread`. */
  'phone.thread': { in: { id: string }; out: Thread };
  /** Whether a goal is paused or still a draft (../pause.ts). */
  'phone.pause': { in: { project: string }; out: PauseState | null };
  /** the one page of a chat, to paste elsewhere */
  'phone.brief': { in: { id: string }; out: string };
}
export interface Actions {
  /** Said in the composer on Home: start something, or ask anyone. */
  'phone.homeSay': { in: HomeSayIn; out: HomeSaid };
  'phone.homeQuestion': { in: Record<string, never>; out: HomeQuestion | null };
  'phone.skills': { in: { agentId: string }; out: SlashAction[] };
  'phone.agentRow': { in: { id: string }; out: unknown };
  'phone.role': { in: Record<string, never>; out: string };
  /** the notes files the chat follows, outermost folder first (../room/folder-notes.ts) */
  'phone.folder_notes': { in: { thread: string }; out: unknown };
  'phone.rename': { in: { id: string; name: string }; out: { ok: true } };
  'phone.answering': { in: { thread: string; agent: string }; out: string };
  'phone.say': { in: { text: string; thread?: string }; out: { ok: true } };
  /** Approve an ask with a choice (the suggested one unless the person picked another). */
  'phone.approve': { in: { id: string; choice: number; kind?: string }; out: { ok: true; done: string } };
  /** Say something else instead of approving: the words go to whoever asked. */
  'phone.retry': { in: { turn: string }; out: { ok: true } };
  /** Starts a goal that is still a draft. */
  'phone.goalStart': { in: { id: string }; out: { ok: true } };
  /** A new date for a goal that missed its own; and closing it for good. */
  'phone.goalExtend': { in: { id: string; deadline: number }; out: void };
  'phone.goalClose': { in: { id: string }; out: void };
  'phone.askLicense': { in: { thread: string }; out: { ok: true } };
  'phone.reply': { in: { id: string; text: string }; out: { ok: true } };
  /** Reject from the lock screen. */
  'phone.decide': { in: { id: string; choice: number }; out: { ok: true; done: string } };
  'phone.rejectWork': { in: { id: string }; out: { ok: true } };
  'phone.reject': { in: { id: string; kind?: string }; out: { ok: true } };
  /** Send the drafted reply (or the fixed address) of a message. */
  'phone.mailSend': { in: SendArgs; out: { ok: true } };
  /** The same for a text. */
  'phone.textSend': { in: SendArgs; out: { ok: true } };
  /** Take a sent message back, within the few seconds the app holds it. */
  'phone.mailUnsend': { in: { id: string }; out: { ok: true } };
  /** Leave it for later; undo brings it back. */
  'phone.mailLeave': { in: { id: string; send?: unknown }; out: { ok: true } };
  /** Bring a left message back. */
  'phone.mailUnleave': { in: { id: string }; out: { ok: true } };
  /** Answer a suggested change, a draft or an outside connector: accept, reject, save, edit, dismiss, once, deny. */
  'phone.knowReview': { in: { id: string; c: string }; out: { ok: true } };
  /** Switch one tool of a connector on or off. */
  'phone.knowTool': { in: { id: string; i: number; on: boolean }; out: { ok: true } };
  /** Change who may use it. */
  'phone.knowShare': { in: { id: string; r: string }; out: { ok: true } };
  /** Go back to an earlier version. */
  'phone.knowRestore': { in: { id: string; i: number }; out: { ok: true } };
  /** Move the huddle on by one spoken line (the sample's own clock; live, speech arrives as it is said). */
  'phone.huddleStep': { in: { id: string }; out: { ok: true } };
  'phone.huddleMute': { in: { id: string; muted: boolean }; out: { ok: true } };
  /** Leave: the huddle ends and writes its summary. */
  'phone.huddleLeave': { in: { id: string }; out: { ok: true } };
  /** Undo (or redo) one change a huddle made. */
  'phone.huddleUndo': { in: { id: string; text: string }; out: { ok: true } };
  /** Hand a piece of the plan to the person or back to the agent that had it. */
  'phone.assign': { in: { id: string; piece: string; to: string }; out: { ok: true } };
  /** Add a question, a decision or a fact to the project's Decisions. */
  'phone.boardAdd': { in: { id: string; kind: 'question' | 'decision' | 'fact'; text: string }; out: { ok: true } };
  /** Do, or undo, one way of giving time back. */
  'phone.give': { in: { id: string }; out: { ok: true } };
  /** What the person chose on a door page: sign in, ask for a new link, open Personal. */
  'phone.doorAct': { in: { id: string; act: string }; out: { ok: true } };
  /** Change one setting: a choice, or a switch ('on' or 'off'). */
  'phone.setSetting': { in: { id: string; value: string }; out: { ok: true } };
  /** Do one thing a settings word offers, such as renewing a key. */
  'phone.settingsAct': { in: { id: string }; out: { ok: true } };
  /** Switch Away on or off. */
  'phone.setAway': { in: { away: boolean }; out: { ok: true } };
  /** Move to another space. */
  'phone.switchSpace': { in: { id: string }; out: { ok: true } };
  /** Sign out of this phone. */
  'phone.signOut': { in: Record<string, never>; out: { ok: true } };
  /** Mark the catch-up read. */
  'phone.catchRead': { in: { id?: string }; out: { ok: true } };
  /** End Away. */
  'phone.clearAway': { in: Record<string, never>; out: { ok: true } };
  /** Undo something done while away. */
  'phone.undoDone': { in: { id: string }; out: { ok: true } };
  /** A reminder was closed, or what it is about was opened. */
  'phone.reminder.seen': { in: { id: string }; out: void };
  /** Start a new thread in a project. */
  'phone.agentThreads': { in: { agentId: string; tzOffsetMin: number }; out: Threads };
  'phone.agentChat': { in: { agentId: string; key: string }; out: { threadId: string } };
  'phone.newThread': { in: { project: string; lead?: string; real?: boolean }; out: { id: string } };
}
