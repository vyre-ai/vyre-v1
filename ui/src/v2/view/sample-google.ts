// Two Google files for the view checks, built the way a real one is: from an export, through the same reader.
import { fileOf } from "./live.ts";
import type { ViewFile } from "./types.ts";

const native = (id: string, name: string, type: string, text: string): ViewFile =>
  fileOf({ file: { fileId: id, folderId: "d1", name, kind: "google_native", mime: `application/vnd.google-apps.${type}`, size: 0, updatedAt: 1, updatedBy: "jordan" }, text, snapshot: { editVia: "provider_api" } });

export const GOOGLE_FILES: Record<string, ViewFile> = {
  gdoc: native("gdoc", "Intake notes", "document", "# Intake\n\nCall within one day\n\n- Ask who sent them\n- Ask who sent them\n\nSee **the list** first"),
  // as wide and long as a real one: 15 columns, 40 rows, and a cell of JSON
  gwide: native("gwide", "Outreach tracker", "spreadsheet", [Array.from({ length: 15 }, (_, c) => `Column ${c + 1}`), ...Array.from({ length: 40 }, (_, r) => Array.from({ length: 15 }, (_, c) => (r === 1 && c === 2 ? '"{""source"":""referral"",""score"":0.82,""notes"":""asked for a call back after the second visit""}"' : `Row ${r + 2} value ${c + 1}`)))].map((l) => l.join(",")).join("\n") + "\n"),
  gsheet: native("gsheet", "Leads", "spreadsheet", "Name,City\nMira Stone,Austin\nSam Cole,Boise\n"),
};
