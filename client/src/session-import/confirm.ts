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
  const { leftOut: _, ...session } = preview.session; // said to the person, not part of the chat
  return {
    provider: sessionApp(preview.source.provider).kept,
    sourceKey: preview.source.sessionKey,
    consent: { previewedAt: preview.at, confirmedAt: Math.max(preview.at, now) },
    destination: { kind: "personal" },
    sessions: [session],
    idempotencyKey: `sessions:${preview.source.sessionKey}:${preview.at}`,
  };
}

/** The server takes 5 MB in one request (MAX_BODY_BYTES in host/src/daemon/http.ts). */
const PART = 3 * 1024 * 1024;
/** The same chat in as many requests as its size needs. The server adds the messages of a later one to the chat of the first. */
export function confirmedSessionParts(preview: SessionPreview, now: number): ReturnType<typeof confirmedSessionInput>[] {
  const whole = confirmedSessionInput(preview, now);
  const parts: SessionPayload["messages"][] = [[]];
  let size = 0;
  for (const m of preview.session.messages) {
    const bytes = new TextEncoder().encode(JSON.stringify(m)).length;
    if (size > 0 && size + bytes > PART) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1)!.push(m);
    size += bytes;
  }
  return parts.map((messages, i) => ({ ...whole, sessions: [{ ...whole.sessions[0]!, messages }], idempotencyKey: i ? `${whole.idempotencyKey}:${i}` : whole.idempotencyKey }));
}
