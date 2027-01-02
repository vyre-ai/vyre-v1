// A Word file, a deck and an agent's instructions to try changing. The bytes of the first two are set on the page by whoever opens them.
import { fileOf } from "./live.ts";
import type { ViewFile } from "./types.ts";

const one = (fileId: string, name: string, kind: string, text: string): ViewFile =>
  fileOf({ file: { fileId, folderId: "d1", name, kind, size: 2000, version: 2, updatedAt: 1, updatedBy: "jordan" }, text, canEdit: true });

export const officeFiles: Record<string, ViewFile> = {
  letter: one("letter", "plan.docx", "document", "Quarterly plan"),
  slides: one("slides", "review.pptx", "presentation", "# Slide 1\nQuarterly review"),
  agentmd: one("agentmd", "AGENT.md", "markdown", "# Mira\n"),
};
export const officeBytes = (): { base64?: string | undefined } => ({ base64: (globalThis as { __office?: string }).__office });
