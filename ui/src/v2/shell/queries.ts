// Every piece of data the shell reads and every action it takes, as typed names (surface contract, queries.ts).
// The Space and the person are the runtime's own reads, session.space and session.me (never mapped in live.ts).
import type { HomeQuestion } from "../home-question.ts";
import type { ChromeRow } from "./chrome.ts";
import type { AgentThreads } from "./path-rows.ts";
import type { SlashAction } from "../at-list.ts";
import type { HomeSaid, HomeSayIn } from "../home-say.ts";
import type { ChatRow, OldChat } from "./chat-list.ts";
import type { Reminder } from "./reminders.ts";
import type { PauseState } from "../pause.ts";
import type { Account, Ask, Checklist, CatchUp, Hit, LockItem, Project, Screen, SpaceRef, FileState } from "./types.ts";
import type { Hello, Made } from "../begin.ts";
import type { OldWork } from "./old-work.ts";

export type Queries = {
  /** The runtime's: who is using the Space. */
  "session.me": { in: void; out: { id: string; name: string } };
  /** The runtime's: which Space. */
  "session.space": { in: void; out: { id: string; kind: string; name: string } };
  /** The app's: the Spaces this device is signed in to (never mapped in live.ts). */
  "session.spaces": { in: void; out: SpaceRef[] };
  /** One entry per project, with the facts its card shows. The ask that waits on the person is joined on from shell.asks. */
  "shell.projects": { in: void; out: Project[] };
  "shell.projects.archived": { in: void; out: { id: string; title: string }[] };
  /** The wall's screens, as tabs; each lists project ids in order. Null: one screen with every project. */
  "shell.screens": { in: void; out: Screen[] | null };
  /** Every question waiting on the person, oldest and most costly first. */
  "shell.asks": { in: void; out: Ask[] };
  /** The asks this person set aside: they wait without counting, until they are brought back. */
  "shell.aside": { in: void; out: Ask[] };
  /** Apps asking to join since this person asked for the line. While listening, the shell looks again every few seconds. */
  "shell.waiting": { in: void; out: { listening: boolean; asks: Ask[] } };
  /** The top line's numbers, one read each, so each can come from its own capability. Nothing at zero is shown. */
  "shell.count.running": { in: void; out: { count: number } };
  "shell.count.needs": { in: void; out: { count: number } };
  "shell.count.messages": { in: void; out: { count: number } };
  /** The Spaces the person belongs to. Null: only the current one. */
  "shell.spaces": { in: void; out: SpaceRef[] | null };
  /** Search: agents, people, projects and places that match. Null: the shell searches its own projects and places. */
  "shell.search": { in: { q: string }; out: HitList | null };
  /** Moved chats nobody has gone on with, by their name or by what was said in them. search.query does not have them. */
  "shell.search_old": { in: { q: string }; out: OldChat[] | null };
  /** where a task opens, or null when it is only its own words */
  "shell.task": { in: { taskId: string }; out: { kind: string; id: string } | null };
  /** Every chat the person is in, newest first. Null: the product cannot say. */
  "shell.chats": { in: void; out: ChatRow[] | null };
  /** The chats inside one project, open or closed: the list its own page shows. `project` is the card, `projectId` the project behind it. */
  "shell.inside": { in: { project: string; projectId?: string | undefined }; out: ChatRow[] | null };
  /** Chats brought over from another tool and not gone on with yet. Null: the product cannot say. */
  "shell.old_chats": { in: void; out: OldChat[] | null };
  /** The people here by id, to name a chat nobody named. Null: the person may not list them. */
  "shell.people": { in: void; out: Record<string, string> | null };
  /** The one chat with an agent and the threads beside it. Null: the product cannot say. */
  "shell.agent_threads": { in: { agentId: string }; out: AgentThreads | null };
  /** The chats an agent is working in right now. */
  "shell.working": { in: void; out: string[] | null };
  /** What happened while the person was away. Null: only the questions waiting. */
  "shell.catchup": { in: void; out: CatchUp | null };
  /** The person's own Assistant, who answers the one composer. Null: none found. */
  "shell.faces": { in: void; out: { count: number; made?: Omit<Made, "face">[] } };
  /** what "/" offers: the skills of this agent, as this person may see them */
  "shell.skills": { in: { agentId: string }; out: SlashAction[] };
  /** Home's greeting for a person with no agent of their own yet. Null: nothing to greet them with. */
  "shell.hello": { in: void; out: Hello | null };
  "shell.assistant": { in: void; out: { agentId: string; name: string } | null };
  /** How many AI accounts can answer. Null: the product cannot say (the shell then just tries). */
  "shell.accounts": { in: void; out: { count: number } | null };
  /** The chat with something unread in it, newest first, so "new messages" opens where the message is. Null: none, or the product cannot say. */
  "shell.unread": { in: void; out: Array<{ threadId: string; title: string; unread: number }> };
  /** The person's role here, for the account menu's head. Null: the head shows only the name. */
  "shell.account": { in: void; out: Account | null };
  /** Is the person Away already (set on another device)? `until` when the product knows it. */
  "shell.away.state": { in: void; out: { away: boolean; since?: number; until?: number; catchUp?: boolean } | null };
  /** The person's email, when the product has one (they joined by an email invitation). */
  "shell.record": { in: { projectId: string }; out: { name: string } | null };
  "shell.email": { in: void; out: { email?: string } | null };
  /** The urgent things, grouped, for the phone's lock screen (L58). */
  "shell.lock": { in: void; out: { items: LockItem[] } | null };
  /** Reminders that went off and have not been seen. */
  "shell.reminders": { in: void; out: { items: Reminder[] } | null };
  /** What each project has really cost this month, from the spend log: only the projects this person may read, and none that spent nothing. Null: the log cannot say, so the goals' own figures stay. */
  "shell.spend": { in: void; out: { byProject: Record<string, number> } | null };
  /** The first-run checklist a new owner sees on home. Null: none (nothing is drawn). */
  /** The awake browsers of the agents, for the Chrome button. */
  "shell.chrome": { in: void; out: ChromeRow[] | null };
  /** The agents in one project. */
  "shell.members": { in: { projectId: string }; out: string[] | null };
  "shell.checklist": { in: void; out: Checklist | null };
  /** Work understood from the person's own old chats and not yet made a project or left out. Never asks the AI. */
  "shell.old_work": { in: void; out: { work: OldWork[] } | null };
  /** How the thing asked about a file stands: a version the agent saved, what it answered, or neither yet. */
  "shell.file_work": { in: { file: string; n: number; agentId: string; thread: string; seq: number }; out: { state: FileState } | null };
  /** Does the company have a dashboard page? Null: nothing can say, so the tab is left out. */
  "shell.dashboard": { in: void; out: { has: boolean } | null };
  /** The conversation that belongs to a project's channel. */
};

