// Why the engine's program failed, as everyone in a chat may read it. What a program prints can quote a file, a mail or a chat that only one person may see, so none of its words are ever shown:
// a known reason is said in Vyre's own words, any other only says that there was one, and undefined means the program gave none.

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
