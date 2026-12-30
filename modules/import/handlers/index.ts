// Handler table of the import module: all 23 capabilities of manifests/import.ts. The five parsers and suggest_mapping are in parse.ts, preview in preview.ts, commit in commit.ts and the
// reads, discard and the CSV template in session.ts; the local coding sessions (import, list, read, continue, rename, archive, delete) in sessions.ts, and what the owner's AI understood from them in learn.ts.
import { commit } from "./commit.ts";
import { sessionsImportFolder } from "./folder.ts";
import { sessionsMakeProject, sessionsProposeProject } from "./chat-project.ts";
import { sessionsLearn, sessionsOldWork, sessionsSettleWork } from "./learn.ts";
import { parseAirtable, parseCsv, parseExcel, parseGoogleSheets, parseNotion, suggestMapping } from "./parse.ts";
import { preview } from "./preview.ts";
import { discard, get, list, template } from "./session.ts";
import {
  sessionsArchive,
  sessionsContinue,
  sessionsDelete,
  sessionsGet,
  sessionsImport,
  sessionsList,
  sessionsRename,
  sessionsFileWaiting,
} from "./sessions.ts";

export const handlers = {
  "import.commit": commit,
  "import.discard": discard,
  "import.get": get,
  "import.list": list,
  "import.parse_airtable": parseAirtable,
  "import.parse_csv": parseCsv,
  "import.parse_excel": parseExcel,
  "import.parse_google_sheets": parseGoogleSheets,
  "import.parse_notion": parseNotion,
  "import.preview": preview,
  "import.suggest_mapping": suggestMapping,
  "import.template": template,
  "sessions.list": sessionsList,
  "sessions.get": sessionsGet,
  "sessions.import": sessionsImport,
  "sessions.import_folder": sessionsImportFolder,
  "sessions.file_waiting": sessionsFileWaiting,
  "sessions.continue": sessionsContinue,
  "sessions.rename": sessionsRename,
  "sessions.archive": sessionsArchive,
  "sessions.delete": sessionsDelete,
  "sessions.learn": sessionsLearn,
  "sessions.old_work": sessionsOldWork,
  "sessions.settle_work": sessionsSettleWork,
  "sessions.propose_project": sessionsProposeProject,
  "sessions.make_project": sessionsMakeProject,
};