/** Search hits, with how many things the index has not read yet when it is still catching up after an import. */
export type HitList = Hit[] & { reading?: number };

export type Actions = {
  /** The one composer was used with nothing focused to take it. */
  "shell.say": { in: { text: string }; out: { handled: boolean } };
  /** Put a chat away for yourself, and bring it back (the chat menu's two calls). */
  "chatmenu.archive": { in: { threadId: string }; out: { ok: boolean } };
  "chatmenu.unarchive": { in: { threadId: string }; out: { ok: boolean } };
  "chatmenu.archiveProject": { in: { projectId: string }; out: { ok: boolean } };
  "chatmenu.unarchiveProject": { in: { projectId: string }; out: { ok: boolean } };
  /** Your one main chat with an agent: found, or made the first time. */
  "shell.chat.main": { in: { agentId: string }; out: { threadId: string } };
  /** Your direct chat with a person. Two people have one, so the same one comes back. */
  "shell.chat.start": { in: { personId: string; key: string }; out: { threadId: string } };
  "shell.chat.ask_license": { in: { thread: string }; out: { ok: true } };
  /** Words typed on Home: to your own Assistant, as a new question. `sent: false` says why nobody can answer. */
  "shell.home.say": { in: HomeSayIn; out: HomeSaid };
  "shell.home.question": { in: void; out: HomeQuestion | null };
  /** Say something in a chat the person is in. */
  "shell.chat.post": { in: { threadId: string; text: string; key: string }; out: { ok: boolean } };
  /** Approve a held act or request (tasks.act). */
  "shell.pause": { in: { project: string }; out: PauseState | null };
  "shell.start": { in: { id: string }; out: void };
  /** A new date for a goal that missed its own; and closing it for good. */
  "shell.extend": { in: { id: string; deadline: number }; out: void };
  "shell.close": { in: { id: string }; out: void };
  "shell.approve": { in: { ask: string; key?: string; pick?: string; picks?: string[]; text?: string }; out: void };
  /** Approve a work hand-in (tasks.decide): work tasks only. */
  "shell.decide": { in: { ask: string }; out: void };
  /** Say no to a held act or request (tasks.act). The server asks for a reason with a no. */
  "shell.reject": { in: { ask: string; key?: string; note?: string }; out: void };
  "shell.snooze": { in: { ask: string; until: number }; out: void };
  "shell.drop": { in: { ask: string }; out: void };
  /** Say no to a work hand-in (tasks.decide), with the reason it needs. */
  "shell.decide.reject": { in: { ask: string; note: string }; out: void };
  /** Sets an ask aside: neither a yes nor a no. */
  "shell.aside.put": { in: { ask: string }; out: void };
  "shell.aside.back": { in: { ask: string }; out: void };
  "shell.screens.save": { in: Screen[]; out: void };
  /** Away on or off, so the server holds non-urgent things (L58). */
  "shell.away": { in: { on: boolean }; out: void };
  /** Back from Away: the server lets what waited through and writes the catch-up. Read shell.catchup after. */
  "shell.away.clear": { in: void; out: void };
  "shell.checklist.dismiss": { in: void; out: void };
  /** Start a project from its name (projects.create). */
  "shell.project.start": { in: { name: string; key: string }; out: { projectId: string; recordId: string } };
  /** What finished looks like, written on the record of a project that is already there: its own id, not the project's. */
  "shell.project.goal": { in: { recordId: string; goal: string }; out: { ok: boolean } };
  /** The chats of a piece of old work are dealt with: it is not offered again. */
  "shell.old_work.settle": { in: { conversationIds: string[] }; out: void };
  /** Go on with an old chat in a live one with the Assistant. */
  "shell.old_work.continue": { in: { conversationId: string; spaceId: string; agentId: string }; out: { threadId: string } };
  /** The catch-up was read. */
  "shell.catchup.seen": { in: { id: string }; out: void };
  /** Answer a notification on the lock screen with the word on its button ("Allow" or "Deny"). */
  "shell.lock.act": { in: { id: string; action: string }; out: void };
  /** A reminder was closed, or what it is about was opened. */
  "shell.reminder.seen": { in: { id: string }; out: void };
  /** Make another Space the current one. The shell reads everything again. */
  "shell.space.switch": { in: { id: string }; out: void };
  "shell.signout": { in: void; out: void };
  /** Take back something an agent did without asking while the person was away. */
  "shell.undo": { in: { id: string }; out: void };
};

export type QueryName = keyof Queries;
export type ActionName = keyof Actions;
