// What a terminal sign-in may do: read, chat and sign out. Everything else is refused. A terminal's session is a file any program on that computer can read, an agent with commands there too,
// so it never stands for the person being there. The rule names what is open, not what is closed: an action added later is closed to terminals until it is put here.

/** A yes or no on a card, or an answer to an agent's question. Refused however deep the call is: a typed "yes" or a notification button presses through a nested call. */
const DECIDES = /^(tasks\.(act|decide)|chat\.(approve_plan|plan\.reject|answer_block)|hooks\.allow_|memory\.promotion\.(approve|reject)|gate\.release)/;

/** The only actions that change something which a terminal may call. */
const MAY_CHANGE: ReadonlySet<string> = new Set(["chat.post", "chat.start", "identity.sign_out"]);

/** Reads that hand out a secret, a key or a way in. */
const SECRET_READS =
  /reveal|export|^(github\.installation_token|huddles\.relay_secret|identity\.keys_get|members\.(join_link|invites)\.|providers\.space_key\.|telephony\.voice_token|twilio\.access_token|sites\.(env_list|webhook_get|backup_download)|automations\.webhook_url\.|webhooks\.(get|list)$|access\.client_link|agents\.memory_key\.|mcp\.connected\.link|mounts\.file_link)/;

/** `depth` 0 is the terminal's own call. What an open call does inside the server (saving a posted message) is not the terminal asking. */
export function terminalRefuses(cap: string, effects: string, depth: number): boolean {
  if (DECIDES.test(cap)) return true;
  if (depth > 0) return false;
  if (SECRET_READS.test(cap)) return true;
  return effects !== "read" && !MAY_CHANGE.has(cap);
}
