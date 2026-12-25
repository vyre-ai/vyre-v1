// Why the engine's program failed, as everyone in a chat may read it. What a program prints can quote a file, a mail or a chat that only one person may see, so none of its words are ever shown:
// a known reason is said in Vyre's own words, any other only says that there was one, and undefined means the program gave none.

// The three refusals the drivers write themselves (agent/src/drivers/api/errors.ts plainRefusal): they stay word for word.
export const TOO_LARGE_PICTURES =
  "The pictures in this message were too large for the model on this chat to take. Send smaller pictures, or fewer at a time, or send the message again without them.";
export const REFUSED_PICTURES =
  "The model on this chat turned the pictures away: it cannot see them. Pick a model that can in the chat's model menu, or send the message again without the pictures.";
export const SESSION_MISSING =
  "OpenCode Go turned the chat away because it carried no session id, which this version of Vyre should send. Update Vyre, or use another AI account until then.";
const PLAIN_REFUSALS: readonly string[] = [TOO_LARGE_PICTURES, REFUSED_PICTURES, SESSION_MISSING];

/** The server's own words for an engine that said nothing, a process that only gave a number, and a bare code: no reason. */
const NO_REASON =
  /^(?:the engine (?:ended before it answered|reported an error)|(?:the engine|claude|codex|grok) exited with (?:code|signal) \S+?|[a-z0-9]+(?:[_.][a-z0-9]+)*)\.?$/i;

/** The first one that fits is said. */
const KNOWN: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bENOSPC\b|no space left on device/i, "The server's disk is full."],
  [/\bENOMEM\b|heap out of memory|cannot allocate memory/i, "The server ran out of memory."],
  [
    /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH)\b|\bfetch failed\b|unable to connect to api|connection error/i,
    "The AI service could not be reached.",
  ],
  [/tool names must be unique|\btools\.\d+\.|input_schema/i, "The AI service did not accept the list of tools."],
  [
    /could not process (?:image|pdf)|image exceeds|image dimensions exceed/i,
    "The AI service could not read a picture or file in this chat.",
  ],
  [/prompt is too long|maximum context length|context window/i, "The chat is too long for this AI model."],
  [
    /\bmodel\b.{0,80}(?:not found|not exist|not available|not supported)/i,
    "This AI model is not available for the account.",
  ],
  [/\b(?:EACCES|EPERM)\b|permission denied/i, "The AI program was not allowed to open one of its files."],
];
export const UNSHOWN = "The AI program gave a reason that can not be shown here.";

export function engineSaid(message: string | undefined): string | undefined {
  const text = (message ?? "").trim();
  if (text === "" || NO_REASON.test(text)) return undefined;
  return KNOWN.find(([what]) => what.test(text))?.[1] ?? UNSHOWN;
}

/** The codes under which Vyre wrote the sentence. No other one is trusted: a thrown system error brings its own code (ENOENT), and a new code is cleaned until it is named here. */
const VYRES =
  /^(?:(?:engine|permission|validation)\.[a-z_]+|provider\.(?:filtered|bad_address)|no_asker|no_account|account_unavailable|unknown_agent|cancelled|turn_timeout|hook_blocked|agent_(?:gone|paused|owner_left|unchecked)|asker_gone|host_(?:lost|restarted|resumed)|lease_lost)$/;
/** Of those, the ones that also carry what a program printed (drivers/cli/errors.ts, crew-git.ts, session.ts). */
const PRINTED =
  /^engine\.(?:cli_error|cli_failed|cli_missing|cli_unusable|model_unavailable|step_limit|git_failed|mcp_unavailable)$/;
/** A system error's name, or a place on a disk (not a web address): never a sentence of Vyre, whatever the code. */
const RAW =
  /\bE(?:ACCES|PERM|EXIST|NO[A-Z]{3,}|ISDIR|MFILE|NFILE|BUSY|IO|ROFS|XDEV|LOOP|INVAL|PIPE|BADF|FBIG|DQUOT|CONN[A-Z]+|TIMEDOUT|HOST[A-Z]+|NET[A-Z]+|ADDR[A-Z]+|AI_[A-Z]+)\b|(?<![\w:/.<])~?\/[^\s/]+\/[^\s/]|(?<!\w)[A-Za-z]:\\/;

/** Whether the words may be somebody else's than Vyre's. A hook's reason is written by the people of the Space, to be read. */
const theirs = (code: string, message: string): boolean =>
  !VYRES.test(code) || PRINTED.test(code) || (code !== "hook_blocked" && RAW.test(message));

/** Vyre's own sentences under those codes, each the whole text: they stay as they are. */
const OURS: readonly RegExp[] = [
  /^The turn failed\.$/,
  /^No usable key for this account\.$/,
  /^Could not reach the provider\.$/,
  /^The provider (?:sent no stream|stopped answering|answered \d{3})\.$/,
  /^(?:This endpoint has no address|That address is not a place a key may be sent)\.$/,
  /^Codex is signed out, or its sign-in has run out\. Sign in again\.$/,
  /^(?:claude|codex|grok) is not installed (?:here|on this (?:server|computer))(?: \((?:offline|checksum|unsupported|disk|failed)\))?\.$/,
  /^(?:No program to start|The process has no output|This computer is stopping|this computer has no engine module|The engine could not start)\.?$/,
  // the time is only ever a date and a clock: what else the program printed there is its own words
  /^Codex reached its usage limit\.(?: It can be used again at (?:[A-Z][a-z]{2,8}\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4},? )?\d{1,2}:\d{2} ?[AP]M\.)?$/,
  /^Your [\w ]{1,30} sign-in is locked on this server\. Unlock Vyre on your device, or pick another model\.$/,
  /^[\w .-]{1,60} cannot run here: none of the AI accounts you can use on this server serve it\.(?: Models that can: [\w ,.-]{1,400}\.)? Pick another model, or run this chat on the computer where your own sign-in is\.$/,
];

/** What a failed turn may save, tell and read back: Vyre's own sentence as it is, the program's words only as engineSaid says them. */
export function safeReason(code: string | undefined, message: string): string {
  if (!theirs(code ?? "", message)) return message;
  if (message === UNSHOWN || KNOWN.some(([, said]) => said === message) || PLAIN_REFUSALS.includes(message)) return message;
  if (OURS.some((own) => own.test(message))) return message;
  // no reason given: a stand-in sentence stays, a lone word could be anything
  return engineSaid(message) ?? (/\s/.test(message.trim()) ? message : "The turn failed.");
}
