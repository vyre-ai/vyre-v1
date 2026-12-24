// Settings module (lane L7a). The host loads these handlers once the manifest status is live (ARCH 12.4).
import { configureLicense, handlers } from "./handlers/index.ts";

export { handlers };
export const projections = {};
export const codecs = {};
// The host registers the Space's license drivers under this name (host/src/seams/license.ts), as it does for updates.
export const hostSeams = { configureLicense };
