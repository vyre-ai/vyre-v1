// Two pictures for the view checks that are only an address, as a real one is: the bytes come from files.read. One of them can not be drawn.
import { fileOf } from "./live.ts";
import type { ViewFile } from "./types.ts";

const picture = (id: string, name: string): ViewFile =>
  fileOf({ file: { fileId: id, folderId: "d1", name, kind: "image", size: 2048, updatedAt: 1, updatedBy: "jordan" }, previewUrl: `/spaces/s/files/${id}` });

export const PICTURE_FILES: Record<string, ViewFile> = { photo: picture("photo", "Front desk.png"), scan: picture("scan", "Scan.heic") };

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#8a8"/></svg>';

export const pictureBytes = (id: string): { base64: string; mime: string } | null =>
  id === "photo" ? { base64: btoa(SVG), mime: "image/svg+xml" } : id === "scan" ? { base64: "AAAA", mime: "image/heic" } : null;
