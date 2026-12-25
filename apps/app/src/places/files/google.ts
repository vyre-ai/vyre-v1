// Which Google app a file is and which provider a file or folder comes from: the words and choices behind the marks in marks.tsx, without a renderer.
import type { MarkKind } from "./mounts/icons.tsx";

import { type GoogleApp } from "../../../../../ui/src/v2/files/google-kind.ts";

export { GOOGLE_KIND_WORD, googleAppOf } from "../../../../../ui/src/v2/files/google-kind.ts";
export type { GoogleApp };

export const GOOGLE_APP_NAME: Readonly<Record<GoogleApp, string>> = {
  gdocs: "Google Docs",
  gsheets: "Google Sheets",
  gslides: "Google Slides",
  gdrawings: "Google Drawings",
  gforms: "Google Forms",
};

/** The mark of the provider a file or folder comes from, by the provider's name as the server gives it ("Google Drive"); null for none, and for a folder on a computer. */
export function providerMarkOf(provider: string | null | undefined): Exclude<MarkKind, "local"> | null {
  const p = provider ?? "";
  if (/google/i.test(p)) return "google_drive";
  if (/sharepoint/i.test(p)) return "sharepoint";
  if (/onedrive/i.test(p)) return "onedrive";
  if (/microsoft/i.test(p)) return "microsoft";
  if (/dropbox/i.test(p)) return "dropbox";
  if (/github/i.test(p)) return "github";
  return null;
}

/** The AppIcon brand Mark draws for a provider: Google Drive's own logo for "google_drive", the provider's for the rest; null for a folder on a computer, which Mark draws as a laptop. */
export function markBrandOf(kind: MarkKind): string | null {
  return kind === "local" ? null : kind === "google_drive" ? "gdrive" : kind;
}
