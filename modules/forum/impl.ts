// Forum module. The host loads these handlers once the host/modules.json row is live.
import { handlers } from "./handlers/index.ts";
import { readers } from "./handlers/readers.ts";
import { told } from "./handlers/told.ts";
import { wider } from "./handlers/wider.ts";

export { handlers };
export const hostCalls = { "forum.readers": readers, "forum.told": told, "forum.wider": wider };
