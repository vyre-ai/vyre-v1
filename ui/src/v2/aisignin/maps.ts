// The capabilities the shared sign-in calls, for a surface that reaches the server by named actions: `signin.<capability>` goes to the capability as it is.
import type { LiveMap } from "../provider/types.ts";

const CAPS = ["providers.local_signins", "providers.subscription_start", "providers.subscription_complete", "providers.add", "providers.space_key.set", "providers.custom_add", "providers.test", "providers.remove"];

export const signinMaps: Record<string, LiveMap> = Object.fromEntries(CAPS.map((cap) => [`signin.${cap}`, { cap }]));
