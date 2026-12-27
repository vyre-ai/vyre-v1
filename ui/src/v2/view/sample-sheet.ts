// A CSV this person may change, built the way the live page builds one: the words and the version from files.read, the bytes from the same words.
import { fileOf } from "./live.ts";
import type { ViewFile } from "./types.ts";

export const ROSTER = "id,name,seats\n007,Ada,4\n008,Bea,12\n";

export const rosterFile = (text = ROSTER, version = 2): ViewFile =>
  fileOf({ file: { fileId: "roster", folderId: "d1", name: "roster.csv", kind: "spreadsheet", size: text.length, version, updatedAt: 1, updatedBy: "jordan" }, text, canEdit: true });

export const rosterBytes = (text = ROSTER): { base64: string; mime: string } => ({ base64: btoa(text), mime: "text/csv" });
