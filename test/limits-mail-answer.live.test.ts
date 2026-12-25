// An agent answers in a chat with a colleague after reading mail that colleague may not open.
import { answersAfter } from "./limits-mail-answer-kit.ts";
answersAfter([["mail_message_get", false], ["mail_message_search", false], ["mail_thread_get", false]]);
