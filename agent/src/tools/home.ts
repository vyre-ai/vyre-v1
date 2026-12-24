// The folder a chat\x27s new files belong in (step 7, "one place for all files"): the chat\x27s own work folder, else the folder of the project its channel belongs to. Neither: null, and the file is the person\x27s own.
// Every read is made as the agent would make it, so access is the server\x27s answer. A look that fails answers null.
import type { Run } from "./place.ts";

interface Chat {
  thread?: { folderId?: string; channelId?: string; parentThreadId?: string };
}

/** A side thread carries no folder of its own: it files where the chat it hangs from does. Threads nest one deep, so a few steps are plenty. */
const STEPS = 3;

/** `make` false (the call is waiting for a yes): a project that has no folder yet is not given one. */
export async function chatFolder(threadId: string, run: Run, make: boolean): Promise<string | null> {
  let at: string | undefined = threadId;
  for (let step = 0; step < STEPS && at !== undefined; step++) {
    const chat: Chat["thread"] = ((await run("threads.get", { threadId: at })) as Chat | null)?.thread;
    if (chat?.folderId) return chat.folderId;
    if (chat?.channelId) return projectFolder(chat.channelId, run, make);
    at = chat?.parentThreadId;
  }
  return null;
}

async function projectFolder(channelId: string, run: Run, make: boolean): Promise<string | null> {
  const project = (await run("projects.for_channel", { channelId })) as { recordId?: string } | null;
  if (!project?.recordId) return null;
  const got = (await run("projects.files_folder", { recordId: project.recordId, create: make })) as { folderId?: string | null } | null;
  return got?.folderId ?? null;
}
