// One chat with one answer in it that somebody gives a heart: what the heart tests share.
import test from "node:test";
import assert from "node:assert/strict";
import { learnHeart } from "../handlers/hearts.ts";
import { consumers } from "../impl.ts";
import { harness, NOW } from "./harness.ts";
import type { Harness, HarnessOptions, Responder } from "./harness.ts";

export const THREAD = "thr_notes";
export const DANA = "usr_dana";
export const OMAR = "usr_omar";
export const AGENT = "agt_mira";
export const HEART = "\u2764\uFE0F";
export const ACCOUNT = { ref: "#Dana_OpenRouter", driver: "openrouter", kind: "api_key", payer: DANA };
export const OMARS = { ...ACCOUNT, ref: "#Omar_Key", payer: OMAR };
export const ANSWER = "October closed with revenue of $48,200. Next step: send the note to Sara today.";
export const LESSON = "End with the next step";
export const person = (id: string) => ({ kind: "person", id });

export interface Script {
  members?: string[];
  kind?: string;
  mode?: string;
  scope?: { scopeType: string; scopeId: string };
  joinedAt?: Record<string, number>;
  answerAuthor?: { kind: string; id: string };
  body?: string;
  enc?: number;
  asked?: string;
  complete?: () => unknown;
  hearts?: Set<string>;
}
export let prompts: string[] = [];
export function rig(s: Script = {}, o: HarnessOptions = {}) {
  prompts = [];
  const hearts = s.hearts ?? new Set<string>();
  const answer = (id: string) => ({
    messageId: id,
    threadId: THREAD,
    threadSeq: 2,
    kind: "agent",
    author: s.answerAuthor ?? { kind: "agent", id: AGENT },
    body: s.body ?? ANSWER,
    createdAt: NOW - 1000,
    ...(s.enc ? { enc: s.enc } : {}),
    reactions: hearts.size > 0 ? [{ emoji: HEART, by: [...hearts] }] : [],
  });
  const respond: Record<string, Responder> = {
    "threads.get": (i) => ({
      thread: {
        threadId: i["threadId"],
        kind: s.kind ?? "chat",
        starter: DANA,
        agents: [{ agentId: AGENT, mode: "lead" }],
        members: (s.members ?? [DANA]).map(person),
        ...(s.joinedAt ? { joinedAt: s.joinedAt } : {}),
        ...(s.scope ?? {}),
      },
    }),
    "agents.get": () => ({ agent: { folderId: "fld_mira", ownerId: "usr_boss", captureMode: s.mode ?? "auto" } }),
    "chat.message.get": (i) => {
      assert.equal(typeof i["threadId"], "string", "the real call wants the chat too");
      return { message: answer(String(i["messageId"])) };
    },
    "chat.messages.list": () => ({
      messages: [
        { messageId: "msg_1", threadSeq: 1, kind: "text", author: person(DANA), body: s.asked ?? "How did October close? Tell me the next step.", createdAt: NOW - 2000 },
      ],
      hasMore: false,
    }),
    "chat.noted": () => ({}),
    "engine.models.list": () => ({
      models: [{ provider: "openrouter", model: "google/gemini-flash-lite", allowed: true, pricing: { prompt: "0.0000001", completion: "0.0000004" } }],
    }),
    "engine.complete": (i) => {
      prompts.push(String(i["prompt"]));
      return s.complete ? s.complete() : { text: JSON.stringify({ lesson: LESSON }), tokensIn: 300, tokensOut: 12 };
    },
  };
  const h = harness({ ...o, respond });
  let seq = 0;
  const react = async (removed = false, e: Record<string, unknown> = {}): Promise<void> => {
    const by = String(e["actor"] ?? DANA);
    if (removed) hearts.delete(by);
    else hearts.add(by);
    await consumers["memory.heart"].run(h.ctx, {
      seq: ++seq,
      actor: by,
      payload: { messageId: "msg_2", threadId: THREAD, emoji: HEART, removed },
      ...e,
    } as never);
  };
  const learn = (x: Harness = h, account: unknown = ACCOUNT, messageId = "msg_2") =>
    learnHeart(x.ctx, { threadId: THREAD, messageId, ...(account ? { account: account as never } : {}) });
  return { h, react, learn, hearts };
}
export const lessons = (h: Harness, status = "current") =>
  h.rows("SELECT * FROM memory_facts WHERE kind = 'lesson' AND status = ?", status);

export const PROJECT: Script = { members: [DANA, OMAR], scope: { scopeType: "project", scopeId: "prj_harlow" } };
