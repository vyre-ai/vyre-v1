// Which Google app a file is, and the word for it. In ui so that the app and the v2 pages read one list.

export type GoogleApp = "gdocs" | "gsheets" | "gslides" | "gdrawings" | "gforms";

/** What the Kind column says for a Google file. */
export const GOOGLE_KIND_WORD: Readonly<Record<GoogleApp, string>> = {
  gdocs: "Google Doc",
  gsheets: "Google Sheet",
  gslides: "Google Slides",
  gdrawings: "Google Drawing",
  gforms: "Google Form",
};

const NATIVE: Readonly<Record<string, GoogleApp>> = {
  document: "gdocs",
  spreadsheet: "gsheets",
  presentation: "gslides",
  drawing: "gdrawings",
  form: "gforms",
};

/**
 * The Google app a file is, or null. A Google-native file keeps Google's own type (application/vnd.google-apps.document); one made before that kept the type of its export (Markdown or
 * Word for a Doc, CSV or Excel for a Sheet, PDF for Slides, PNG for a Drawing), and one never opened read as plain text, which is taken as a Doc until it is opened.
 */
export function googleAppOf(file: { kind: string; mime?: string | undefined }): GoogleApp | null {
  if (file.kind !== "google_native") return null;
  const mime = (file.mime ?? "").toLowerCase();
  if (mime.startsWith("application/vnd.google-apps."))
    return NATIVE[mime.slice("application/vnd.google-apps.".length)] ?? null;
  if (mime.includes("spreadsheetml") || mime === "text/csv") return "gsheets";
  if (mime.includes("presentationml") || mime === "application/pdf") return "gslides";
  if (mime.startsWith("image/")) return "gdrawings";
  return "gdocs";
}
