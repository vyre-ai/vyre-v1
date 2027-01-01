// Choosing the export file of chatgpt.com or claude.ai, and bringing its chats the same way a computer's chats come in.
import { sessionApp } from "../../../../client/src/session-import/apps.ts";
import { readExport } from "../../../../client/src/session-import/export.ts";
import type { SessionSource } from "../../../../client/src/session-import/parse.ts";
import type { ChatFinder } from "./bring.ts";

/** The device's own file picker. Null when it was closed again. */
export function chooseFile(doc: Document = document): Promise<File | null> {
  return new Promise((done) => {
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = ".zip,.json";
    input.addEventListener("change", () => done(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => done(null));
    input.click();
  });
}

export interface FromExport {
  finder: ChatFinder;
  list: SessionSource[];
  /** "ChatGPT", "Claude" or both. */
  names: string[];
}

/** Rejects with words a person can read. There is no note to go on from after a restart: the file would have to be chosen again, and choosing it again adds nothing twice. */
export async function fromExport(file: Blob, now: () => number): Promise<FromExport> {
  const { sources, sessions } = await readExport(file);
  return {
    list: sources,
    names: [...new Set(sources.map((s) => sessionApp(s.provider).name))],
    finder: { now, discover: async () => sources, preview: async (s) => sessions.get(s.sessionKey)! },
  };
}
