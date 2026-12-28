// Vault requests module (lane L7a). The host loads these handlers once the host/modules.json row is live (ARCH 12.4, ruling 25).
import { handlers } from "./handlers/index.ts";
import { mayLetterLogins } from "./handlers/letter-logins.ts";

export { handlers };

/** Run before anybody is asked for a yes, and before a yes given in words is used (host askable.ts, runs-as-person.ts). */
export const askChecks = { "vault.letter_logins.save": mayLetterLogins };
