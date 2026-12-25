// Two Google files for the view checks, built the way a real one is: from an export, through the same reader.
import { fileOf } from "./live.ts";
import type { ViewFile } from "./types.ts";

const native = (id: string, name: string, type: string, text: string): ViewFile =>
  fileOf({ file: { fileId: id, folderId: "d1", name, kind: "google_native", mime: `application/vnd.google-apps.${type}`, size: 0, updatedAt: 1, updatedBy: "jordan" }, text, snapshot: { editVia: "provider_api" } });

export const GOOGLE_FILES: Record<string, ViewFile> = {
  gdoc: native("gdoc", "Intake notes", "document", "# Intake\n\nCall within one day\n\n- Ask who sent them\n- Ask who sent them\n\nSee **the list** first"),
  gsheet: native("gsheet", "Leads", "spreadsheet", "Name,City\nMira Stone,Austin\nSam Cole,Boise\n"),
};
