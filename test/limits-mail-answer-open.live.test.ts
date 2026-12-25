// An agent answers in a chat with a colleague after reading a conversation or file that colleague may not open, and mail that everybody may open.
import { answersAfter } from "./limits-mail-answer-kit.ts";
answersAfter([["inbox_thread", false], ["file", false], ["mail_message_get", true], ["mail_message_search", true]]);
