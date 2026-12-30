// What a screen with a message box needs to send a picked file early and to delete it again.
import type { LiveMaps } from "./provider/types.ts";

export const uploadActs: NonNullable<LiveMaps["act"]> = {
  "files.place.uploadUrl": { cap: "files.upload_url" },
  "files.place.uploadDrop": { cap: "files.upload_drop" },
};
