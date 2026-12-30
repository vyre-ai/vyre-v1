import { sanitizeImportedText } from "../../../lib/import-text.ts";
import type { SessionApp } from "./apps.ts";
import type { Invoke } from "../connection/desktop-link.ts";
import { parseSession, parseSessionDocuments } from "./parse.ts";
import type { LeftOut } from "./left-out.ts";
import type { SessionDocument, SessionPayload, SessionSource } from "./parse.ts";
export interface SessionImporter {
  /** The apps found on this computer; no chat is opened. */
  apps(): Promise<SessionApp[]>;
  discover(): Promise<SessionSource[]>;
  /** The apps whose chats are on this computer but can not be read. */
  unreadable(): Promise<SessionApp[]>;
  preview(source: SessionSource): Promise<SessionPayload>;
}
export function desktopSessionImporter(
  g: { __TAURI__?: { core?: { invoke?: Invoke } } } = globalThis as never,
): SessionImporter | undefined {
  const invoke = g.__TAURI__?.core?.invoke;
  if (!invoke) return undefined;
  return {
    async apps() {
      return (await invoke("session_apps")) as SessionApp[];
    },
    async unreadable() {
      return (await invoke("session_unreadable")) as SessionApp[];
    },
    async discover() {
      const found = (await invoke("discover_session_sources")) as SessionSource[];
      // a chat's name is its first words: cut the secrets first, then the length
      return found.map((s) => (s.title ? { ...s, title: sanitizeImportedText(s.title).slice(0, 80) } : s));
    },
    async preview(source) {
      const got = (await invoke("read_session_source", { sessionKey: source.sessionKey })) as {
        source: SessionSource;
        documents?: SessionDocument[];
        text?: string;
        /** What the app could not read of the files. */
        leftOut?: LeftOut[];
      };
      const session = got.documents
        ? parseSessionDocuments(got.source, got.documents)
        : parseSession(got.source, got.text ?? "");
      const leftOut = [...(got.leftOut ?? []), ...(session.leftOut ?? [])];
      return leftOut.length ? { ...session, leftOut } : session;
    },
  };
}
