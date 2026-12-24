// Watchdog module. The host loads these handlers once the host/modules.json row is live.
import { handlers } from "./handlers/index.ts";
import { watching } from "./handlers/watch.ts";
import { setWatchdogHost } from "./host.ts";

export { handlers };
export const hostSeams = { setWatchdogHost };
export const periodic = watching.periodic;
