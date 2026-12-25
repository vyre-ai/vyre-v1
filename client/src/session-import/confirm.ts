// What is sent when a person has seen a chat (or the count of chats) and pressed to bring it in.
import { sessionApp } from "./apps.ts";
import type { SessionPayload, SessionSource } from "./parse.ts";

export interface SessionPreview {
  source: SessionSource;
  session: SessionPayload;
  at: number;
}
/** The confirmation button is the only call site that constructs a write payload. */
export function confirmedSessionInput(preview: SessionPreview | null, now: number) {
  if (!preview || !preview.session.messages.length)
    throw new Error("Preview a session with visible messages before importing.");
  return {
    provider: sessionApp(preview.source.provider).kept,
    sourceKey: preview.source.sessionKey,
    consent: { previewedAt: preview.at, confirmedAt: Math.max(preview.at, now) },
    destination: { kind: "personal" },
    sessions: [preview.session],
    idempotencyKey: `sessions:${preview.source.sessionKey}:${preview.at}`,
  };
}
