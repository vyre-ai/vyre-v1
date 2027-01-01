// Handler table of the chat module: all 65 capabilities. P-L2_10 wrote the first eight (post, start, thread, blocks, plans, channels); chat.post runs behind the sealed-thread guard of private chats
// (P-L2_11, with the three Ask capabilities). P-L2_24a to d wrote the other 51: threads (g24a), channels (g24b), messages and pins (g24c), transcript, plans and helpers (g24d).
import { refuseClosedWords } from "./card-check.ts";
import { archiveHandlers } from "./archive.ts";
import { messagePerson, mute as agentDmMute, peopleStatus } from "./agent-dm.ts";
import { threadsMain } from "./agent-main.ts";
import { homeQuestion } from "./home-question.ts";
import { toAssistant } from "./to-assistant.ts";
import { talk } from "./fresh-context.ts";
import { ownThread } from "./own-thread.ts";
import { catchUp } from "./catch-up.ts";
import { chaptersRead, chaptersWrite } from "./chapters.ts";
import { paceOfPerson } from "./pace.ts";
import { replyDetails } from "./reply-details.ts";
import { aside, asideKeep } from "./aside.ts";
import { share } from "./share.ts";
import { makeTask } from "./make-task.ts";
import { decideRound, discussRound } from "./round.ts";
import { chatRewind } from "./rewind.ts";
import { flowCard } from "./flow-card.ts";
import { remember } from "./remember.ts";
import { noted } from "./noted.ts";
import { askLevel, askSuggest, asksOf, openAsChat } from "./ask.ts";
import { g24aHandlers } from "./g24a.ts";
import { g24bHandlers } from "./g24b.ts";
import { g24cHandlers } from "./g24c.ts";
import { g24dHandlers } from "./g24d.ts";
import { noteOfferHandlers } from "./note-offer.ts";
import { folderTrust } from "./folder-trust.ts";
import { questionPutAway } from "./put-away.ts";
import { crewLineHandlers, hookLineHandlers } from "./hook-line.ts";
import { connectLine } from "./connect-line.ts";
import { waitingLine } from "./waiting-line.ts";
import { titleMake } from "./title.ts";
import { g26Handlers } from "./g26.ts";
import { sidebarHandlers } from "./sidebar.ts";
import { historySearch } from "./history.ts";
import { g27Handlers } from "./g27.ts";
import { followHandlers } from "./follow.ts";
import { hidingHandlers } from "./hiding.ts";
import { modesHandlers } from "./modes.ts";
import { addsheetHandlers } from "./addsheet.ts";
import { post } from "./post.ts";
import { screenHandlers } from "./screen.ts";
import { guardPrivate } from "./private.ts";
import { channelErase, threadErase, transcriptPurge } from "./purge.ts";
import { continueSeated } from "./continue-seated.ts";
import { FOLDED_READS, asParent } from "./redirect.ts";
import { flushSeats, toldToTheDoor } from "./reach-door.ts";
import { fold, promote, settleReplies } from "./fold.ts";
import { readSummary, setReach } from "./reach.ts";
import { answerBlock, approvePlan, channelsCreate, makeChannel, start, startSeated, thread } from "./thread.ts";
import { channelsHome, channelsHomeJoin } from "./home-channel.ts";

/** The Ask pane capabilities of P-L2_11. */
export const askHandlers = {
  "chat.ask_level": askLevel,
  "chat.ask_suggest": askSuggest,
  "chat.asks_of": asksOf,
  "chat.open_as_chat": openAsChat,
};

const all = {
  "chat.post": guardPrivate(refuseClosedWords(post)),
  "chat.start": start,
  "threads.start": startSeated,
  "threads.main": threadsMain,
  "chat.to_assistant": toAssistant,
  "chat.home_question": homeQuestion,
  "chat.talk": talk,
  "chat.own_thread": ownThread,
  "threads.continue_from": continueSeated,
  "threads.set_reach": setReach,
  "threads.read_summary": readSummary,
  "threads.fold": fold,
  "threads.promote": promote,
  "threads.settle_replies": settleReplies,
  "chat.make_task": refuseClosedWords(makeTask, (i) => i.title),
  "chat.rewind": chatRewind,
  "chat.round.decide": decideRound,
  "chat.round.discuss": discussRound,
  "chat.reply_details": replyDetails,
  "chat.share": share,
  "chat.aside": aside,
  "chat.aside_keep": asideKeep,
  "chat.flow_card": flowCard,
  "chat.catch_up": catchUp,
  "chat.chapters": chaptersRead,
  "chat.chapters_write": chaptersWrite,
  "chat.pace_of": paceOfPerson,
  "chat.remember": remember,
  "chat.noted": refuseClosedWords(noted),
  "chat.thread": thread,
  "chat.answer_block": answerBlock,
  "chat.folder.trust": folderTrust,
  "chat.approve_plan": approvePlan,
  "threads.make_channel": makeChannel,
  "channels.create": channelsCreate,
  "channels.home": channelsHome,
  "channels.home_join": channelsHomeJoin,
  "threads.erase": threadErase,
  "channels.erase": channelErase,
  "chat.transcript.purge": transcriptPurge,
  "chat.history.search": historySearch,
  // an agent reaches a teammate for its person (lane l-agentdm)
  "chat.people_status": peopleStatus,
  "chat.message_person": messagePerson,
  "chat.agent_dm.mute": agentDmMute,
  ...askHandlers,
  ...archiveHandlers,
  ...screenHandlers,
  ...g24aHandlers,
  ...modesHandlers,
  ...addsheetHandlers,
  ...g24bHandlers,
  ...g24cHandlers,
  "chat.question.put_away": questionPutAway,
  ...g24dHandlers,
  "chat.title_make": titleMake,
  ...noteOfferHandlers,
  ...hookLineHandlers,
  "chat.connect_line": connectLine,
  "chat.waiting_line": waitingLine,
  ...crewLineHandlers,
  // P-L2_26 replaces the group entries that had reported limits
  ...g26Handlers,
  ...g27Handlers,
  ...followHandlers,
  ...hidingHandlers,
  ...sidebarHandlers,
};

/** What changes who is in a thread, which project it is in or how far it reaches tells the door when it is done (handlers/reach-door.ts). */
const SEATING = [
  "threads.set_reach",
  "threads.move",
  "threads.start",
  "threads.main",
  "chat.start",
  "threads.continue_from",
  "chat.thread",
  "chat.handoff",
  "threads.members.add",
  "threads.members.remove",
] as const;
/** The ones that change many threads at once: a fold, a promotion, a backfill. */
const SEATING_BULK = ["threads.fold", "threads.promote", "threads.settle_replies", "threads.assign_project"] as const;

/** Reads of a thread that was folded into another answer as the parent (handlers/redirect.ts). */
export const handlers: typeof all = {
  ...all,
  ...Object.fromEntries(
    Object.entries(all).map(([name, fn]) => [name, typeof fn === "function" ? flushSeats(fn as never) : fn]),
  ),
  ...Object.fromEntries(FOLDED_READS.map((name) => [name, asParent(name, all[name] as never)])),
  ...Object.fromEntries(SEATING.map((name) => [name, toldToTheDoor(all[name] as never)])),
  ...Object.fromEntries(SEATING_BULK.map((name) => [name, toldToTheDoor(all[name] as never, true)])),
};
