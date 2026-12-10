// The line a chat message carries for each file attached to it, as the engine's copy of the message has it (modules/engine/handlers/bridge.ts writes it after the words): "[Attached:
// brief.docx (file fil_1)]", or "[Attached: file fil_1]" when the name could not be read. The engine reads the file ids back from the same lines, so a picture can reach the model as a
// picture (agent/src/engine/loop.ts). Kept here, beside the turn engine, so the writer and the reader are one format.
export function attachedLine(fileId: string, name: string): string {
  return name === "" ? `[Attached: file ${fileId}]` : `[Attached: ${name} (file ${fileId})]`;
}

const LINE = /^\[Attached: (.*)\]$/;
const NAMED = /\(file ([^()\s]+)\)$/;
const BARE = /^file ([^()\s]+)$/;

/** The file ids of a message's attachment lines, in order, each once. A line anywhere else in the words is read the same way: whoever wrote it can only name files the reader may open. */
export function attachedFiles(body: string): string[] {
  const out: string[] = [];
  for (const raw of body.split("\n")) {
    const m = LINE.exec(raw.trim());
    if (!m) continue;
    const inner = m[1] ?? "";
    const id = (BARE.exec(inner) ?? NAMED.exec(inner))?.[1];
    if (id !== undefined && !out.includes(id)) out.push(id);
  }
  return out;
}
